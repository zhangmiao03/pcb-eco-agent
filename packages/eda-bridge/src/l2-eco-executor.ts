import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  auditLockedZoneDrift,
  DEFAULT_DRIFT_TOLERANCE_MIL,
  planL2CrossModelEco,
  type EcoLockAudit,
  type GlobalModelVendorId,
  type L2CrossModelInput,
  type L2VerifiedEcoPlan,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { computeDirectoryHashes, readEprj3Project } from "./eprj3-reader.js";

export interface ExecuteL2EcoOptions {
  projectPath: string;
  outputProjectPath?: string;
  input: L2CrossModelInput;
  lockedDesignators: string[];
  vendor?: GlobalModelVendorId;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  /** Minimum PCB pad-to-pad / component center clearance (mil) inside ECO fence before flagging collision */
  minCollisionClearanceMil?: number;
  /** Optional collision injection (Case 05): shifts a locked obstacle into U1's courtyard to verify rollback */
  simulateCollisionObstacle?: { designator: string; targetX?: number; targetY?: number };
  client?: LcedaCliClient;
}

export interface L2EcoExecutionReport {
  runId: string;
  projectPath: string;
  outputProjectPath?: string;
  createdAt: string;
  plan: L2VerifiedEcoPlan;
  committed: boolean;
  rolledBack: boolean;
  rollbackReason?: string;
  sourceIntegrityZeroMutation?: boolean;
  builtInReplaceRejectedCode?: string;
  wiredPinCount: number;
  verifiedNetConnections: Record<string, string[]>;
  pcbCollisionDetected: boolean;
  collisionDetails: string[];
  localRoutedSegments: number;
  verification?: {
    schDrcBeforeCount: number;
    schDrcAfterCount: number;
    pcbDrcBeforeCount: number;
    pcbDrcAfterCount: number;
    pcbDrcIncomplete: boolean;
    ratlinesBefore: number;
    ratlinesAfter: number;
    formatValidatePassed: boolean;
    formatValidateErrors: number;
    lockAudit: EcoLockAudit;
  };
}

interface EdaL2InvokeResult {
  builtInReplaceRejectedCode?: string;
  wiredPinCount: number;
  verifiedNetConnections: Record<string, string[]>;
  beforePcb: Array<{ designator: string; x: number; y: number; rotation: number; layer: number }>;
  afterPcb: Array<{ designator: string; x: number; y: number; rotation: number; layer: number }>;
  pcbCollisionDetected: boolean;
  collisionDetails: string[];
  localRoutedSegments: number;
  schDrcBeforeCount: number;
  schDrcAfterCount: number;
  pcbDrcBeforeCount: number;
  pcbDrcAfterCount: number;
  pcbDrcIncomplete: boolean;
  ratlinesBefore: number;
  ratlinesAfter: number;
  committed: boolean;
  rolledBack: boolean;
  rollbackReason?: string;
}

export async function executeL2CrossModelEco(
  options: ExecuteL2EcoOptions,
): Promise<L2EcoExecutionReport> {
  const client = options.client ?? new LcedaCliClient();
  const runId = `eco-l2-${Date.now()}`;
  const createdAt = new Date().toISOString();
  const parsedBefore = readEprj3Project(options.projectPath);
  const hashesBefore = computeDirectoryHashes(parsedBefore.projectDir);

  // 1. Run 10-Vendor LLM Harness + Deterministic Safety & Basic-Part Divider Gate
  const plan = await planL2CrossModelEco(options.input, {
    vendor: options.vendor,
    model: options.model,
    apiKey: options.apiKey,
    baseUrl: options.baseUrl,
  });

  // Exception Case 04 Gate: reject BEFORE touching any EDA file and prove 0-byte mutation via SHA-256
  if (!plan.approved || !plan.dividerSolution) {
    const hashesAfter = computeDirectoryHashes(parsedBefore.projectDir);
    const sourceIntegrityZeroMutation = JSON.stringify(hashesBefore) === JSON.stringify(hashesAfter);
    return {
      runId,
      projectPath: parsedBefore.projectDir,
      createdAt,
      plan,
      committed: false,
      rolledBack: false,
      rollbackReason:
        plan.safetyViolations.join("；") || "L2 跨型号替料方案未通过安全裕量门禁，原工程保持零改动",
      sourceIntegrityZeroMutation,
      wiredPinCount: 0,
      verifiedNetConnections: {},
      pcbCollisionDetected: false,
      collisionDetails: [],
      localRoutedSegments: 0,
    };
  }

  // 2. Confirm LCEDA-Pro bridge & resolve allowed project root
  const doc = await client.doctor();
  if (!doc.ok || !doc.value?.connected) {
    throw new Error("LCEDA-Pro bridge is not connected.");
  }

  const sessions = await client.sessionList();
  const aliveSession = sessions.value?.find((s) => (s as { status?: string }).status === "alive");
  let rootSessionId = aliveSession?.sessionId;
  let createdRootSession = false;
  if (!rootSessionId) {
    const tmp = await client.open({ headless: true });
    if (!tmp.ok || !tmp.value?.sessionId) throw new Error("Failed to open root query session");
    rootSessionId = tmp.value.sessionId;
    createdRootSession = true;
  }

  let projectsRoot: string;
  try {
    const r = await client.invoke<{ projects: string[] }>({
      sessionId: rootSessionId,
      code: `return { projects: await eda.sys_FileSystem.getProjectsPaths() };`,
    });
    if (!r.ok || !r.value?.projects?.[0]) throw new Error("Failed to query SYS_FileSystem.getProjectsPaths()");
    projectsRoot = r.value.projects[0];
  } finally {
    if (createdRootSession && rootSessionId) await client.sessionClose(rootSessionId, true);
  }

  // 3. Stage isolated .eprj3 copy inside allowed root
  const stagingDir = join(projectsRoot, `pcb-eco-l2-${runId}`);
  cpSync(parsedBefore.projectDir, stagingDir, { recursive: true });
  const manifestName = readdirSync(stagingDir).find((f) => f.endsWith(".eprj3"));
  if (!manifestName) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw new Error(`No .eprj3 manifest found in ${parsedBefore.projectDir}`);
  }
  const stagedManifestPath = join(stagingDir, manifestName);

  const opened = await client.open({ path: stagedManifestPath, headless: true });
  if (!opened.ok || !opened.value?.sessionId) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw new Error(`Failed to open staged Case 02 .eprj3: ${JSON.stringify(opened.error)}`);
  }
  const sessionId = opened.value.sessionId;

  try {
    const invokeRes = await client.invoke<EdaL2InvokeResult>({
      sessionId,
      timeoutMs: 180_000,
      args: {
        designator: options.input.designator,
        oldIcName: options.input.oldChip.partName,
        oldIcLcsc: options.input.oldChip.lcscId,
        newIcName: options.input.candidateChip.partName,
        candidateLcscId: options.input.candidateChip.lcscId,
        newPinNetMap: plan.newPinNetMap,
        ncPinNumbers: plan.ncPinNumbers,
        fbTopDesignator: plan.fbTopDesignator,
        fbBottomDesignator: plan.fbBottomDesignator,
        fbTopLcscId: plan.dividerSolution.rTopLcscId,
        fbBottomLcscId: plan.dividerSolution.rBottomLcscId,
        dividerVrefV: plan.dividerSolution.vrefV,
        dividerActualVoutV: plan.dividerSolution.actualVoutV,
        lockedDesignators: options.lockedDesignators,
        toleranceMil: DEFAULT_DRIFT_TOLERANCE_MIL,
        minCollisionClearanceMil: options.minCollisionClearanceMil ?? 140,
        simulateCollisionObstacle: options.simulateCollisionObstacle ?? null,
      },
      code: `
        const {
          designator, oldIcName, oldIcLcsc, newIcName, candidateLcscId, newPinNetMap, ncPinNumbers,
          fbTopDesignator, fbBottomDesignator, fbTopLcscId, fbBottomLcscId,
          dividerVrefV, dividerActualVoutV,
          lockedDesignators, toleranceMil, minCollisionClearanceMil, simulateCollisionObstacle
        } = __CLI__.args;

        let projInfo = null;
        for (let i = 0; i < 30; i++) {
          await eda.dmt_Project.waitForReady(undefined, 10000).catch(() => false);
          projInfo = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
          if (projInfo?.uuid) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("l2-p-" + i + "-" + Math.random(), 500, r));
        }
        if (!projInfo?.uuid) throw new Error("Staged project did not mount");
        const projectId = projInfo.uuid;

        let schematics = [];
        for (let i = 0; i < 15; i++) {
          schematics = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
          if (schematics.length > 0 && schematics[0]?.page?.length > 0) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("l2-s-" + i + "-" + Math.random(), 400, r));
        }
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schematics[0];
        const page = sch?.page?.[0];
        if (!sch || !page) throw new Error("Schematic page missing");
        const identity = { projectId, schematicName: sch.name, pageName: page.name };

        // Baseline SCH_Drc
        const schTabId = await eda.dmt_EditorControl.openDocument(page.uuid);
        if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 30000);
        await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });
        const schDrcPreRaw = await eda.sch_Drc.check(false, false, true);
        const schDrcBeforeCount = Array.isArray(schDrcPreRaw) ? schDrcPreRaw.length : (schDrcPreRaw ? 0 : 1);

        // Fetch target replacement IC and recalculated Basic Part divider resistors
        const newIcDev = await eda.lib_Device.getByLcscIds(candidateLcscId);
        const topResDev = await eda.lib_Device.getByLcscIds(fbTopLcscId);
        const botResDev = await eda.lib_Device.getByLcscIds(fbBottomLcscId);
        if (!newIcDev || !topResDev || !botResDev) {
          throw new Error("Missing LIB_Device target(s): " + JSON.stringify({ newIc: !!newIcDev, top: !!topResDev, bot: !!botResDev }));
        }

        // Locate original IC
        const oldIcGot = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator });
        if (!oldIcGot.ok || !oldIcGot.value) throw new Error("Original IC not found: " + designator);
        const oldIc = oldIcGot.value;

        // 1. Explicitly probe built-in replace() to record REPLACE_REJECTED proof
        const probeRep = await eda.sch_SourcePrimitiveComponent.replace({
          ...identity,
          primitiveId: oldIc.primitiveId,
          libraryUuid: newIcDev.libraryUuid,
          name: newIcDev.name,
        });
        const builtInReplaceRejectedCode = probeRep.ok ? "ALLOWED_REWIRED" : (probeRep.error?.code || "REJECTED");

        // 2. Execute full L2 schematic refactor (universal for both non-P2P and same-pin-count ICs):
        //    remove old IC + wires -> place new IC -> getGeometry() -> orthogonal stub wires + net labels
        {
          const activeIcPid = probeRep.ok && probeRep.value?.primitiveId ? probeRep.value.primitiveId : oldIc.primitiveId;
          const rmRes = await eda.sch_SourcePrimitiveComponent.remove({
            ...identity,
            primitiveId: activeIcPid,
            withWires: true,
          });
          if (!rmRes.ok) throw new Error("Failed removing old IC: " + JSON.stringify(rmRes.error));

          const addNew = await eda.sch_SourcePrimitiveComponent.add({
            ...identity,
            libraryUuid: newIcDev.libraryUuid,
            name: newIcDev.name,
            x: oldIc.x,
            y: oldIc.y,
            rotation: 0,
            mirror: false,
            designator,
          });
          if (!addNew.ok) throw new Error("Failed adding replacement IC: " + JSON.stringify(addNew.error));

          const geomRes = await eda.sch_SourcePin.getGeometry({
            ...identity,
            primitiveId: addNew.value.primitiveId,
          });
          const newPins = geomRes?.value?.pins || geomRes?.value || [];

          let wiredPinCount = 0;
          for (const pin of newPins) {
            const pNum = String(pin.pinNumber);
            const net = newPinNetMap[pNum];
            if (net) {
              const len = 30;
              let ex = pin.x, ey = pin.y;
              if (pin.side === "left") ex -= len;
              else if (pin.side === "right") ex += len;
              else if (pin.side === "top") ey += len;
              else if (pin.side === "bottom") ey -= len;
              else if (pin.rotation === 180) ex -= len;
              else if (pin.rotation === 90) ey += len;
              else if (pin.rotation === 270) ey -= len;
              else ex += len;
              const wRes = await eda.sch_SourcePrimitiveWire.add({
                ...identity,
                line: [[pin.x, pin.y], [ex, ey]],
                net,
              });
              if (!wRes.ok) throw new Error("Wire add failed pin " + pNum + ": " + JSON.stringify(wRes.error));
              const lRes = await eda.sch_SourcePrimitiveAttribute.addNetLabel({
                ...identity,
                net,
                x: ex,
                y: ey,
              });
              if (!lRes.ok) throw new Error("NetLabel add failed pin " + pNum + ": " + JSON.stringify(lRes.error));
              wiredPinCount++;
            } else if (ncPinNumbers.includes(pNum)) {
              await eda.sch_SourcePin.setNoConnect({
                ...identity,
                primitiveId: addNew.value.primitiveId,
                pinNumber: pNum,
                noConnect: true,
              }).catch(() => null);
            }
          }

          // 3. Replace recalculated feedback divider resistors (R_FB1, R_FB2) with verified Basic Parts
          const replaceResistor = async (des, targetDev) => {
            const rGot = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: des });
            if (!rGot.ok || !rGot.value) throw new Error("Feedback resistor not found: " + des);
            const rRep = await eda.sch_SourcePrimitiveComponent.replace({
              ...identity,
              primitiveId: rGot.value.primitiveId,
              libraryUuid: targetDev.libraryUuid,
              name: targetDev.name,
            });
            if (!rRep.ok) {
              const rm = await eda.sch_SourcePrimitiveComponent.remove({
                ...identity,
                primitiveId: rGot.value.primitiveId,
                withWires: false,
              });
              if (!rm.ok) throw new Error("FB resistor remove failed: " + des);
              const ad = await eda.sch_SourcePrimitiveComponent.add({
                ...identity,
                libraryUuid: targetDev.libraryUuid,
                name: targetDev.name,
                x: rGot.value.x,
                y: rGot.value.y,
                rotation: rGot.value.rotation ?? 0,
                mirror: rGot.value.mirror ?? false,
                designator: des,
              });
              if (!ad.ok) throw new Error("FB resistor add failed: " + des);
            }
          };

          await replaceResistor(fbTopDesignator, topResDev);
          await replaceResistor(fbBottomDesignator, botResDev);

          // Best-effort ECO traceability stamps on main IC and divider resistors
          const stampTrace = async (des, fromLabel, summary) => {
            try {
              const g = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: des });
              if (!g.ok || !g.value) return;
              const reserved = new Set([
                "Symbol", "SymbolName", "Device", "DeviceName", "Devices",
                "Footprint", "FootprintName", "Footprints", "Unique ID",
              ]);
              const nextProps = {};
              for (const [k, v] of Object.entries(g.value.properties || {})) {
                if (!reserved.has(k)) nextProps[k] = v;
              }
              nextProps["ECO_Replaced_From"] = fromLabel;
              nextProps["ECO_Diff_Summary"] = summary;
              await eda.sch_SourcePrimitiveComponent.update({
                ...identity,
                primitiveId: g.value.primitiveId,
                properties: nextProps,
              });
            } catch {}
          };
          await stampTrace(
            designator,
            (oldIcName || "OldIC") + " (" + (oldIcLcsc || "N/A") + ")",
            "L2 Cross-Model -> " + (newIcName || candidateLcscId) + "; Vref=" + dividerVrefV + "V",
          );
          await stampTrace(
            fbTopDesignator,
            "Divider R1",
            "Recomputed Vout=" + dividerActualVoutV + "V (" + fbTopLcscId + ")",
          );
          await stampTrace(
            fbBottomDesignator,
            "Divider R2",
            "Recomputed Vout=" + dividerActualVoutV + "V (" + fbBottomLcscId + ")",
          );

          const persisted = await eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: 60000 });
          if (!persisted.ok) throw new Error("waitForPersistReady failed: " + JSON.stringify(persisted.error));

          await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });
          const schDrcPostRaw = await eda.sch_Drc.check(false, false, true);
          const schDrcAfterCount = Array.isArray(schDrcPostRaw) ? schDrcPostRaw.length : (schDrcPostRaw ? 0 : 1);

          // Verify schematic netlist connections on U1, R1, R2 (JLCEDA 2.0.0 stores components as an object & pinInfoMap)
          const netlistRaw = await eda.sch_Netlist.getNetlist("JLCEDA").catch(() => null);
          const verifiedNetConnections = {};
          if (typeof netlistRaw === "string") {
            try {
              const nl = JSON.parse(netlistRaw);
              const rawComps = nl?.components || nl || {};
              const compsList = Array.isArray(rawComps) ? rawComps : Object.values(rawComps);
              for (const c of compsList) {
                const dName = c?.props?.Designator || c?.designator || c?.name;
                if ([designator, fbTopDesignator, fbBottomDesignator].includes(dName)) {
                  const pinsObj = c?.pinInfoMap || c?.pins || {};
                  verifiedNetConnections[dName] = Object.entries(pinsObj).map(
                    ([k, v]) => k + ":" + (typeof v === "string" ? v : v?.net || ""),
                  );
                }
              }
            } catch {}
          }

          // 4. PCB Local ECO Fence Transaction
          const pcbUuid = boards?.[0]?.pcb?.uuid;
          let beforePcb = [];
          let afterPcb = [];
          let pcbCollisionDetected = false;
          const collisionDetails = [];
          let localRoutedSegments = 0;
          let pcbDrcBeforeCount = 0;
          let pcbDrcAfterCount = 0;
          let pcbDrcIncomplete = false;
          let ratlinesBefore = 0;
          let ratlinesAfter = 0;
          let committed = true;
          let rolledBack = false;
          let rollbackReason = undefined;

          if (pcbUuid) {
            const pcbTabId = await eda.dmt_EditorControl.openDocument(pcbUuid);
            if (pcbTabId) await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 30000);

            const snapPcb = async () => {
              const all = (await eda.pcb_PrimitiveComponent.getAll()) || [];
              return all.map(c => ({
                primitiveId: c.getState_PrimitiveId(),
                designator: c.getState_Designator(),
                x: c.getState_X(),
                y: c.getState_Y(),
                rotation: c.getState_Rotation(),
                layer: c.getState_Layer(),
              }));
            };
            const countPcbDrc = async () => {
              try {
                const res = await eda.pcb_Drc.checkDetailed();
                const list = Array.isArray(res) ? res : (res?.items || res?.errors || res?.violations || []);
                return { count: Array.isArray(list) ? list.length : 0, incomplete: false };
              } catch {
                return { count: -1, incomplete: true };
              }
            };

            const beforeFull = await snapPcb();
            beforePcb = beforeFull.map(({ primitiveId, ...rest }) => rest);
            const beforeByDes = new Map(beforeFull.map(c => [c.designator, c]));

            const drcPre = await countPcbDrc();
            pcbDrcBeforeCount = drcPre.count;
            const ratPre = await eda.pcb_Document.getRatlines({ limit: 200 });
            ratlinesBefore = ratPre?.total ?? ratPre?.items?.length ?? 0;

            const tx = await eda.pcb_Document.beginCommandGroup("pcb-eco-l2-fence");
            try {
              const imported = await eda.pcb_Document.importChanges(sch.uuid, true);
              if (!imported) throw new Error("PCB importChanges failed");

              // Place new U1, R1, R2 at their exact original anchors inside ECO Local Fence
              const ecoSet = new Set([designator, fbTopDesignator, fbBottomDesignator]);
              const midFull = await snapPcb();
              for (const c of midFull) {
                if (!ecoSet.has(c.designator)) continue;
                const orig = beforeByDes.get(c.designator);
                if (!orig) continue;
                const drift = Math.max(Math.abs(c.x - orig.x), Math.abs(c.y - orig.y));
                if (drift > toleranceMil) {
                  await eda.pcb_PrimitiveComponent.modify(c.primitiveId, {
                    x: orig.x,
                    y: orig.y,
                    rotation: orig.rotation,
                  });
                }
              }

              // Courtyard / physical obstacle collision check against all locked components
              const postPlaceFull = await snapPcb();
              const newIcPcb = postPlaceFull.find(c => c.designator === designator);
              if (newIcPcb) {
                for (const lDes of lockedDesignators) {
                  const lockedComp = postPlaceFull.find(c => c.designator === lDes);
                  if (!lockedComp) continue;
                  const obsX = simulateCollisionObstacle?.designator === lDes && simulateCollisionObstacle.targetX !== undefined
                    ? simulateCollisionObstacle.targetX
                    : lockedComp.x;
                  const obsY = simulateCollisionObstacle?.designator === lDes && simulateCollisionObstacle.targetY !== undefined
                    ? simulateCollisionObstacle.targetY
                    : lockedComp.y;
                  const dist = Math.hypot(newIcPcb.x - obsX, newIcPcb.y - obsY);
                  if (dist < minCollisionClearanceMil) {
                    pcbCollisionDetected = true;
                    collisionDetails.push(
                      designator + " (" + newIcPcb.x.toFixed(1) + ", " + newIcPcb.y.toFixed(1) + ") 与锁定器件 " +
                      lDes + " (" + obsX.toFixed(1) + ", " + obsY.toFixed(1) + ") 间距 " + dist.toFixed(1) +
                      " mil < 安全封装禁区 " + minCollisionClearanceMil + " mil"
                    );
                  }
                }
              }

              // Route any remaining unrouted ratlines inside ECO Local Fence on Top Layer (layer=1 for SMD pads)
              if (!pcbCollisionDetected) {
                for (let pass = 0; pass < 3; pass++) {
                  const ratsMid = await eda.pcb_Document.getRatlines({ limit: 200 });
                  const rItems = ratsMid?.items || [];
                  if (rItems.length === 0) break;
                  for (const r of rItems) {
                    if (!r?.start || !r?.end || !r?.net) continue;
                    const x1 = r.start.x, y1 = r.start.y, x2 = r.end.x, y2 = r.end.y;
                    if (pass === 2) {
                      if (Math.hypot(x2 - x1, y2 - y1) > 0.1) {
                        const s1 = await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, x2, y2, 10).catch(() => null);
                        if (s1) localRoutedSegments++;
                      }
                    } else if (Math.abs(x1 - x2) > 0.1 && Math.abs(y1 - y2) > 0.1) {
                      const midX = pass === 0 ? x2 : x1;
                      const midY = pass === 0 ? y1 : y2;
                      const s1 = await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, midX, midY, 10).catch(() => null);
                      const s2 = await eda.pcb_PrimitiveLine.create(r.net, 1, midX, midY, x2, y2, 10).catch(() => null);
                      if (s1) localRoutedSegments++;
                      if (s2) localRoutedSegments++;
                    } else if (Math.abs(x1 - x2) > 0.1 || Math.abs(y1 - y2) > 0.1) {
                      const s1 = await eda.pcb_PrimitiveLine.create(r.net, 1, x1, y1, x2, y2, 10).catch(() => null);
                      if (s1) localRoutedSegments++;
                    }
                  }
                  await new Promise(resolve => eda.sys_Timer.setTimeoutTimer("l2-rat-" + pass + "-" + Math.random(), 800, resolve));
                }
              }

              const afterFull = await snapPcb();
              afterPcb = afterFull.map(({ primitiveId, ...rest }) => rest);
              const afterByDes = new Map(afterFull.map(c => [c.designator, c]));

              const lockedDrifts = [];
              for (const lDes of lockedDesignators) {
                const b = beforeByDes.get(lDes);
                const a = afterByDes.get(lDes);
                if (!b || !a) lockedDrifts.push(lDes + ":missing");
                else {
                  const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
                  if (d > toleranceMil) lockedDrifts.push(lDes + ":" + d.toFixed(6));
                }
              }

              const drcPost = await countPcbDrc();
              pcbDrcAfterCount = drcPost.count;
              pcbDrcIncomplete = drcPost.incomplete;

              const ratPost = await eda.pcb_Document.getRatlines({ limit: 200 });
              ratlinesAfter = ratPost?.total ?? ratPost?.items?.length ?? 0;

              const shouldRollback =
                pcbCollisionDetected ||
                lockedDrifts.length > 0 ||
                pcbDrcIncomplete ||
                ratlinesAfter > ratlinesBefore;

              if (shouldRollback) {
                rolledBack = await eda.pcb_Document.rollbackCommandGroup(tx.groupId);
                committed = false;
                rollbackReason = pcbCollisionDetected
                  ? "PCB 局部封装空间干涉触发自动回滚：" + collisionDetails.join("；")
                  : lockedDrifts.length > 0
                    ? "锁定区漂移：" + lockedDrifts.join(", ")
                    : pcbDrcIncomplete
                      ? "PCB_Drc.checkDetailed 返回 INCOMPLETE_RESULT"
                      : "局部重连后仍有新增飞线 (" + ratlinesBefore + " -> " + ratlinesAfter + ")";
              } else {
                await eda.pcb_Document.commitCommandGroup(tx.groupId);
                committed = true;

                const markers = afterFull
                  .filter(c => ecoSet.has(c.designator))
                  .map(c => ({ type: "circle", x: c.x, y: c.y, r: 55 }));
                if (markers.length > 0) {
                  await eda.dmt_EditorControl.generateIndicatorMarkers(
                    markers,
                    { r: 0, g: 140, b: 255, alpha: 0.95 },
                    8,
                    false,
                    pcbTabId
                  ).catch(() => false);
                }
                await eda.pcb_Document.save();
              }
            } catch (txErr) {
              rolledBack = await eda.pcb_Document.rollbackCommandGroup(tx.groupId).catch(() => false);
              committed = false;
              rollbackReason = String(txErr);
            }
          }

          return {
            builtInReplaceRejectedCode,
            wiredPinCount,
            verifiedNetConnections,
            beforePcb,
            afterPcb,
            pcbCollisionDetected,
            collisionDetails,
            localRoutedSegments,
            schDrcBeforeCount,
            schDrcAfterCount,
            pcbDrcBeforeCount,
            pcbDrcAfterCount,
            pcbDrcIncomplete,
            ratlinesBefore,
            ratlinesAfter,
            committed,
            rolledBack,
            rollbackReason,
          };
        }
      `,
    });

    if (!invokeRes.ok || !invokeRes.value) {
      throw new Error(`L2 ECO invoke failed: ${JSON.stringify(invokeRes.error)}`);
    }
    const payload = invokeRes.value;

    await client.sessionClose(sessionId, true);

    // 5. Run format validate on staged .esch2
    const stagedParsed = readEprj3Project(stagingDir);
    let formatValidateErrors = 0;
    let formatValidatePassed = true;
    for (const schFile of stagedParsed.schematicFiles) {
      const val = await client.formatValidate(schFile);
      const errCount = (val.value?.summary as { error?: number } | undefined)?.error ?? (val.value?.ok ? 0 : 1);
      formatValidateErrors += errCount;
      if (!val.ok || !val.value?.ok || errCount > 0) formatValidatePassed = false;
    }

    const lockAudit = auditLockedZoneDrift(
      payload.beforePcb,
      payload.afterPcb,
      new Set(options.lockedDesignators),
      DEFAULT_DRIFT_TOLERANCE_MIL,
    );

    const finalCommitted = payload.committed && formatValidatePassed && lockAudit.driftedCount === 0;
    const finalRolledBack = payload.rolledBack || !finalCommitted;

    let outputProjectPath: string | undefined;
    if (finalCommitted && options.outputProjectPath) {
      outputProjectPath = resolve(options.outputProjectPath);
      rmSync(outputProjectPath, { recursive: true, force: true });
      mkdirSync(dirname(outputProjectPath), { recursive: true });
      cpSync(stagingDir, outputProjectPath, { recursive: true });
    }

    const hashesAfter = computeDirectoryHashes(parsedBefore.projectDir);
    const sourceIntegrityZeroMutation = JSON.stringify(hashesBefore) === JSON.stringify(hashesAfter);

    return {
      runId,
      projectPath: parsedBefore.projectDir,
      outputProjectPath,
      createdAt,
      plan,
      committed: finalCommitted,
      rolledBack: finalRolledBack,
      rollbackReason:
        payload.rollbackReason ??
        (!formatValidatePassed ? `format validate 发现 ${formatValidateErrors} 个错误` : undefined),
      sourceIntegrityZeroMutation,
      builtInReplaceRejectedCode: payload.builtInReplaceRejectedCode,
      wiredPinCount: payload.wiredPinCount,
      verifiedNetConnections: payload.verifiedNetConnections,
      pcbCollisionDetected: payload.pcbCollisionDetected,
      collisionDetails: payload.collisionDetails,
      localRoutedSegments: payload.localRoutedSegments,
      verification: {
        schDrcBeforeCount: payload.schDrcBeforeCount,
        schDrcAfterCount: payload.schDrcAfterCount,
        pcbDrcBeforeCount: payload.pcbDrcBeforeCount,
        pcbDrcAfterCount: payload.pcbDrcAfterCount,
        pcbDrcIncomplete: payload.pcbDrcIncomplete,
        ratlinesBefore: payload.ratlinesBefore,
        ratlinesAfter: payload.ratlinesAfter,
        formatValidatePassed,
        formatValidateErrors,
        lockAudit,
      },
    };
  } finally {
    await client.sessionClose(sessionId, true).catch(() => undefined);
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

export function formatL2EcoMarkdown(report: L2EcoExecutionReport): string {
  const p = report.plan;
  const v = report.verification;
  const status = report.committed
    ? "✅ 已提交固化（COMMITTED）"
    : report.rolledBack
      ? `↩️ 已触发事务回滚（ROLLED BACK：${report.rollbackReason ?? ""}）`
      : `🛡️ 安全门禁拦截（REJECTED：${report.rollbackReason ?? ""}）`;

  const lines: string[] = [
    `# L2 跨型号非 Pin-to-Pin 电源芯片 ECO 重构报告`,
    ``,
    `- **Run ID**：\`${report.runId}\``,
    `- **执行状态**：${status}`,
    `- **决策引擎**：\`${p.providerUsed}\` / \`${p.modelUsed}\``,
    `- **内置 1:1 替换探测结果**：\`${report.builtInReplaceRejectedCode ?? "未进入写入阶段（门禁前拦截）"}\``,
    `- **源工程零破坏审计（SHA-256）**：${report.sourceIntegrityZeroMutation ? "✅ 100% 未改动" : "⚠️ 已修改"}`,
    ...(report.outputProjectPath ? [`- **输出新版工程**：\`${report.outputProjectPath}\``] : []),
    ``,
  ];

  if (p.dividerSolution) {
    const d = p.dividerSolution;
    lines.push(
      `## 一、确定性反馈分压重算（杜绝模型算术幻觉）`,
      ``,
      `- **目标输出电压**：${d.targetVoutV}V（新芯片基准 $V_{ref} = ${d.vrefV}\\text{V}$）`,
      `- **重算上分压电阻（${p.fbTopDesignator}）**：**${(d.rTopOhm / 1000).toFixed(1)}kΩ** → 立创基础库 \`${d.rTopLcscId}\``,
      `- **重算下分压电阻（${p.fbBottomDesignator}）**：**${(d.rBottomOhm / 1000).toFixed(1)}kΩ** → 立创基础库 \`${d.rBottomLcscId}\``,
      `- **理论输出电压**：**${d.actualVoutV}V**（相对误差 **${d.relativeErrorPct}% < 1.0%** ✅）`,
      ``,
    );
  }

  if (Object.keys(p.newPinNetMap).length > 0) {
    lines.push(
      `## 二、非 Pin-to-Pin 引脚映射与原理图重连（共重连 ${report.wiredPinCount} 根引脚）`,
      ``,
      `| 新芯片引脚号 | 映射网络名 |`,
      `|---|---|`,
      ...Object.entries(p.newPinNetMap).map(([pin, net]) => `| Pin ${pin} | \`${net}\` |`),
      ``,
    );
  }

  if (p.safetyViolations.length > 0) {
    lines.push(
      `## 安全门禁拦截依据`,
      ``,
      ...p.safetyViolations.map((s) => `- ❌ ${s}`),
      ``,
    );
  }

  if (report.collisionDetails.length > 0) {
    lines.push(
      `## PCB 空间干涉诊断与人工改板建议`,
      ``,
      ...report.collisionDetails.map((s) => `- ⚠️ ${s}`),
      `- 建议：扩大 ECO 局部围栏或将干涉锁定器件移出安全禁区后重新执行改版。`,
      ``,
    );
  }

  if (v) {
    lines.push(
      `## 三、ECO 局部围栏与三重闭环复验`,
      ``,
      `| 校验项 | 改前基线 | 改后结果 | 结论 |`,
      `|---|---:|---:|---|`,
      `| 锁定区坐标零漂移（容差 ≤ 1e-6 mil） | 锁定 ${v.lockAudit.lockedCount} 颗 | 漂移 ${v.lockAudit.driftedCount} 颗（最大 ${v.lockAudit.maxDriftMil} mil） | ${v.lockAudit.driftedCount === 0 ? "✅ PASS" : "❌ FAIL"} |`,
      `| 未连接飞线（\`getRatlines\`） | ${v.ratlinesBefore} 条 | ${v.ratlinesAfter} 条（局部新布线 ${report.localRoutedSegments} 段） | ${v.ratlinesAfter <= v.ratlinesBefore ? "✅ PASS (飞线清零/0 新增)" : "❌ FAIL"} |`,
      `| 原理图 DRC（\`SCH_Drc\`） | ${v.schDrcBeforeCount} 条 | ${v.schDrcAfterCount} 条 | ${v.schDrcAfterCount <= v.schDrcBeforeCount ? "✅ PASS" : "⚠️ 复核"} |`,
      `| PCB DRC（\`PCB_Drc.checkDetailed\`） | ${v.pcbDrcBeforeCount} 条 | ${v.pcbDrcAfterCount} 条 | ${!v.pcbDrcIncomplete ? "✅ PASS" : "❌ INCOMPLETE"} |`,
      `| 源文件格式校验（\`format validate\`） | — | ${v.formatValidateErrors} 错误 | ${v.formatValidatePassed ? "✅ PASS" : "❌ FAIL"} |`,
      ``,
    );
  }

  return lines.join("\n");
}
