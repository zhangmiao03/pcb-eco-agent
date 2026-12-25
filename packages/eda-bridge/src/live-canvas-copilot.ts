import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  planL2CrossModelEco,
  type EcoVariantTarget,
  type L2VerifiedEcoPlan,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { inspectLiveGuiSession, listLiveEdaSessions, type LiveEdaSessionSummary } from "./live-gui-bridge.js";
import { resolveUniversalL2Input } from "./universal-l2-resolver.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const DEFAULT_BACKUP_DIR = join(REPO_ROOT, ".pcb-eco-data", "live-backups");

export interface LivePlacementItem {
  designator: string;
  primitiveId: string;
  lcscId: string;
  name: string;
  footprint: string;
  x: number;
  y: number;
  schematicName: string;
  pageName: string;
}

export interface PlaceLivePartResult {
  sessionId: string;
  backupId: string;
  projectName: string;
  lcscId: string;
  deviceName: string;
  footprint: string;
  placed: LivePlacementItem[];
  zoomed: boolean;
}

export interface LiveL1AppliedEntry {
  designator: string;
  fromLcscId: string;
  fromName: string;
  toLcscId: string;
  toName: string;
  method: "source-replace" | "source-replace-fallback";
  schematicName: string;
  pageName: string;
  x: number;
  y: number;
  rotation: number;
  mirror: boolean;
}

export interface ApplyLiveL1Result {
  sessionId: string;
  backupId: string | null;
  backupProjectDir?: string;
  projectName: string;
  appliedChanges: LiveL1AppliedEntry[];
  skippedChanges: Array<{ designator: string; reason: string }>;
  beforeBasicRatePct: number;
  afterBasicRatePct: number;
  savedFeederFeeCny: number;
  pcbSynced: boolean;
  highlightedCount: number;
}

export interface UndoLiveActionResult {
  sessionId: string;
  backupId: string;
  kind: "place" | "l1-costdown" | "l2-replace";
  restoredCount: number;
  failedCount: number;
  pcbSynced: boolean;
  clearedMarkers: boolean;
}

export interface LiveL2BackupState {
  schematicName: string;
  pageName: string;
  designator: string;
  oldIcLcscId: string;
  oldIcName: string;
  oldIcX: number;
  oldIcY: number;
  oldIcRotation: number;
  oldIcMirror: boolean;
  oldPinNetByNumber: Record<string, string>;
  oldPinNetByName: Record<string, string>;
  fbTopDesignator: string;
  oldFbTopLcscId: string;
  fbTopX: number;
  fbTopY: number;
  fbTopRotation: number;
  fbTopMirror: boolean;
  fbBottomDesignator: string;
  oldFbBottomLcscId: string;
  fbBottomX: number;
  fbBottomY: number;
  fbBottomRotation: number;
  fbBottomMirror: boolean;
}

export interface ApplyLiveL2Result {
  sessionId: string;
  approved: boolean;
  committed: boolean;
  backupId: string | null;
  backupProjectDir?: string;
  projectName: string;
  designator: string;
  oldIcName: string;
  oldIcLcscId: string;
  newIcName: string;
  newIcLcscId: string;
  wiredPinCount: number;
  divider?: L2VerifiedEcoPlan["dividerSolution"];
  fbTopDesignator: string;
  fbBottomDesignator: string;
  safetyViolations: string[];
  pcbSynced: boolean;
  highlightedCount: number;
}

export interface OpenDemoBoardResult {
  sessionId: string;
  boardId: "case01" | "case02";
  friendlyName: string;
  projectPath: string;
  schUuid?: string;
  pcbUuid?: string;
}

interface LiveBackupManifest {
  backupId: string;
  kind: "place" | "l1-costdown" | "l2-replace";
  sessionId: string;
  projectName: string;
  backupProjectDir?: string;
  createdAt: string;
  undone?: boolean;
  placedItems?: LivePlacementItem[];
  l1Changes?: LiveL1AppliedEntry[];
  l2State?: LiveL2BackupState;
  pcbSynced?: boolean;
}

/**
 * Pure helper to pick the next non-overlapping schematic placement coordinates inside an A4 sheet.
 */
export function computeNextOpenSchematicSlot(
  existing: Array<{ x: number; y: number }>,
  count = 1,
): Array<{ x: number; y: number }> {
  const slots: Array<{ x: number; y: number }> = [];
  const occupied = existing.map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }));

  const minDistSq = 95 * 95;
  const isFree = (x: number, y: number) =>
    occupied.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= minDistSq);

  // Stay cleanly inside standard A4 border (x: 160..980, y: 260..700 — avoiding bottom-right title block)
  for (let row = 0; row < 6 && slots.length < count; row++) {
    const y = 640 - row * 95;
    if (y < 220) break;
    for (let col = 0; col < 7 && slots.length < count; col++) {
      const x = 180 + col * 125;
      if (isFree(x, y)) {
        slots.push({ x, y });
        occupied.push({ x, y });
      }
    }
  }

  while (slots.length < count) {
    const idx = slots.length;
    slots.push({ x: 220 + idx * 120, y: 520 });
  }
  return slots;
}

/**
 * Match the exact alive JLCEDA session matching explicit sessionId or iframe host project name.
 */
export function matchHostLiveSession(
  sessions: LiveEdaSessionSummary[],
  opts: { sessionId?: string; hostProjectName?: string } = {},
): LiveEdaSessionSummary | null {
  const alive = sessions.filter((s) => s.status === "alive");
  if (alive.length === 0) return null;

  if (opts.sessionId) {
    const exact = alive.find((s) => s.sessionId === opts.sessionId);
    if (exact) return exact;
  }

  const hostName = opts.hostProjectName?.trim();
  if (hostName) {
    const normalized = hostName.replace(/^\/+/, "").toLowerCase();
    const byHost = alive.find(
      (s) =>
        (s.title && s.title.toLowerCase().includes(normalized)) ||
        (s.path && s.path.toLowerCase().includes(normalized)),
    );
    if (byHost) return byHost;
  }

  return null;
}

async function resolveSessionId(options: {
  sessionId?: string;
  hostProjectName?: string;
  client: LcedaCliClient;
}): Promise<string> {
  const status = await listLiveEdaSessions(options.client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const matched = matchHostLiveSession(status.sessions, {
    sessionId: options.sessionId,
    hostProjectName: options.hostProjectName,
  });
  const sid = matched?.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sid) {
    throw new Error("未检测到活跃的嘉立创EDA实时窗口");
  }
  return sid;
}

function saveBackupManifest(manifest: LiveBackupManifest, backupDir = DEFAULT_BACKUP_DIR): void {
  mkdirSync(backupDir, { recursive: true });
  writeFileSync(join(backupDir, `${manifest.backupId}.json`), JSON.stringify(manifest, null, 2), "utf8");
}

function loadBackupManifest(backupId: string, backupDir = DEFAULT_BACKUP_DIR): LiveBackupManifest | null {
  const safe = backupId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) return null;
  const file = join(backupDir, `${safe}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as LiveBackupManifest;
}

/**
 * Place 1..5 real LCSC/JLCPCB library components directly onto the user's currently open schematic canvas
 * (works on empty new projects and existing boards alike), zoom to it, and record an undo manifest.
 */
export async function placeLiveCatalogComponentOnCanvas(options: {
  sessionId?: string;
  hostProjectName?: string;
  lcscId: string;
  designator?: string;
  count?: number;
  x?: number;
  y?: number;
  backupDir?: string;
  client?: LcedaCliClient;
}): Promise<PlaceLivePartResult> {
  const client = options.client ?? new LcedaCliClient();
  const lcscId = options.lcscId.trim().toUpperCase();
  if (!/^C\d{3,}$/.test(lcscId)) {
    throw new Error(`无效的立创编号：${options.lcscId}（示例：C25744、C6186）`);
  }
  const count = Math.max(1, Math.min(5, Math.floor(options.count ?? 1)));
  const sessionId = await resolveSessionId({
    sessionId: options.sessionId,
    hostProjectName: options.hostProjectName,
    client,
  });

  const res = await client.invoke<{
    projectName: string;
    deviceName: string;
    footprint: string;
    placed: LivePlacementItem[];
    zoomed: boolean;
  }>({
    sessionId,
    timeoutMs: 45_000,
    args: {
      lcscId,
      designator: options.designator?.trim() || null,
      count,
      explicitX: typeof options.x === "number" ? options.x : null,
      explicitY: typeof options.y === "number" ? options.y : null,
    },
    code: `
      const { lcscId, designator, count, explicitX, explicitY } = __CLI__.args;
      await eda.dmt_Project.waitForReady(undefined, 15000).catch(() => false);
      const proj = await eda.dmt_Project.getCurrentProjectInfo();
      if (!proj?.uuid) throw new Error("当前嘉立创窗口尚未打开工程");
      const projectId = proj.uuid;
      const projectName = proj.friendlyName || proj.name || "CurrentProject";

      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      const sch = schs.find((s) => Array.isArray(s.page) && s.page.length > 0);
      if (!sch) throw new Error("当前工程未找到原理图页");

      const curDoc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
      let targetPage = sch.page[0];
      if (curDoc?.documentType === 1 && curDoc?.uuid) {
        const matched = sch.page.find((p) => p.uuid === curDoc.uuid);
        if (matched) targetPage = matched;
      }

      const tabId = await eda.dmt_EditorControl.openDocument(targetPage.uuid);
      if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);

      const dev = await eda.lib_Device.getByLcscIds(lcscId);
      if (!dev || !dev.libraryUuid || !dev.name) {
        throw new Error("未在立创元件库中找到器件：" + lcscId);
      }

      const existingRaw = (await eda.sch_PrimitiveComponent.getAll().catch(() => [])) || [];
      const occupied = existingRaw.map((c) => ({
        x: Number(typeof c.getState_X === "function" ? c.getState_X() : 0) || 0,
        y: Number(typeof c.getState_Y === "function" ? c.getState_Y() : 0) || 0,
      }));

      const minDistSq = 95 * 95;
      const isFree = (cx, cy) => occupied.every((p) => (p.x - cx) ** 2 + (p.y - cy) ** 2 >= minDistSq);
      const coords = [];
      if (explicitX !== null && explicitY !== null) {
        for (let i = 0; i < count; i++) coords.push({ x: explicitX + i * 125, y: explicitY });
      } else {
        for (let row = 0; row < 6 && coords.length < count; row++) {
          const cy = 640 - row * 95;
          if (cy < 220) break;
          for (let col = 0; col < 7 && coords.length < count; col++) {
            const cx = 180 + col * 125;
            if (isFree(cx, cy)) {
              coords.push({ x: cx, y: cy });
              occupied.push({ x: cx, y: cy });
            }
          }
        }
        while (coords.length < count) {
          coords.push({ x: 220 + coords.length * 125, y: 520 });
        }
      }

      const identity = { projectId, schematicName: sch.name, pageName: targetPage.name };
      const footprint =
        dev.footprint?.displaytitle ||
        dev.otherProperty?.["Supplier Footprint"] ||
        dev.otherProperty?.Footprint ||
        "";

      const placed = [];
      for (let i = 0; i < coords.length; i++) {
        const pt = coords[i];
        const addOpts = {
          ...identity,
          libraryUuid: dev.libraryUuid,
          name: dev.name,
          x: pt.x,
          y: pt.y,
          rotation: 0,
          mirror: false,
        };
        if (designator && count === 1) addOpts.designator = designator;
        const addRes = await eda.sch_SourcePrimitiveComponent.add(addOpts);
        if (!addRes || !addRes.ok) {
          throw new Error("放置器件失败：" + JSON.stringify(addRes?.error ?? "unknown"));
        }
        placed.push({
          designator: String(addRes.value?.designator || designator || lcscId),
          primitiveId: String(addRes.value?.primitiveId || ""),
          lcscId,
          name: dev.name,
          footprint,
          x: pt.x,
          y: pt.y,
          schematicName: sch.name,
          pageName: targetPage.name,
        });
      }

      const persistRes = await eda.sch_SourceDocument
        .waitForPersistReady({ projectId, timeoutMs: 30000 })
        .catch(() => ({ ok: true }));
      if (persistRes && persistRes.ok === false && !persistRes.notApplicable) {
        throw new Error("放置后落盘超时：" + JSON.stringify(persistRes.error));
      }
      await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 30000 }).catch(() => false);

      // Highlight newly placed components in emerald green and frame viewport so user sees them immediately
      if (tabId) {
        const shapes = placed.map((p) => ({ type: "circle", x: p.x, y: p.y, r: 58 }));
        await eda.dmt_EditorControl.removeIndicatorMarkers(tabId).catch(() => false);
        await eda.dmt_EditorControl
          .generateIndicatorMarkers(shapes, { r: 22, g: 163, b: 74, alpha: 1 }, 2.5, false, tabId)
          .catch(() => false);
        await eda.dmt_EditorControl.zoomToAllPrimitives(tabId).catch(() => false);
      }

      return {
        projectName,
        deviceName: dev.name,
        footprint,
        placed,
        zoomed: Boolean(tabId),
      };
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(`向当前画布放置器件失败：${res.error?.message ?? JSON.stringify(res.error)}`);
  }

  const backupId = `live-place-${Date.now()}-${randomUUID().slice(0, 6)}`;
  saveBackupManifest(
    {
      backupId,
      kind: "place",
      sessionId,
      projectName: res.value.projectName,
      createdAt: new Date().toISOString(),
      placedItems: res.value.placed,
    },
    options.backupDir,
  );

  return {
    sessionId,
    backupId,
    lcscId,
    ...res.value,
  };
}

/**
 * Apply approved L1 Basic-Part costdown directly onto the user's currently open JLCEDA Pro window,
 * automatically saving a reversible backup manifest (and .eprj3 disk backup if local) before any write.
 */
export async function applyLiveL1CostdownOnCanvas(options: {
  sessionId?: string;
  hostProjectName?: string;
  target?: EcoVariantTarget;
  designators?: string[];
  railVoltageV?: number;
  syncPcb?: boolean;
  backupDir?: string;
  client?: LcedaCliClient;
} = {}): Promise<ApplyLiveL1Result> {
  const client = options.client ?? new LcedaCliClient();
  const target = options.target ?? "smt-costdown";
  const sessionId = await resolveSessionId({
    sessionId: options.sessionId,
    hostProjectName: options.hostProjectName,
    client,
  });

  const snapshot = await inspectLiveGuiSession({
    sessionId,
    target,
    nominalRailVoltageV: options.railVoltageV ?? 5,
    capturePreview: false,
    client,
  });

  const filterSet =
    options.designators && options.designators.length > 0
      ? new Set(options.designators.map((d) => d.trim().toUpperCase()))
      : null;

  const replacePlan = snapshot.diagnostic.items
    .filter((i) => i.action === "L1_BASIC_CONVERGE" && Boolean(i.recommendedLcscId))
    .filter((i) => !filterSet || filterSet.has(i.designator.trim().toUpperCase()))
    .map((i) => ({
      designator: i.designator,
      fromLcscId: i.lcscId ?? "",
      fromName: i.name,
      toLcscId: i.recommendedLcscId!,
      toName: i.recommendedName ?? i.recommendedLcscId!,
    }));

  if (replacePlan.length === 0) {
    return {
      sessionId,
      backupId: null,
      projectName: snapshot.friendlyName,
      appliedChanges: [],
      skippedChanges: [],
      beforeBasicRatePct: snapshot.diagnostic.summary.currentBasicRatePct,
      afterBasicRatePct: snapshot.diagnostic.summary.currentBasicRatePct,
      savedFeederFeeCny: 0,
      pcbSynced: false,
      highlightedCount: 0,
    };
  }

  const backupId = `live-l1-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const backupRoot = options.backupDir ?? DEFAULT_BACKUP_DIR;
  let backupProjectDir: string | undefined;
  if (snapshot.localProjectDir && existsSync(snapshot.localProjectDir)) {
    backupProjectDir = join(backupRoot, `${backupId}-project`);
    mkdirSync(backupRoot, { recursive: true });
    cpSync(snapshot.localProjectDir, backupProjectDir, { recursive: true });
  }

  const syncPcb = options.syncPcb !== false;
  const invokeRes = await client.invoke<{
    appliedChanges: LiveL1AppliedEntry[];
    skippedChanges: Array<{ designator: string; reason: string }>;
    pcbSynced: boolean;
    highlightedCount: number;
  }>({
    sessionId,
    timeoutMs: 120_000,
    args: {
      replacePlan,
      syncPcb,
    },
    code: `
      const { replacePlan, syncPcb } = __CLI__.args;
      await eda.dmt_Project.waitForReady(undefined, 15000).catch(() => false);
      const proj = await eda.dmt_Project.getCurrentProjectInfo();
      if (!proj?.uuid) throw new Error("未检测到当前打开的嘉立创工程");
      const projectId = proj.uuid;

      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const sch = schs.find((s) => Array.isArray(s.page) && s.page.length > 0);
      if (!sch) throw new Error("当前工程没有可用的原理图页");

      // Cache target Basic Part devices from LIB_Device
      const devCache = {};
      for (const item of replacePlan) {
        if (!devCache[item.toLcscId]) {
          const d = await eda.lib_Device.getByLcscIds(item.toLcscId).catch(() => null);
          if (d && d.libraryUuid && d.name) devCache[item.toLcscId] = d;
        }
      }

      const appliedChanges = [];
      const skippedChanges = [];
      const touchedPages = new Map();

      for (const item of replacePlan) {
        const targetDev = devCache[item.toLcscId];
        if (!targetDev) {
          skippedChanges.push({ designator: item.designator, reason: "立创库未解析到目标基础库 " + item.toLcscId });
          continue;
        }

        // Locate component across pages
        let foundPage = null;
        let orig = null;
        for (const p of sch.page) {
          const got = await eda.sch_SourcePrimitiveComponent
            .get({ projectId, schematicName: sch.name, pageName: p.name, designator: item.designator })
            .catch(() => null);
          if (got && got.ok && got.value) {
            foundPage = p;
            orig = got.value;
            break;
          }
        }
        if (!foundPage || !orig) {
          skippedChanges.push({ designator: item.designator, reason: "原理图源数据中未找到位号 " + item.designator });
          continue;
        }

        const identity = { projectId, schematicName: sch.name, pageName: foundPage.name };
        let method = "source-replace";
        const repRes = await eda.sch_SourcePrimitiveComponent.replace({
          ...identity,
          primitiveId: orig.primitiveId,
          libraryUuid: targetDev.libraryUuid,
          name: targetDev.name,
        });

        if (!repRes || !repRes.ok) {
          const rmRes = await eda.sch_SourcePrimitiveComponent.remove({
            ...identity,
            primitiveId: orig.primitiveId,
            withWires: false,
          });
          if (!rmRes || !rmRes.ok) {
            skippedChanges.push({ designator: item.designator, reason: "替换失败：" + JSON.stringify(repRes?.error ?? rmRes?.error) });
            continue;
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
          if (!addRes || !addRes.ok) {
            skippedChanges.push({ designator: item.designator, reason: "重建器件失败：" + JSON.stringify(addRes?.error) });
            continue;
          }
          method = "source-replace-fallback";
        }

        // Native traceability property stamp
        try {
          const post = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: item.designator });
          if (post && post.ok && post.value) {
            const reserved = new Set([
              "Symbol", "SymbolName", "Device", "DeviceName", "Devices",
              "Footprint", "FootprintName", "Footprints", "Unique ID",
            ]);
            const nextProps = {};
            for (const [k, v] of Object.entries(post.value.properties || {})) {
              if (!reserved.has(k)) nextProps[k] = v;
            }
            nextProps["ECO_Replaced_From"] = (item.fromName || "") + " (" + (item.fromLcscId || "N/A") + ")";
            nextProps["ECO_Diff_Summary"] = "Live Extended->Basic (" + item.toLcscId + ")";
            await eda.sch_SourcePrimitiveComponent.update({
              ...identity,
              primitiveId: post.value.primitiveId,
              properties: nextProps,
            });
          }
        } catch {}

        appliedChanges.push({
          designator: item.designator,
          fromLcscId: item.fromLcscId,
          fromName: item.fromName,
          toLcscId: item.toLcscId,
          toName: targetDev.name,
          method,
          schematicName: sch.name,
          pageName: foundPage.name,
          x: Number(orig.x) || 0,
          y: Number(orig.y) || 0,
          rotation: Number(orig.rotation) || 0,
          mirror: Boolean(orig.mirror),
        });
        if (!touchedPages.has(foundPage.uuid)) touchedPages.set(foundPage.uuid, []);
        touchedPages.get(foundPage.uuid).push({ x: Number(orig.x) || 0, y: Number(orig.y) || 0 });
      }

      const persisted = await eda.sch_SourceDocument
        .waitForPersistReady({ projectId, timeoutMs: 45000 })
        .catch(() => ({ ok: true }));
      if (persisted && persisted.ok === false && !persisted.notApplicable) {
        throw new Error("落盘屏障失败：" + JSON.stringify(persisted.error));
      }

      // Open first modified schematic page so read-model refreshes and user watches live highlights
      const firstPageUuid = [...touchedPages.keys()][0] || sch.page[0].uuid;
      const schTabId = await eda.dmt_EditorControl.openDocument(firstPageUuid).catch(() => null);
      if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 15000).catch(() => false);
      await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 45000 }).catch(() => false);

      let pcbSynced = false;
      const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
      if (syncPcb && pcbUuid && appliedChanges.length > 0) {
        const pcbTabId = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
        if (pcbTabId) {
          await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 15000).catch(() => false);
          const beforePcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
          const beforeMap = new Map(
            beforePcb.map((c) => [
              c.getState_Designator(),
              { x: c.getState_X(), y: c.getState_Y(), rotation: c.getState_Rotation() },
            ]),
          );
          const tx = await eda.pcb_Document.beginCommandGroup("pcb-eco-live-l1").catch(() => null);
          try {
            const imported = await eda.pcb_Document.importChanges(sch.uuid, true).catch(() => false);
            if (imported) {
              const afterPcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
              for (const c of afterPcb) {
                const orig = beforeMap.get(c.getState_Designator());
                if (!orig) continue;
                const drift = Math.max(Math.abs(c.getState_X() - orig.x), Math.abs(c.getState_Y() - orig.y));
                if (drift > 0.1) {
                  await eda.pcb_PrimitiveComponent
                    .modify(c.getState_PrimitiveId(), { x: orig.x, y: orig.y, rotation: orig.rotation })
                    .catch(() => false);
                }
              }
              pcbSynced = true;
            }
          } finally {
            if (tx) await eda.pcb_Document.commitCommandGroup(tx).catch(() => false);
            await eda.pcb_Document.save().catch(() => false);
          }
        }
      }

      // Return to schematic and highlight all live-replaced components in emerald green
      let highlightedCount = 0;
      if (schTabId) {
        await eda.dmt_EditorControl.activateDocument(schTabId).catch(() => false);
        const pts = touchedPages.get(firstPageUuid) || [];
        if (pts.length > 0) {
          await eda.dmt_EditorControl.removeIndicatorMarkers(schTabId).catch(() => false);
          const shapes = pts.map((p) => ({ type: "circle", x: p.x, y: p.y, r: 58 }));
          const ok = await eda.dmt_EditorControl
            .generateIndicatorMarkers(shapes, { r: 22, g: 163, b: 74, alpha: 1 }, 2.5, false, schTabId)
            .catch(() => false);
          if (ok) highlightedCount = pts.length;
        }
        await eda.dmt_EditorControl.zoomToAllPrimitives(schTabId).catch(() => false);
      }

      return { appliedChanges, skippedChanges, pcbSynced, highlightedCount };
    `,
  });

  if (!invokeRes.ok || !invokeRes.value) {
    throw new Error(`直改当前画布失败：${invokeRes.error?.message ?? JSON.stringify(invokeRes.error)}`);
  }

  const afterSnapshot = await inspectLiveGuiSession({
    sessionId,
    target,
    nominalRailVoltageV: options.railVoltageV ?? 5,
    capturePreview: false,
    client,
  }).catch(() => null);

  const uniqueReplacedSkus = new Set(
    invokeRes.value.appliedChanges.map((c) => c.fromLcscId).filter(Boolean),
  ).size;
  const savedFeederFeeCny = uniqueReplacedSkus * 20;

  saveBackupManifest(
    {
      backupId,
      kind: "l1-costdown",
      sessionId,
      projectName: snapshot.friendlyName,
      backupProjectDir,
      createdAt: new Date().toISOString(),
      l1Changes: invokeRes.value.appliedChanges,
      pcbSynced: invokeRes.value.pcbSynced,
    },
    backupRoot,
  );

  return {
    sessionId,
    backupId,
    backupProjectDir,
    projectName: snapshot.friendlyName,
    appliedChanges: invokeRes.value.appliedChanges,
    skippedChanges: invokeRes.value.skippedChanges,
    beforeBasicRatePct: snapshot.diagnostic.summary.currentBasicRatePct,
    afterBasicRatePct:
      afterSnapshot?.diagnostic.summary.currentBasicRatePct ??
      snapshot.diagnostic.summary.projectedBasicRatePct,
    savedFeederFeeCny,
    pcbSynced: invokeRes.value.pcbSynced,
    highlightedCount: invokeRes.value.highlightedCount,
  };
}

/**
 * One-click undo for a live canvas placement or L1 costdown mutation.
 */
export async function undoLiveCanvasAction(options: {
  backupId: string;
  sessionId?: string;
  hostProjectName?: string;
  backupDir?: string;
  client?: LcedaCliClient;
}): Promise<UndoLiveActionResult> {
  const client = options.client ?? new LcedaCliClient();
  const backupRoot = options.backupDir ?? DEFAULT_BACKUP_DIR;
  const manifest = loadBackupManifest(options.backupId, backupRoot);
  if (!manifest) {
    throw new Error(`未找到可撤回的备份记录：${options.backupId}`);
  }

  const sessionId = await resolveSessionId({
    sessionId: options.sessionId ?? manifest.sessionId,
    hostProjectName: options.hostProjectName,
    client,
  });

  if (manifest.kind === "place") {
    const items = manifest.placedItems ?? [];
    const res = await client.invoke<{ restoredCount: number; failedCount: number }>({
      sessionId,
      timeoutMs: 45_000,
      args: { items },
      code: `
        const { items } = __CLI__.args;
        const proj = await eda.dmt_Project.getCurrentProjectInfo();
        if (!proj?.uuid) throw new Error("当前窗口无工程");
        const projectId = proj.uuid;
        let restoredCount = 0;
        let failedCount = 0;
        for (const it of items) {
          const identity = { projectId, schematicName: it.schematicName, pageName: it.pageName };
          let pid = it.primitiveId;
          if (!pid && it.designator) {
            const g = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: it.designator }).catch(() => null);
            pid = g?.value?.primitiveId || "";
          }
          if (!pid) {
            failedCount++;
            continue;
          }
          const rm = await eda.sch_SourcePrimitiveComponent
            .remove({ ...identity, primitiveId: pid, withWires: false })
            .catch(() => null);
          if (rm && rm.ok) restoredCount++;
          else failedCount++;
        }
        await eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: 30000 }).catch(() => false);
        await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 30000 }).catch(() => false);
        await eda.dmt_EditorControl.removeIndicatorMarkers(undefined).catch(() => false);
        return { restoredCount, failedCount };
      `,
    });
    if (!res.ok || !res.value) {
      throw new Error(`撤回放件失败：${res.error?.message ?? JSON.stringify(res.error)}`);
    }
    manifest.undone = true;
    saveBackupManifest(manifest, backupRoot);
    return {
      sessionId,
      backupId: manifest.backupId,
      kind: "place",
      restoredCount: res.value.restoredCount,
      failedCount: res.value.failedCount,
      pcbSynced: false,
      clearedMarkers: true,
    };
  }

  // kind === "l2-replace"
  if (manifest.kind === "l2-replace") {
    const st = manifest.l2State;
    if (!st) {
      throw new Error(`L2 备份记录缺少还原状态：${manifest.backupId}`);
    }
    const res = await client.invoke<{ restoredCount: number; failedCount: number; pcbSynced: boolean }>({
      sessionId,
      timeoutMs: 120_000,
      args: { st, syncPcb: Boolean(manifest.pcbSynced) },
      code: `
        const { st, syncPcb } = __CLI__.args;
        const proj = await eda.dmt_Project.getCurrentProjectInfo();
        if (!proj?.uuid) throw new Error("当前窗口无工程");
        const projectId = proj.uuid;
        const schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
        const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
        const sch = schs.find((s) => s.name === st.schematicName) || schs[0];
        const identity = { projectId, schematicName: st.schematicName, pageName: st.pageName };

        const oldIcDev = st.oldIcLcscId ? await eda.lib_Device.getByLcscIds(st.oldIcLcscId).catch(() => null) : null;
        if (!oldIcDev?.libraryUuid || !oldIcDev?.name) {
          throw new Error("无法从立创库恢复原主控器件：" + st.oldIcLcscId);
        }

        let restoredCount = 0;
        let failedCount = 0;

        // 1. Remove replaced IC + its lead wires and restore original IC + original pin nets
        const curIc = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: st.designator }).catch(() => null);
        if (curIc && curIc.ok && curIc.value) {
          const rm = await eda.sch_SourcePrimitiveComponent
            .remove({ ...identity, primitiveId: curIc.value.primitiveId, withWires: true })
            .catch(() => null);
          if (rm && rm.ok) {
            const ad = await eda.sch_SourcePrimitiveComponent.add({
              ...identity,
              libraryUuid: oldIcDev.libraryUuid,
              name: oldIcDev.name,
              x: st.oldIcX,
              y: st.oldIcY,
              rotation: st.oldIcRotation ?? 0,
              mirror: Boolean(st.oldIcMirror),
              designator: st.designator,
            });
            if (ad && ad.ok && ad.value?.primitiveId) {
              const geomRes = await eda.sch_SourcePin.getGeometry({
                ...identity,
                primitiveId: ad.value.primitiveId,
              }).catch(() => null);
              const pins = geomRes?.value?.pins || geomRes?.value || [];
              for (const pin of pins) {
                const pNum = String(pin.pinNumber ?? "").trim();
                const pName = String(pin.pinName ?? "").trim();
                const net = st.oldPinNetByNumber?.[pNum] || st.oldPinNetByName?.[pName] || st.oldPinNetByName?.[pName.toUpperCase()];
                if (!net) continue;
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
                await eda.sch_SourcePrimitiveWire.add({ ...identity, line: [[pin.x, pin.y], [ex, ey]], net }).catch(() => null);
                await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...identity, net, x: ex, y: ey }).catch(() => null);
              }
              restoredCount++;
            } else {
              failedCount++;
            }
          } else {
            failedCount++;
          }
        }

        // 2. Restore feedback divider resistors
        const restoreRes = async (des, lcscId, rx, ry, rot, mir) => {
          if (!des || !lcscId) return;
          const dev = await eda.lib_Device.getByLcscIds(lcscId).catch(() => null);
          const got = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: des }).catch(() => null);
          if (!dev?.libraryUuid || !dev?.name || !got?.ok || !got.value) {
            failedCount++;
            return;
          }
          const rep = await eda.sch_SourcePrimitiveComponent
            .replace({ ...identity, primitiveId: got.value.primitiveId, libraryUuid: dev.libraryUuid, name: dev.name })
            .catch(() => null);
          let ok = Boolean(rep && rep.ok);
          if (!ok) {
            const rm = await eda.sch_SourcePrimitiveComponent.remove({ ...identity, primitiveId: got.value.primitiveId, withWires: false }).catch(() => null);
            if (rm && rm.ok) {
              const ad = await eda.sch_SourcePrimitiveComponent.add({
                ...identity,
                libraryUuid: dev.libraryUuid,
                name: dev.name,
                x: rx,
                y: ry,
                rotation: rot ?? 0,
                mirror: Boolean(mir),
                designator: des,
              }).catch(() => null);
              ok = Boolean(ad && ad.ok);
            }
          }
          if (ok) {
            try {
              const post = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: des });
              if (post?.ok && post.value) {
                const reserved = new Set([
                  "Symbol", "SymbolName", "Device", "DeviceName", "Devices",
                  "Footprint", "FootprintName", "Footprints", "Unique ID",
                  "ECO_Replaced_From", "ECO_Diff_Summary",
                ]);
                const nextProps = {};
                for (const [k, v] of Object.entries(post.value.properties || {})) {
                  if (!reserved.has(k)) nextProps[k] = v;
                }
                await eda.sch_SourcePrimitiveComponent.update({ ...identity, primitiveId: post.value.primitiveId, properties: nextProps });
              }
            } catch {}
            restoredCount++;
          } else {
            failedCount++;
          }
        };

        await restoreRes(st.fbTopDesignator, st.oldFbTopLcscId, st.fbTopX, st.fbTopY, st.fbTopRotation, st.fbTopMirror);
        await restoreRes(st.fbBottomDesignator, st.oldFbBottomLcscId, st.fbBottomX, st.fbBottomY, st.fbBottomRotation, st.fbBottomMirror);

        await eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: 45000 }).catch(() => false);
        const pageObj = sch?.page?.find((p) => p.name === st.pageName) || sch?.page?.[0];
        const schTabId = pageObj?.uuid ? await eda.dmt_EditorControl.openDocument(pageObj.uuid).catch(() => null) : null;
        if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 15000).catch(() => false);
        await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 45000 }).catch(() => false);

        let pcbSynced = false;
        const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
        if (syncPcb && pcbUuid && sch?.uuid && restoredCount > 0) {
          const pcbTabId = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
          if (pcbTabId) {
            await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 15000).catch(() => false);
            const beforePcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
            const beforeMap = new Map(
              beforePcb.map((c) => [
                c.getState_Designator(),
                { x: c.getState_X(), y: c.getState_Y(), rotation: c.getState_Rotation() },
              ]),
            );
            const tx = await eda.pcb_Document.beginCommandGroup("pcb-eco-live-l2-undo").catch(() => null);
            try {
              const imported = await eda.pcb_Document.importChanges(sch.uuid, true).catch(() => false);
              if (imported) {
                const afterPcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
                for (const c of afterPcb) {
                  const orig = beforeMap.get(c.getState_Designator());
                  if (!orig) continue;
                  const drift = Math.max(Math.abs(c.getState_X() - orig.x), Math.abs(c.getState_Y() - orig.y));
                  if (drift > 0.1) {
                    await eda.pcb_PrimitiveComponent
                      .modify(c.getState_PrimitiveId(), { x: orig.x, y: orig.y, rotation: orig.rotation })
                      .catch(() => false);
                  }
                }
                pcbSynced = true;
              }
            } finally {
              if (tx) await eda.pcb_Document.commitCommandGroup(tx).catch(() => false);
              await eda.pcb_Document.save().catch(() => false);
            }
          }
        }

        if (schTabId) {
          await eda.dmt_EditorControl.activateDocument(schTabId).catch(() => false);
          await eda.dmt_EditorControl.removeIndicatorMarkers(schTabId).catch(() => false);
          await eda.dmt_EditorControl.zoomToAllPrimitives(schTabId).catch(() => false);
        }
        return { restoredCount, failedCount, pcbSynced };
      `,
    });

    if (!res.ok || !res.value) {
      throw new Error(`撤回 L2 换芯失败：${res.error?.message ?? JSON.stringify(res.error)}`);
    }
    manifest.undone = true;
    saveBackupManifest(manifest, backupRoot);
    return {
      sessionId,
      backupId: manifest.backupId,
      kind: "l2-replace",
      restoredCount: res.value.restoredCount,
      failedCount: res.value.failedCount,
      pcbSynced: res.value.pcbSynced,
      clearedMarkers: true,
    };
  }

  // kind === "l1-costdown"
  const changes = manifest.l1Changes ?? [];
  const res = await client.invoke<{ restoredCount: number; failedCount: number; pcbSynced: boolean }>({
    sessionId,
    timeoutMs: 120_000,
    args: { changes, syncPcb: Boolean(manifest.pcbSynced) },
    code: `
      const { changes, syncPcb } = __CLI__.args;
      const proj = await eda.dmt_Project.getCurrentProjectInfo();
      if (!proj?.uuid) throw new Error("当前窗口无工程");
      const projectId = proj.uuid;
      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const sch = schs.find((s) => Array.isArray(s.page) && s.page.length > 0);

      const devCache = {};
      for (const ch of changes) {
        if (ch.fromLcscId && !devCache[ch.fromLcscId]) {
          const d = await eda.lib_Device.getByLcscIds(ch.fromLcscId).catch(() => null);
          if (d && d.libraryUuid && d.name) devCache[ch.fromLcscId] = d;
        }
      }

      let restoredCount = 0;
      let failedCount = 0;
      for (const ch of changes) {
        const origDev = devCache[ch.fromLcscId];
        if (!origDev) {
          failedCount++;
          continue;
        }
        const identity = { projectId, schematicName: ch.schematicName, pageName: ch.pageName };
        const cur = await eda.sch_SourcePrimitiveComponent
          .get({ ...identity, designator: ch.designator })
          .catch(() => null);
        if (!cur || !cur.ok || !cur.value) {
          failedCount++;
          continue;
        }
        let ok = false;
        const rep = await eda.sch_SourcePrimitiveComponent
          .replace({
            ...identity,
            primitiveId: cur.value.primitiveId,
            libraryUuid: origDev.libraryUuid,
            name: origDev.name,
          })
          .catch(() => null);
        if (rep && rep.ok) {
          ok = true;
        } else {
          const rm = await eda.sch_SourcePrimitiveComponent
            .remove({ ...identity, primitiveId: cur.value.primitiveId, withWires: false })
            .catch(() => null);
          if (rm && rm.ok) {
            const ad = await eda.sch_SourcePrimitiveComponent
              .add({
                ...identity,
                libraryUuid: origDev.libraryUuid,
                name: origDev.name,
                x: ch.x,
                y: ch.y,
                rotation: ch.rotation ?? 0,
                mirror: ch.mirror ?? false,
                designator: ch.designator,
              })
              .catch(() => null);
            if (ad && ad.ok) ok = true;
          }
        }

        if (ok) {
          try {
            const post = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: ch.designator });
            if (post && post.ok && post.value) {
              const reserved = new Set([
                "Symbol", "SymbolName", "Device", "DeviceName", "Devices",
                "Footprint", "FootprintName", "Footprints", "Unique ID",
                "ECO_Replaced_From", "ECO_Diff_Summary",
              ]);
              const nextProps = {};
              for (const [k, v] of Object.entries(post.value.properties || {})) {
                if (!reserved.has(k)) nextProps[k] = v;
              }
              await eda.sch_SourcePrimitiveComponent.update({
                ...identity,
                primitiveId: post.value.primitiveId,
                properties: nextProps,
              });
            }
          } catch {}
          restoredCount++;
        } else {
          failedCount++;
        }
      }

      await eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: 45000 }).catch(() => false);
      const firstPageUuid = sch?.page?.[0]?.uuid;
      const schTabId = firstPageUuid ? await eda.dmt_EditorControl.openDocument(firstPageUuid).catch(() => null) : null;
      if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 15000).catch(() => false);
      await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 45000 }).catch(() => false);

      let pcbSynced = false;
      const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
      if (syncPcb && pcbUuid && sch?.uuid && restoredCount > 0) {
        const pcbTabId = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
        if (pcbTabId) {
          await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 15000).catch(() => false);
          const beforePcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
          const beforeMap = new Map(
            beforePcb.map((c) => [
              c.getState_Designator(),
              { x: c.getState_X(), y: c.getState_Y(), rotation: c.getState_Rotation() },
            ]),
          );
          const tx = await eda.pcb_Document.beginCommandGroup("pcb-eco-live-undo").catch(() => null);
          try {
            const imported = await eda.pcb_Document.importChanges(sch.uuid, true).catch(() => false);
            if (imported) {
              const afterPcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
              for (const c of afterPcb) {
                const orig = beforeMap.get(c.getState_Designator());
                if (!orig) continue;
                const drift = Math.max(Math.abs(c.getState_X() - orig.x), Math.abs(c.getState_Y() - orig.y));
                if (drift > 0.1) {
                  await eda.pcb_PrimitiveComponent
                    .modify(c.getState_PrimitiveId(), { x: orig.x, y: orig.y, rotation: orig.rotation })
                    .catch(() => false);
                }
              }
              pcbSynced = true;
            }
          } finally {
            if (tx) await eda.pcb_Document.commitCommandGroup(tx).catch(() => false);
            await eda.pcb_Document.save().catch(() => false);
          }
        }
      }

      if (schTabId) {
        await eda.dmt_EditorControl.activateDocument(schTabId).catch(() => false);
        await eda.dmt_EditorControl.removeIndicatorMarkers(schTabId).catch(() => false);
        await eda.dmt_EditorControl.zoomToAllPrimitives(schTabId).catch(() => false);
      }
      return { restoredCount, failedCount, pcbSynced };
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(`撤回画布修改失败：${res.error?.message ?? JSON.stringify(res.error)}`);
  }

  manifest.undone = true;
  saveBackupManifest(manifest, backupRoot);

  return {
    sessionId,
    backupId: manifest.backupId,
    kind: "l1-costdown",
    restoredCount: res.value.restoredCount,
    failedCount: res.value.failedCount,
    pcbSynced: res.value.pcbSynced,
    clearedMarkers: true,
  };
}

/**
 * Copy a built-in benchmark board into ~/Documents/LCEDA-Pro/projects/pcb-eco-demo/
 * and open it in a visible JLCEDA Pro GUI window with Schematic + PCB tabs ready.
 */
export async function openDemoBoardInLiveEda(options: {
  boardId: "case01" | "case02";
  client?: LcedaCliClient;
}): Promise<OpenDemoBoardResult> {
  const client = options.client ?? new LcedaCliClient();
  const srcDir =
    options.boardId === "case02"
      ? join(REPO_ROOT, "benchmarks/cases/case-02-power-non-p2p-eco/project")
      : join(REPO_ROOT, "benchmarks/cases/case-01-smt-basic-costdown/project");

  if (!existsSync(srcDir)) {
    throw new Error(`示范工程不存在：${srcDir}`);
  }

  const demoRoot = join(homedir(), "Documents", "LCEDA-Pro", "projects", "pcb-eco-demo");
  const targetDir = join(demoRoot, `${options.boardId}-${Date.now()}`);
  mkdirSync(demoRoot, { recursive: true });
  cpSync(srcDir, targetDir, { recursive: true });

  const manifestName = readdirSync(targetDir).find((f) => f.endsWith(".eprj3"));
  if (!manifestName) {
    throw new Error(`示范目录中未找到 .eprj3 清单文件：${targetDir}`);
  }
  const manifestPath = join(targetDir, manifestName);

  const opened = await client.open({ path: manifestPath, headless: false });
  if (!opened.ok || !opened.value?.sessionId) {
    throw new Error(`无法在嘉立创EDA中打开示范板：${JSON.stringify(opened.error)}`);
  }
  const sessionId = opened.value.sessionId;

  const readyRes = await client.invoke<{
    friendlyName: string;
    schUuid?: string;
    pcbUuid?: string;
  }>({
    sessionId,
    timeoutMs: 30_000,
    code: `
      let info = null;
      for (let i = 0; i < 20; i++) {
        await eda.dmt_Project.waitForReady(undefined, 5000).catch(() => false);
        info = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
        if (info?.uuid) break;
        await new Promise((r) => setTimeout(r, 300));
      }
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
      const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
      const schUuid = schs[0]?.page?.[0]?.uuid;
      if (pcbUuid) {
        const tPcb = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
        if (tPcb) await eda.dmt_EditorControl.waitForDocumentReady(tPcb, 15000).catch(() => false);
      }
      if (schUuid) {
        const tSch = await eda.dmt_EditorControl.openDocument(schUuid).catch(() => null);
        if (tSch) {
          await eda.dmt_EditorControl.waitForDocumentReady(tSch, 15000).catch(() => false);
          await eda.dmt_EditorControl.zoomToAllPrimitives(tSch).catch(() => false);
        }
      }
      return {
        friendlyName: info?.friendlyName || info?.name || "DemoBoard",
        schUuid,
        pcbUuid,
      };
    `,
  });

  return {
    sessionId,
    boardId: options.boardId,
    friendlyName: readyRes.value?.friendlyName ?? manifestName.replace(/\.eprj3$/, ""),
    projectPath: manifestPath,
    schUuid: readyRes.value?.schUuid,
    pcbUuid: readyRes.value?.pcbUuid,
  };
}

/**
 * Execute Zero-Spec L2 Cross-Model Buck IC Replacement (non-P2P pin rewire + Basic-Part divider math + PCB sync)
 * directly on the user's currently open JLCEDA Pro window, guarded by deterministic 1.2x Vin / temp safety gates
 * and backed by a full one-click undo manifest.
 */
export async function applyLiveL2ReplaceOnCanvas(options: {
  sessionId?: string;
  hostProjectName?: string;
  candidateLcscId: string;
  targetDesignator?: string;
  overrideVinV?: number;
  overrideVoutV?: number;
  requiredTempMaxC?: number;
  syncPcb?: boolean;
  backupDir?: string;
  client?: LcedaCliClient;
}): Promise<ApplyLiveL2Result> {
  const client = options.client ?? new LcedaCliClient();
  const candidateLcscId = options.candidateLcscId.trim().toUpperCase();
  if (!/^C\d{3,}$/.test(candidateLcscId)) {
    throw new Error(`无效的候选立创编号：${options.candidateLcscId}（示例：C78989、C509397）`);
  }

  const sessionId = await resolveSessionId({
    sessionId: options.sessionId,
    hostProjectName: options.hostProjectName,
    client,
  });

  // 1. Zero-Spec Netlist discovery directly from the live open window
  const resolved = await resolveUniversalL2Input({
    liveSessionId: sessionId,
    useLiveEda: true,
    candidateLcscId,
    targetDesignator: options.targetDesignator,
    overrideVinV: options.overrideVinV,
    overrideVoutV: options.overrideVoutV,
    requiredTempMaxC: options.requiredTempMaxC,
    client,
  });

  // 2. Deterministic safety margin & Basic-Part divider gate (fail-closed BEFORE any canvas write)
  const plan = await planL2CrossModelEco(resolved.input);

  const liveSnap = await inspectLiveGuiSession({
    sessionId,
    capturePreview: false,
    liveDeviceLookup: false,
    client,
  }).catch(() => null);
  const projectName = liveSnap?.friendlyName ?? "CurrentBoard";

  if (!plan.approved || !plan.dividerSolution) {
    return {
      sessionId,
      approved: false,
      committed: false,
      backupId: null,
      projectName,
      designator: resolved.input.designator,
      oldIcName: resolved.input.oldChip.partName,
      oldIcLcscId: resolved.input.oldChip.lcscId,
      newIcName: resolved.input.candidateChip.partName,
      newIcLcscId: candidateLcscId,
      wiredPinCount: 0,
      divider: plan.dividerSolution,
      fbTopDesignator: resolved.input.fbTopDesignator,
      fbBottomDesignator: resolved.input.fbBottomDesignator,
      safetyViolations: plan.safetyViolations,
      pcbSynced: false,
      highlightedCount: 0,
    };
  }

  const backupId = `live-l2-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const backupRoot = options.backupDir ?? DEFAULT_BACKUP_DIR;
  let backupProjectDir: string | undefined;
  if (liveSnap?.localProjectDir && existsSync(liveSnap.localProjectDir)) {
    backupProjectDir = join(backupRoot, `${backupId}-project`);
    mkdirSync(backupRoot, { recursive: true });
    cpSync(liveSnap.localProjectDir, backupProjectDir, { recursive: true });
  }

  // Capture old pin maps for exact undo reconstruction
  const oldPinNetByNumber: Record<string, string> = {};
  const oldPinNetByName: Record<string, string> = {};
  for (const p of resolved.input.oldChip.pins) {
    const net =
      resolved.input.existingPinNets[p.pinNumber] ??
      resolved.input.existingPinNets[p.pinName] ??
      resolved.input.existingPinNets[p.pinName.toUpperCase()];
    if (net) {
      oldPinNetByNumber[String(p.pinNumber)] = net;
      oldPinNetByName[String(p.pinName)] = net;
      oldPinNetByName[String(p.pinName).toUpperCase()] = net;
    }
  }
  for (const [k, v] of Object.entries(resolved.input.existingPinNets)) {
    if (!oldPinNetByName[k]) oldPinNetByName[k] = v;
    if (/^\d+$/.test(k) && !oldPinNetByNumber[k]) oldPinNetByNumber[k] = v;
  }

  const syncPcb = options.syncPcb !== false;
  const invokeRes = await client.invoke<{
    wiredPinCount: number;
    pcbSynced: boolean;
    highlightedCount: number;
    l2State: LiveL2BackupState;
  }>({
    sessionId,
    timeoutMs: 120_000,
    args: {
      designator: resolved.input.designator,
      oldIcName: resolved.input.oldChip.partName,
      oldIcLcscId: resolved.input.oldChip.lcscId,
      newIcName: resolved.input.candidateChip.partName,
      candidateLcscId,
      newPinNetMap: plan.newPinNetMap,
      ncPinNumbers: plan.ncPinNumbers,
      fbTopDesignator: plan.fbTopDesignator,
      fbBottomDesignator: plan.fbBottomDesignator,
      fbTopLcscId: plan.dividerSolution.rTopLcscId,
      fbBottomLcscId: plan.dividerSolution.rBottomLcscId,
      dividerVrefV: plan.dividerSolution.vrefV,
      dividerActualVoutV: plan.dividerSolution.actualVoutV,
      oldPinNetByNumber,
      oldPinNetByName,
      syncPcb,
    },
    code: `
      const {
        designator, oldIcName, oldIcLcscId, newIcName, candidateLcscId,
        newPinNetMap, ncPinNumbers, fbTopDesignator, fbBottomDesignator,
        fbTopLcscId, fbBottomLcscId, dividerVrefV, dividerActualVoutV,
        oldPinNetByNumber, oldPinNetByName, syncPcb
      } = __CLI__.args;

      await eda.dmt_Project.waitForReady(undefined, 15000).catch(() => false);
      const proj = await eda.dmt_Project.getCurrentProjectInfo();
      if (!proj?.uuid) throw new Error("当前窗口未打开工程");
      const projectId = proj.uuid;

      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const sch = schs.find((s) => Array.isArray(s.page) && s.page.length > 0);
      if (!sch) throw new Error("当前工程没有可用的原理图页");

      // Find exact page containing target IC
      let targetPage = null;
      let oldIc = null;
      for (const p of sch.page) {
        const g = await eda.sch_SourcePrimitiveComponent
          .get({ projectId, schematicName: sch.name, pageName: p.name, designator })
          .catch(() => null);
        if (g && g.ok && g.value) {
          targetPage = p;
          oldIc = g.value;
          break;
        }
      }
      if (!targetPage || !oldIc) {
        throw new Error("未在原理图源数据中找到主控位号：" + designator);
      }
      const identity = { projectId, schematicName: sch.name, pageName: targetPage.name };

      const newIcDev = await eda.lib_Device.getByLcscIds(candidateLcscId);
      const topResDev = fbTopLcscId ? await eda.lib_Device.getByLcscIds(fbTopLcscId) : null;
      const botResDev = fbBottomLcscId ? await eda.lib_Device.getByLcscIds(fbBottomLcscId) : null;
      if (!newIcDev?.libraryUuid || !newIcDev?.name) {
        throw new Error("未在立创库找到候选芯片：" + candidateLcscId);
      }

      // Snapshot original feedback resistors (for exact one-click undo)
      const snapRes = async (des) => {
        if (!des) return null;
        const g = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: des }).catch(() => null);
        if (!g || !g.ok || !g.value) return null;
        const props = g.value.properties || {};
        return {
          primitiveId: g.value.primitiveId,
          lcscId: String(props["Supplier Part"] || "").trim().toUpperCase(),
          x: Number(g.value.x) || 0,
          y: Number(g.value.y) || 0,
          rotation: Number(g.value.rotation) || 0,
          mirror: Boolean(g.value.mirror),
        };
      };
      const origTop = await snapRes(fbTopDesignator);
      const origBot = await snapRes(fbBottomDesignator);

      // 1. Remove old IC + pin wires -> place new IC at exact anchor -> re-wire every mapped pin
      const rmIc = await eda.sch_SourcePrimitiveComponent.remove({
        ...identity,
        primitiveId: oldIc.primitiveId,
        withWires: true,
      });
      if (!rmIc || !rmIc.ok) throw new Error("拆除旧主控失败：" + JSON.stringify(rmIc?.error));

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
      if (!addNew || !addNew.ok) throw new Error("放置新主控失败：" + JSON.stringify(addNew?.error));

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
          await eda.sch_SourcePrimitiveWire.add({ ...identity, line: [[pin.x, pin.y], [ex, ey]], net });
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...identity, net, x: ex, y: ey });
          wiredPinCount++;
        } else if (Array.isArray(ncPinNumbers) && ncPinNumbers.includes(pNum)) {
          await eda.sch_SourcePin
            .setNoConnect({ ...identity, primitiveId: addNew.value.primitiveId, pinNumber: pNum, noConnect: true })
            .catch(() => null);
        }
      }

      // 2. Replace feedback divider resistors with recalculated Basic Parts
      const replaceRes = async (des, targetDev, origSnap) => {
        if (!des || !targetDev?.libraryUuid || !targetDev?.name || !origSnap) return;
        const rRep = await eda.sch_SourcePrimitiveComponent
          .replace({
            ...identity,
            primitiveId: origSnap.primitiveId,
            libraryUuid: targetDev.libraryUuid,
            name: targetDev.name,
          })
          .catch(() => null);
        if (!rRep || !rRep.ok) {
          const rm = await eda.sch_SourcePrimitiveComponent.remove({
            ...identity,
            primitiveId: origSnap.primitiveId,
            withWires: false,
          });
          if (rm && rm.ok) {
            await eda.sch_SourcePrimitiveComponent.add({
              ...identity,
              libraryUuid: targetDev.libraryUuid,
              name: targetDev.name,
              x: origSnap.x,
              y: origSnap.y,
              rotation: origSnap.rotation ?? 0,
              mirror: Boolean(origSnap.mirror),
              designator: des,
            });
          }
        }
      };
      await replaceRes(fbTopDesignator, topResDev, origTop);
      await replaceRes(fbBottomDesignator, botResDev, origBot);

      // 3. Stamp native ECO_Replaced_From attributes
      const stampTrace = async (des, fromLabel, summary) => {
        if (!des) return;
        try {
          const g = await eda.sch_SourcePrimitiveComponent.get({ ...identity, designator: des });
          if (!g?.ok || !g.value) return;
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
        (oldIcName || "OldIC") + " (" + (oldIcLcscId || "N/A") + ")",
        "Live L2 -> " + (newIcName || candidateLcscId) + "; Vref=" + dividerVrefV + "V",
      );
      await stampTrace(
        fbTopDesignator,
        "Divider R1 (" + (origTop?.lcscId || "Old") + ")",
        "Vout=" + dividerActualVoutV + "V (" + fbTopLcscId + ")",
      );
      await stampTrace(
        fbBottomDesignator,
        "Divider R2 (" + (origBot?.lcscId || "Old") + ")",
        "Vout=" + dividerActualVoutV + "V (" + fbBottomLcscId + ")",
      );

      await eda.sch_SourceDocument.waitForPersistReady({ projectId, timeoutMs: 45000 }).catch(() => false);
      const schTabId = await eda.dmt_EditorControl.openDocument(targetPage.uuid).catch(() => null);
      if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 15000).catch(() => false);
      await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 45000 }).catch(() => false);

      // 4. Sync PCB preserving existing component coordinates
      let pcbSynced = false;
      const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
      if (syncPcb && pcbUuid) {
        const pcbTabId = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
        if (pcbTabId) {
          await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 15000).catch(() => false);
          const beforePcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
          const beforeMap = new Map(
            beforePcb.map((c) => [
              c.getState_Designator(),
              { x: c.getState_X(), y: c.getState_Y(), rotation: c.getState_Rotation() },
            ]),
          );
          const tx = await eda.pcb_Document.beginCommandGroup("pcb-eco-live-l2").catch(() => null);
          try {
            const imported = await eda.pcb_Document.importChanges(sch.uuid, true).catch(() => false);
            if (imported) {
              const afterPcb = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
              for (const c of afterPcb) {
                const orig = beforeMap.get(c.getState_Designator());
                if (!orig) continue;
                const drift = Math.max(Math.abs(c.getState_X() - orig.x), Math.abs(c.getState_Y() - orig.y));
                if (drift > 0.1) {
                  await eda.pcb_PrimitiveComponent
                    .modify(c.getState_PrimitiveId(), { x: orig.x, y: orig.y, rotation: orig.rotation })
                    .catch(() => false);
                }
              }
              pcbSynced = true;
            }
          } finally {
            if (tx) await eda.pcb_Document.commitCommandGroup(tx).catch(() => false);
            await eda.pcb_Document.save().catch(() => false);
          }
        }
      }

      // 5. Return to schematic & draw vivid purple L2 indicator circles around U1, R1, R2
      let highlightedCount = 0;
      if (schTabId) {
        await eda.dmt_EditorControl.activateDocument(schTabId).catch(() => false);
        const pts = [
          { x: Number(oldIc.x) || 0, y: Number(oldIc.y) || 0, r: 72 },
          ...(origTop ? [{ x: origTop.x, y: origTop.y, r: 52 }] : []),
          ...(origBot ? [{ x: origBot.x, y: origBot.y, r: 52 }] : []),
        ];
        await eda.dmt_EditorControl.removeIndicatorMarkers(schTabId).catch(() => false);
        const shapes = pts.map((p) => ({ type: "circle", x: p.x, y: p.y, r: p.r }));
        const ok = await eda.dmt_EditorControl
          .generateIndicatorMarkers(shapes, { r: 124, g: 58, b: 237, alpha: 1 }, 2.5, false, schTabId)
          .catch(() => false);
        if (ok) highlightedCount = pts.length;
        await eda.dmt_EditorControl.zoomToAllPrimitives(schTabId).catch(() => false);
      }

      return {
        wiredPinCount,
        pcbSynced,
        highlightedCount,
        l2State: {
          schematicName: sch.name,
          pageName: targetPage.name,
          designator,
          oldIcLcscId: oldIcLcscId || String(oldIc.properties?.["Supplier Part"] || "").trim().toUpperCase(),
          oldIcName: oldIcName || designator,
          oldIcX: Number(oldIc.x) || 0,
          oldIcY: Number(oldIc.y) || 0,
          oldIcRotation: Number(oldIc.rotation) || 0,
          oldIcMirror: Boolean(oldIc.mirror),
          oldPinNetByNumber,
          oldPinNetByName,
          fbTopDesignator,
          oldFbTopLcscId: origTop?.lcscId || "",
          fbTopX: origTop?.x || 0,
          fbTopY: origTop?.y || 0,
          fbTopRotation: origTop?.rotation || 0,
          fbTopMirror: Boolean(origTop?.mirror),
          fbBottomDesignator,
          oldFbBottomLcscId: origBot?.lcscId || "",
          fbBottomX: origBot?.x || 0,
          fbBottomY: origBot?.y || 0,
          fbBottomRotation: origBot?.rotation || 0,
          fbBottomMirror: Boolean(origBot?.mirror),
        },
      };
    `,
  });

  if (!invokeRes.ok || !invokeRes.value) {
    throw new Error(`当面 L2 跨型号换芯失败：${invokeRes.error?.message ?? JSON.stringify(invokeRes.error)}`);
  }

  saveBackupManifest(
    {
      backupId,
      kind: "l2-replace",
      sessionId,
      projectName,
      backupProjectDir,
      createdAt: new Date().toISOString(),
      l2State: invokeRes.value.l2State,
      pcbSynced: invokeRes.value.pcbSynced,
    },
    backupRoot,
  );

  return {
    sessionId,
    approved: true,
    committed: true,
    backupId,
    backupProjectDir,
    projectName,
    designator: resolved.input.designator,
    oldIcName: resolved.input.oldChip.partName,
    oldIcLcscId: resolved.input.oldChip.lcscId,
    newIcName: resolved.input.candidateChip.partName,
    newIcLcscId: candidateLcscId,
    wiredPinCount: invokeRes.value.wiredPinCount,
    divider: plan.dividerSolution,
    fbTopDesignator: plan.fbTopDesignator,
    fbBottomDesignator: plan.fbBottomDesignator,
    safetyViolations: [],
    pcbSynced: invokeRes.value.pcbSynced,
    highlightedCount: invokeRes.value.highlightedCount,
  };
}
