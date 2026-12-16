import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  auditLockedZoneDrift,
  DEFAULT_DRIFT_TOLERANCE_MIL,
  diagnoseBom,
  type EcoAppliedChange,
  type EcoTransactionReport,
  type EcoVariantTarget,
  type EcoVerificationSummary,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { enrichBomParts } from "./device-resolver.js";
import { readEprj3Project } from "./eprj3-reader.js";

export interface ApplyL1EcoOptions {
  projectPath: string;
  outputProjectPath?: string;
  target: EcoVariantTarget;
  snapshotPath?: string;
  liveLookup?: boolean;
  nominalRailVoltageV?: number;
  /** For verifying transactional rollback behavior deterministically */
  forceRollbackTest?: boolean;
  client?: LcedaCliClient;
}

interface EdaApplyPayload {
  applied: Array<{
    designator: string;
    fromLcscId?: string;
    fromName: string;
    toLcscId: string;
    toName: string;
    method: "source-replace" | "source-replace-fallback";
  }>;
  beforePcb: Array<{ designator: string; x: number; y: number; rotation: number; layer: number }>;
  afterPcb: Array<{ designator: string; x: number; y: number; rotation: number; layer: number }>;
  restoredDesignators: string[];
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

export async function executeL1EcoApply(options: ApplyL1EcoOptions): Promise<EcoTransactionReport> {
  const client = options.client ?? new LcedaCliClient();
  const runId = `eco-${Date.now()}`;
  const createdAt = new Date().toISOString();

  // 1. Read & diagnose source project
  const parsedBefore = readEprj3Project(options.projectPath);
  const siblingSnapshot = join(dirname(parsedBefore.projectDir), "device-snapshot.json");
  const snapshotPath = options.snapshotPath ?? (existsSync(siblingSnapshot) ? siblingSnapshot : undefined);

  const { parts: enrichedBefore, resolverMode } = await enrichBomParts(parsedBefore.bomParts, {
    snapshotPath,
    live: options.liveLookup ?? false,
    client,
  });

  const diagBefore = diagnoseBom(enrichedBefore, {
    projectPath: parsedBefore.projectDir,
    target: options.target,
    resolverMode,
    nominalRailVoltageV: options.nominalRailVoltageV,
  });

  const l1Items = diagBefore.items.filter(
    (item) =>
      (item.action === "L1_BASIC_CONVERGE" ||
        (options.target === "wide-temp-margin" && item.action === "MARGIN_UPGRADE")) &&
      Boolean(item.recommendedLcscId),
  );
  const appliedSet = new Set(l1Items.map((i) => i.designator));
  const guardedItems = diagBefore.items.filter(
    (item) =>
      !appliedSet.has(item.designator) &&
      (item.action === "MANUAL_REVIEW" || item.action === "L2_CROSS_MODEL_ECO" || item.action === "MARGIN_UPGRADE"),
  );

  if (l1Items.length === 0) {
    return {
      runId,
      projectPath: parsedBefore.projectDir,
      target: options.target,
      committed: false,
      rolledBack: false,
      rollbackReason: "没有可自动执行的 L1 基础库收敛项，原工程保持 0 改动",
      beforeSummary: diagBefore.summary,
      afterSummary: diagBefore.summary,
      appliedChanges: [],
      guardedItems,
      createdAt,
    };
  }

  // 2. Verify live LCEDA-Pro bridge & discover allowed project root
  const doc = await client.doctor();
  if (!doc.ok || !doc.value?.connected) {
    throw new Error("LCEDA-Pro bridge is not connected. Open JLCEDA Pro (HALF_OFFLINE) first.");
  }

  // Query allowed project root via an existing alive session or temporary probe session
  const sessions = await client.sessionList();
  const aliveSession = sessions.value?.find((s) => (s as { status?: string }).status === "alive");
  let rootQuerySessionId = aliveSession?.sessionId;
  let createdRootSession = false;
  if (!rootQuerySessionId) {
    const tmp = await client.open({ headless: true });
    if (!tmp.ok || !tmp.value?.sessionId) {
      throw new Error(`Failed to open session to query project roots: ${JSON.stringify(tmp.error)}`);
    }
    rootQuerySessionId = tmp.value.sessionId;
    createdRootSession = true;
  }

  let projectsRoot: string;
  try {
    const rootRes = await client.invoke<{ projects: string[] }>({
      sessionId: rootQuerySessionId,
      code: `return { projects: await eda.sys_FileSystem.getProjectsPaths() };`,
    });
    if (!rootRes.ok || !rootRes.value?.projects?.[0]) {
      throw new Error(`Failed to resolve SYS_FileSystem.getProjectsPaths(): ${JSON.stringify(rootRes.error)}`);
    }
    projectsRoot = rootRes.value.projects[0];
  } finally {
    if (createdRootSession && rootQuerySessionId) {
      await client.sessionClose(rootQuerySessionId, true);
    }
  }

  // 3. Stage an isolated copy of the .eprj3 folder inside the allowed LCEDA-Pro project root
  const stagingDir = join(projectsRoot, `pcb-eco-tx-${runId}`);
  cpSync(parsedBefore.projectDir, stagingDir, { recursive: true });
  const manifestName = readdirSync(stagingDir).find((f) => f.endsWith(".eprj3"));
  if (!manifestName) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw new Error(`No .eprj3 manifest file found inside ${parsedBefore.projectDir}`);
  }
  const stagedManifestPath = join(stagingDir, manifestName);

  // 4. Open staged .eprj3 in an isolated headless session and run transactional ECO
  const opened = await client.open({ path: stagedManifestPath, headless: true });
  if (!opened.ok || !opened.value?.sessionId) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw new Error(`Failed to open staged .eprj3 project: ${JSON.stringify(opened.error)}`);
  }
  const sessionId = opened.value.sessionId;

  try {
    const l1Plan = l1Items.map((it) => {
      const srcPart = enrichedBefore.find((p) => p.designator === it.designator);
      return {
        designator: it.designator,
        schematicName: srcPart?.schematicName,
        pageName: srcPart?.pageName,
        fromLcscId: it.lcscId,
        fromName: it.name,
        toLcscId: it.recommendedLcscId!,
        toName: it.recommendedName ?? it.recommendedLcscId!,
        rationale: it.reasons.join("；"),
      };
    });

    const lockedDesignators = enrichedBefore
      .map((p) => p.designator)
      .filter((des) => !l1Plan.some((p) => p.designator === des));

    const invokeRes = await client.invoke<EdaApplyPayload>({
      sessionId,
      timeoutMs: 180_000,
      args: {
        l1Plan,
        lockedDesignators,
        toleranceMil: DEFAULT_DRIFT_TOLERANCE_MIL,
        forceRollbackTest: Boolean(options.forceRollbackTest),
      },
      code: `
        const { l1Plan, lockedDesignators, toleranceMil, forceRollbackTest } = __CLI__.args;
        let projInfo = null;
        for (let i = 0; i < 30; i++) {
          await eda.dmt_Project.waitForReady(undefined, 10000).catch(() => false);
          projInfo = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
          if (projInfo?.uuid) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("proj-w-" + i + "-" + Math.random(), 500, r));
        }
        if (!projInfo?.uuid) {
          throw new Error("Project did not mount in headless session: getCurrentProjectInfo() returned null/undefined");
        }
        const projectId = projInfo.uuid;

        let schematics = [];
        for (let i = 0; i < 15; i++) {
          schematics = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
          if (schematics.length > 0 && schematics[0]?.page?.length > 0) break;
          await new Promise(r => eda.sys_Timer.setTimeoutTimer("eco-w-" + i + "-" + Math.random(), 400, r));
        }
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        const sch = schematics[0];
        const page = sch?.page?.[0];
        if (!sch || !page) throw new Error("Schematic page unavailable in staged project");

        // Open schematic page first for baseline SCH_Drc measurement
        const schTabId = await eda.dmt_EditorControl.openDocument(page.uuid);
        if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 30000);
        await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });
        const schDrcBeforeRaw = await eda.sch_Drc.check(false, false, true);
        const schDrcBeforeCount = Array.isArray(schDrcBeforeRaw) ? schDrcBeforeRaw.length : (schDrcBeforeRaw ? 0 : 1);

        // Pre-fetch unique target Basic Part devices via LIB_Device.getByLcscIds
        const targetDevMap = {};
        for (const cid of [...new Set(l1Plan.map(p => p.toLcscId))]) {
          const dev = await eda.lib_Device.getByLcscIds(cid);
          if (!dev) throw new Error("Target Basic Part not found in LIB_Device: " + cid);
          targetDevMap[cid] = dev;
        }

        // Execute schematic replacements via Source API
        const applied = [];
        for (const item of l1Plan) {
          const identity = {
            projectId,
            schematicName: item.schematicName || sch.name,
            pageName: item.pageName || page.name,
          };
          const got = await eda.sch_SourcePrimitiveComponent.get({
            ...identity,
            designator: item.designator,
          });
          if (!got.ok || !got.value) {
            throw new Error("Could not locate " + item.designator + ": " + JSON.stringify(got.error));
          }
          const orig = got.value;
          const targetDev = targetDevMap[item.toLcscId];

          const repRes = await eda.sch_SourcePrimitiveComponent.replace({
            ...identity,
            primitiveId: orig.primitiveId,
            libraryUuid: targetDev.libraryUuid,
            name: targetDev.name,
          });

          if (repRes.ok) {
            applied.push({
              designator: item.designator,
              fromLcscId: item.fromLcscId,
              fromName: item.fromName,
              toLcscId: item.toLcscId,
              toName: targetDev.name,
              method: "source-replace",
            });
          } else {
            // Fallback for cross-symbol same-footprint passives when replace rejects tolerance
            const rmRes = await eda.sch_SourcePrimitiveComponent.remove({
              ...identity,
              primitiveId: orig.primitiveId,
              withWires: false,
            });
            if (!rmRes.ok) {
              throw new Error("Fallback remove failed for " + item.designator + ": " + JSON.stringify(rmRes.error));
            }
            const addRes = await eda.sch_SourcePrimitiveComponent.add({
              ...identity,
              libraryUuid: targetDev.libraryUuid,
              name: targetDev.name,
              x: orig.x,
              y: orig.y,
              rotation: orig.rotation ?? 0,
              mirror: orig.mirror ?? false,
              designator: item.designator,
            });
            if (!addRes.ok) {
              throw new Error("Fallback add failed for " + item.designator + ": " + JSON.stringify(addRes.error));
            }
            applied.push({
              designator: item.designator,
              fromLcscId: item.fromLcscId,
              fromName: item.fromName,
              toLcscId: item.toLcscId,
              toName: targetDev.name,
              method: "source-replace-fallback",
            });
          }

          // Best-effort non-blocking ECO traceability stamp in native JLCEDA properties
          try {
            const post = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: item.designator });
            if (post.ok && post.value) {
              const reserved = new Set([
                "Symbol", "SymbolName", "Device", "DeviceName", "Devices",
                "Footprint", "FootprintName", "Footprints", "Unique ID",
              ]);
              const nextProps = {};
              for (const [k, v] of Object.entries(post.value.properties || {})) {
                if (!reserved.has(k)) nextProps[k] = v;
              }
              nextProps["ECO_Replaced_From"] = (item.fromName || "") + " (" + (item.fromLcscId || "N/A") + ")";
              nextProps["ECO_Diff_Summary"] = "Extended->Basic (" + item.toLcscId + ")";
              await eda.sch_SourcePrimitiveComponent.update({
                ...identity,
                primitiveId: post.value.primitiveId,
                properties: nextProps,
              });
            }
          } catch {}
        }

        const persisted = await eda.sch_SourceDocument.waitForPersistReady({
          projectId,
          timeoutMs: 60000,
        });
        if (!persisted.ok) throw new Error("waitForPersistReady failed: " + JSON.stringify(persisted.error));

        // Wait for schematic read-model consistency and re-run SCH_Drc
        await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 60000 });
        const schDrcAfterRaw = await eda.sch_Drc.check(false, false, true);
        const schDrcAfterCount = Array.isArray(schDrcAfterRaw) ? schDrcAfterRaw.length : (schDrcAfterRaw ? 0 : 1);

        // Open linked PCB, capture baseline coordinates/DRC/ratlines, run transactional importChanges
        const pcbUuid = boards?.[0]?.pcb?.uuid;
        let beforePcb = [];
        let afterPcb = [];
        const restoredDesignators = [];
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
            } catch (e) {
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

          const tx = await eda.pcb_Document.beginCommandGroup("pcb-eco-apply-l1");
          try {
            const imported = await eda.pcb_Document.importChanges(sch.uuid, true);
            if (!imported) {
              throw new Error("PCB_Document.importChanges returned false");
            }

            // Restore original (x, y, rotation) for any replaced component shifted during fallback sync
            const midFull = await snapPcb();
            const replacedSet = new Set(applied.map(a => a.designator));
            for (const comp of midFull) {
              if (!replacedSet.has(comp.designator)) continue;
              const orig = beforeByDes.get(comp.designator);
              if (!orig) continue;
              const drift = Math.max(Math.abs(comp.x - orig.x), Math.abs(comp.y - orig.y));
              if (drift > toleranceMil) {
                await eda.pcb_PrimitiveComponent.modify(comp.primitiveId, {
                  x: orig.x,
                  y: orig.y,
                  rotation: orig.rotation,
                });
                restoredDesignators.push(comp.designator);
              }
            }

            const afterFull = await snapPcb();
            afterPcb = afterFull.map(({ primitiveId, ...rest }) => rest);
            const afterByDes = new Map(afterFull.map(c => [c.designator, c]));

            // Check locked-zone 0-drift gate
            const lockedDrifts = [];
            for (const des of lockedDesignators) {
              const b = beforeByDes.get(des);
              const a = afterByDes.get(des);
              if (!b || !a) {
                lockedDrifts.push(des + ":missing");
              } else {
                const drift = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
                if (drift > toleranceMil) lockedDrifts.push(des + ":" + drift.toFixed(6));
              }
            }

            const drcPost = await countPcbDrc();
            pcbDrcAfterCount = drcPost.count;
            pcbDrcIncomplete = drcPost.incomplete;

            const ratPost = await eda.pcb_Document.getRatlines({ limit: 200 });
            ratlinesAfter = ratPost?.total ?? ratPost?.items?.length ?? 0;

            const shouldRollback =
              forceRollbackTest ||
              lockedDrifts.length > 0 ||
              pcbDrcIncomplete ||
              (pcbDrcBeforeCount >= 0 && pcbDrcAfterCount > pcbDrcBeforeCount) ||
              ratlinesAfter > ratlinesBefore ||
              schDrcAfterCount > schDrcBeforeCount;

            if (shouldRollback) {
              rolledBack = await eda.pcb_Document.rollbackCommandGroup(tx.groupId);
              committed = false;
              rollbackReason = forceRollbackTest
                ? "强制回滚验证模式触发事务回滚"
                : lockedDrifts.length > 0
                  ? "锁定区发生坐标漂移: " + lockedDrifts.join(", ")
                  : pcbDrcIncomplete
                    ? "PCB_Drc.checkDetailed 返回 INCOMPLETE_RESULT"
                    : pcbDrcAfterCount > pcbDrcBeforeCount
                      ? "PCB DRC 违例增加 (" + pcbDrcBeforeCount + " -> " + pcbDrcAfterCount + ")"
                      : ratlinesAfter > ratlinesBefore
                        ? "未连接飞线增加 (" + ratlinesBefore + " -> " + ratlinesAfter + ")"
                        : "原理图 DRC 违例增加 (" + schDrcBeforeCount + " -> " + schDrcAfterCount + ")";
            } else {
              await eda.pcb_Document.commitCommandGroup(tx.groupId);
              committed = true;

              // Highlight modified components on PCB canvas with indicator markers
              const markers = afterFull
                .filter(c => replacedSet.has(c.designator))
                .map(c => ({ type: "circle", cx: c.x, cy: c.y, r: 45 }));
              if (markers.length > 0) {
                await eda.dmt_EditorControl.generateIndicatorMarkers(
                  markers,
                  { r: 0, g: 180, b: 120, alpha: 0.9 },
                  6,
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
          applied,
          beforePcb,
          afterPcb,
          restoredDesignators,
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
      `,
    });

    if (!invokeRes.ok || !invokeRes.value) {
      throw new Error(`ECO apply invoke failed: ${JSON.stringify(invokeRes.error)}`);
    }
    const payload = invokeRes.value;

    // Close headless session before validating disk files & copying output
    await client.sessionClose(sessionId, true);

    // 5. Run format validate on all modified .esch2 files on disk
    const stagedParsed = readEprj3Project(stagingDir);
    let formatValidateErrors = 0;
    let formatValidatePassed = true;
    for (const schFile of stagedParsed.schematicFiles) {
      const val = await client.formatValidate(schFile);
      const errCount = (val.value?.summary as { error?: number } | undefined)?.error ?? (val.value?.ok ? 0 : 1);
      formatValidateErrors += errCount;
      if (!val.ok || !val.value?.ok || errCount > 0) {
        formatValidatePassed = false;
      }
    }

    const lockAudit = auditLockedZoneDrift(
      payload.beforePcb,
      payload.afterPcb,
      new Set(lockedDesignators),
      DEFAULT_DRIFT_TOLERANCE_MIL,
    );

    const verification: EcoVerificationSummary = {
      schDrcBeforeCount: payload.schDrcBeforeCount,
      schDrcAfterCount: payload.schDrcAfterCount,
      schDrcDelta: payload.schDrcAfterCount - payload.schDrcBeforeCount,
      schDrcPassed: payload.schDrcAfterCount <= payload.schDrcBeforeCount,
      pcbDrcBeforeCount: payload.pcbDrcBeforeCount,
      pcbDrcAfterCount: payload.pcbDrcAfterCount,
      pcbDrcDelta: payload.pcbDrcAfterCount - payload.pcbDrcBeforeCount,
      pcbDrcPassed: !payload.pcbDrcIncomplete && payload.pcbDrcAfterCount <= payload.pcbDrcBeforeCount,
      pcbDrcIncomplete: payload.pcbDrcIncomplete,
      formatValidatePassed,
      formatValidateErrors,
      ratlinesBefore: payload.ratlinesBefore,
      ratlinesAfter: payload.ratlinesAfter,
      unroutedRatlinesDelta: payload.ratlinesAfter - payload.ratlinesBefore,
      lockAudit,
    };

    const finalCommitted = payload.committed && formatValidatePassed && lockAudit.driftedCount === 0;
    const finalRolledBack = payload.rolledBack || !finalCommitted;
    const rollbackReason =
      payload.rollbackReason ??
      (!formatValidatePassed ? `format validate 发现 ${formatValidateErrors} 个错误，已中止输出` : undefined);

    // Compute per-component drift for applied changes
    const beforeMap = new Map(payload.beforePcb.map((p) => [p.designator, p]));
    const afterMap = new Map(payload.afterPcb.map((p) => [p.designator, p]));
    const restoredSet = new Set(payload.restoredDesignators);
    const planReasonMap = new Map(l1Plan.map((p) => [p.designator, p.rationale]));

    const appliedChanges: EcoAppliedChange[] = payload.applied.map((a) => {
      const b = beforeMap.get(a.designator);
      const af = afterMap.get(a.designator);
      const driftMil =
        b && af ? Math.max(Math.abs(af.x - b.x), Math.abs(af.y - b.y)) : 0;
      return {
        ...a,
        pcbPositionRestored: restoredSet.has(a.designator),
        driftMil: Math.round(driftMil * 1e6) / 1e6,
        rationale: planReasonMap.get(a.designator) ?? "",
      };
    });

    // 6. Re-diagnose the persisted staged project to verify real Before -> After delta
    let afterSummary = diagBefore.summary;
    let outputProjectPath: string | undefined;
    if (finalCommitted) {
      const { parts: enrichedAfter, resolverMode: afterMode } = await enrichBomParts(
        stagedParsed.bomParts,
        { snapshotPath, live: false, client },
      );
      const diagAfter = diagnoseBom(enrichedAfter, {
        projectPath: options.outputProjectPath ? resolve(options.outputProjectPath) : stagingDir,
        target: options.target,
        resolverMode: afterMode,
        nominalRailVoltageV: options.nominalRailVoltageV,
      });
      afterSummary = diagAfter.summary;

      if (options.outputProjectPath) {
        outputProjectPath = resolve(options.outputProjectPath);
        rmSync(outputProjectPath, { recursive: true, force: true });
        mkdirSync(dirname(outputProjectPath), { recursive: true });
        cpSync(stagingDir, outputProjectPath, { recursive: true });
      }
    }

    return {
      runId,
      projectPath: parsedBefore.projectDir,
      outputProjectPath,
      target: options.target,
      committed: finalCommitted,
      rolledBack: finalRolledBack,
      rollbackReason,
      beforeSummary: diagBefore.summary,
      afterSummary: finalCommitted ? afterSummary : diagBefore.summary,
      appliedChanges,
      guardedItems,
      verification,
      createdAt,
    };
  } finally {
    await client.sessionClose(sessionId, true).catch(() => undefined);
    rmSync(stagingDir, { recursive: true, force: true });
  }
}
