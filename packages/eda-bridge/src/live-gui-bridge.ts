import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  detectDiscontinued,
  diagnoseBom,
  normalizeFootprintCode,
  normalizePartClass,
  parseElectricalSpecs,
  parsePassiveSpec,
  type BomDiagnosticReport,
  type BomPartRecord,
  type DeviceSnapshotEntry,
  type EcoVariantTarget,
} from "@pcb-eco/core";
import { LcedaCliClient, type EdaSessionInfo } from "./cli-client.js";
import { applyDeviceMetadata, type DeviceSnapshotMap } from "./device-resolver.js";
import type { PcbComponentPlacement } from "./eprj3-reader.js";

export interface LiveEdaSessionSummary {
  sessionId: string;
  origin: "user" | "cli" | string;
  status: string;
  headless: boolean;
  title: string | null;
  path: string | null;
}

export interface LiveEdaConnectionStatus {
  connected: boolean;
  bridgeVersion: string | null;
  mode?: string;
  sessions: LiveEdaSessionSummary[];
  preferredUserSessionId: string | null;
  error?: string;
}

export interface LiveCanvasComponentPosition {
  designator: string;
  primitiveId: string;
  x: number;
  y: number;
  rotation: number;
  docType: "schematic" | "pcb";
  pageUuid: string;
  pageName: string;
  schematicName?: string;
  pcbName?: string;
}

export interface LiveCanvasCapture {
  docType: "schematic" | "pcb";
  pageUuid: string;
  pageName: string;
  mimeType: string;
  byteLength: number;
  base64: string;
  capturedAt: string;
}

export interface RawLiveSchematicComponent {
  primitiveId: string;
  designator: string;
  name: string;
  schematicName: string;
  pageName: string;
  pageUuid: string;
  x: number;
  y: number;
  rotation: number;
  addIntoBom: boolean;
  manufacturer?: string;
  manufacturerPart?: string;
  lcscId?: string;
  footprint?: string;
  otherProperty?: Record<string, string | number | boolean | undefined>;
}

export interface LiveGuiProjectSnapshot {
  sessionId: string;
  sessionTitle: string | null;
  projectUuid: string;
  projectName: string;
  friendlyName: string;
  teamUuid?: string;
  localProjectDir?: string;
  activeDocType?: "schematic" | "pcb" | "other";
  selectedDesignators?: string[];
  boards: Array<{
    name: string;
    schematic?: { uuid: string; name: string; pages: Array<{ uuid: string; name: string }> };
    pcb?: { uuid: string; name: string };
  }>;
  bomParts: BomPartRecord[];
  schematicPositions: LiveCanvasComponentPosition[];
  pcbPlacements: PcbComponentPlacement[];
  ratlinesCount: number;
  schDrcCount: number | null;
  canvasPreview?: LiveCanvasCapture | null;
  diagnostic: BomDiagnosticReport;
  inspectedAt: string;
}

export interface LiveHighlightItem {
  designator: string;
  level?: "error" | "warn" | "info" | "converged" | "l2";
  reason?: string;
}

export interface IndicatorMarkerShape {
  type: "point" | "circle" | "line" | "arc" | "rectangle";
  x?: number;
  y?: number;
  r?: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

export interface LiveHighlightResult {
  sessionId: string;
  canvas: "schematic" | "pcb";
  pageUuid: string;
  pageName: string;
  tabId?: string;
  highlightedDesignators: string[];
  missingDesignators: string[];
  markerCount: number;
  zoomed: boolean;
}

/**
 * Extract the live JLCEDA session ID from a `live-eda://<sessionId>/...` URI.
 */
export function parseLiveEdaSessionId(projectPath?: string): string | undefined {
  if (!projectPath || !projectPath.startsWith("live-eda://")) return undefined;
  const rest = projectPath.slice("live-eda://".length);
  const seg = rest.split(/[/?]/)[0]?.trim();
  return seg || undefined;
}

/**
 * Prioritize an alive non-headless GUI session (preferring a real opened .eprj3 over an empty "New Project" tab)
 * over headless CLI sessions.
 */
export function selectPreferredLiveSession(sessions: LiveEdaSessionSummary[]): LiveEdaSessionSummary | null {
  const alive = sessions.filter((s) => s.status === "alive");
  if (alive.length === 0) return null;
  const visible = alive.filter((s) => !s.headless);
  if (visible.length > 0) {
    const userWithProject = visible.find(
      (s) => s.origin === "user" && (Boolean(s.path) || !/^New Project_/i.test(s.title ?? "")),
    );
    if (userWithProject) return userWithProject;
    const anyVisibleWithPath = [...visible].reverse().find((s) => Boolean(s.path));
    if (anyVisibleWithPath) return anyVisibleWithPath;
    const anyVisibleUser = visible.find((s) => s.origin === "user");
    if (anyVisibleUser) return anyVisibleUser;
    return visible[visible.length - 1];
  }
  const anyUser = alive.find((s) => s.origin === "user");
  return anyUser ?? alive[0];
}

/**
 * Convert raw live SCH_PrimitiveComponent rows into normalized BomPartRecord entries.
 */
export function buildBomPartsFromLiveComponents(
  rawComponents: RawLiveSchematicComponent[],
  liveDeviceLookup: DeviceSnapshotMap = {},
): BomPartRecord[] {
  const parts: BomPartRecord[] = [];
  for (const c of rawComponents) {
    const designator = (c.designator ?? "").trim();
    if (!designator) continue;

    const merged: Record<string, string> = {};
    for (const [k, v] of Object.entries(c.otherProperty ?? {})) {
      if (v !== undefined && v !== null) merged[k] = String(v);
    }
    if (c.manufacturer && !merged["Manufacturer"]) merged["Manufacturer"] = c.manufacturer;
    if (c.manufacturerPart && !merged["Manufacturer Part"]) merged["Manufacturer Part"] = c.manufacturerPart;
    if (c.lcscId && !merged["Supplier Part"]) merged["Supplier Part"] = c.lcscId;
    if (c.footprint && !merged["Supplier Footprint"]) merged["Supplier Footprint"] = c.footprint;

    const rawFp = c.footprint || merged["Supplier Footprint"] || merged["Footprint"];
    const footprint = normalizeFootprintCode(rawFp) ?? rawFp;
    const lcscId = (c.lcscId || merged["Supplier Part"] || "").trim() || undefined;

    let part: BomPartRecord = {
      designator,
      primitiveId: c.primitiveId,
      schematicName: c.schematicName,
      pageName: c.pageName,
      name: (c.name || merged["Name"] || c.manufacturerPart || designator).trim(),
      manufacturer: (c.manufacturer || merged["Manufacturer"] || "").trim() || undefined,
      manufacturerPart: (c.manufacturerPart || merged["Manufacturer Part"] || "").trim() || undefined,
      lcscId,
      footprint,
      partClass: normalizePartClass(merged["JLCPCB Part Class"]),
      datasheetUrl: merged["Datasheet"]?.trim() || undefined,
      valueText: merged["Value"]?.trim() || undefined,
      passive: parsePassiveSpec(designator, merged),
      discontinued: detectDiscontinued(merged, merged["Description"]),
      specs: parseElectricalSpecs(merged),
      addIntoBom: c.addIntoBom !== false,
      rawProperties: merged,
    };

    if (lcscId && liveDeviceLookup[lcscId]) {
      part = applyDeviceMetadata(part, liveDeviceLookup[lcscId]);
    }
    parts.push(part);
  }
  return parts;
}

/**
 * Pure helper generating JLCEDA DMT_EditorControl indicator marker shapes around target coordinates.
 * Schematic coordinates are in 0.01inch; PCB coordinates are in mil.
 */
export function buildIndicatorMarkerShapes(
  targets: Array<{ x: number; y: number; level?: "error" | "warn" | "info" }>,
  canvas: "schematic" | "pcb",
): IndicatorMarkerShape[] {
  const radius = canvas === "pcb" ? 110 : 60;
  const boxHalf = canvas === "pcb" ? 135 : 75;
  const shapes: IndicatorMarkerShape[] = [];
  for (const t of targets) {
    shapes.push({
      type: "circle",
      x: t.x,
      y: t.y,
      r: radius,
    });
    if (t.level === "error") {
      shapes.push({
        type: "rectangle",
        left: t.x - boxHalf,
        right: t.x + boxHalf,
        top: t.y - boxHalf,
        bottom: t.y + boxHalf,
      });
    }
  }
  return shapes;
}

function resolveLocalProjectDir(teamUuid?: string, friendlyName?: string): string | undefined {
  if (!teamUuid || !friendlyName) return undefined;
  if (!existsSync(teamUuid)) return undefined;
  const direct = join(teamUuid, friendlyName);
  if (existsSync(direct)) {
    try {
      const files = readdirSync(direct);
      if (files.some((f) => f.endsWith(".eprj3"))) return direct;
    } catch {
      // ignore fs errors
    }
  }
  return undefined;
}

/**
 * Discover running LCEDA-Pro bridge status and alive GUI/CLI sessions.
 * Safe and strictly read-only.
 */
export async function listLiveEdaSessions(
  client = new LcedaCliClient(),
): Promise<LiveEdaConnectionStatus> {
  try {
    const doc = await client.doctor();
    if (!doc.ok || !doc.value?.connected) {
      return {
        connected: false,
        bridgeVersion: doc.value?.bridgeVersion ?? null,
        sessions: [],
        preferredUserSessionId: null,
        error: doc.error?.message ?? "嘉立创EDA(专业版) 未运行或 CLI 桥接未就绪",
      };
    }

    const [modeRes, sessRes] = await Promise.all([
      client.modeQuery().catch(() => null),
      client.sessionList(),
    ]);

    const rawSessions = (sessRes.value ?? []) as Array<
      EdaSessionInfo & { status?: string }
    >;
    const sessions: LiveEdaSessionSummary[] = rawSessions
      .filter((s) => (s.status ?? "alive") === "alive")
      .map((s) => ({
        sessionId: s.sessionId,
        origin: s.origin ?? "unknown",
        status: s.status ?? "alive",
        headless: Boolean(s.headless),
        title: s.title ?? null,
        path: s.path ?? null,
      }));

    const preferred = selectPreferredLiveSession(sessions);
    return {
      connected: true,
      bridgeVersion: doc.value.bridgeVersion,
      mode: modeRes?.ok ? modeRes.value?.mode : undefined,
      sessions,
      preferredUserSessionId: preferred?.sessionId ?? null,
    };
  } catch (err) {
    return {
      connected: false,
      bridgeVersion: null,
      sessions: [],
      preferredUserSessionId: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

interface LiveInspectInvokePayload {
  projectUuid: string;
  projectName: string;
  friendlyName: string;
  teamUuid?: string;
  boards: LiveGuiProjectSnapshot["boards"];
  rawComponents: RawLiveSchematicComponent[];
  pcbPlacements: Array<{
    primitiveId: string;
    designator: string;
    x: number;
    y: number;
    angle: number;
    layerId: number;
    locked: boolean;
    pcbName: string;
  }>;
  ratlinesCount: number;
  schDrcCount: number | null;
  liveDevices: Record<string, DeviceSnapshotEntry>;
  canvasPreview: LiveCanvasCapture | null;
  activeDocType: "schematic" | "pcb" | "other";
  selectedDesignators: string[];
}

/**
 * Inspect the user's currently open JLCEDA Pro GUI window directly in read-only mode.
 * Never destroys or mutates the open project; restores original focused tab only if switched.
 */
export async function inspectLiveGuiSession(options: {
  sessionId?: string;
  target?: EcoVariantTarget;
  nominalRailVoltageV?: number;
  includePcb?: boolean;
  activePageOnly?: boolean;
  capturePreview?: boolean;
  liveDeviceLookup?: boolean;
  client?: LcedaCliClient;
} = {}): Promise<LiveGuiProjectSnapshot> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接，请先打开嘉立创EDA专业版客户端。");
  }

  const targetSession = options.sessionId
    ? status.sessions.find((s) => s.sessionId === options.sessionId)
    : status.sessions.find((s) => s.sessionId === status.preferredUserSessionId) ?? status.sessions[0];

  if (!targetSession) {
    throw new Error("未检测到打开的嘉立创EDA专业版工程窗口，请先在嘉立创EDA专业版中打开一个工程。");
  }

  const res = await client.invoke<LiveInspectInvokePayload>({
    sessionId: targetSession.sessionId,
    timeoutMs: 90_000,
    args: {
      includePcb: options.includePcb !== false,
      activePageOnly: Boolean(options.activePageOnly),
      capturePreview: Boolean(options.capturePreview),
      liveDeviceLookup: options.liveDeviceLookup !== false,
    },
    code: `
      const { includePcb, activePageOnly, capturePreview, liveDeviceLookup } = __CLI__.args;
      let prevDoc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
      let proj = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
      if (!proj?.uuid) {
        for (let i = 0; i < 12; i++) {
          await eda.dmt_Project.waitForReady(undefined, 3000).catch(() => false);
          proj = await eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
          if (proj?.uuid) {
            prevDoc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
            break;
          }
          await new Promise((r) => eda.sys_Timer.setTimeoutTimer("lgb-p-" + i + "-" + Math.random(), 250, r));
        }
      }
      if (!proj?.uuid) {
        throw new Error("当前嘉立创EDA窗口尚未打开任何工程（getCurrentProjectInfo 返回空），请先在左侧或首页打开一个工程。");
      }

      const activeDocType = prevDoc?.documentType === 1 ? "schematic" : prevDoc?.documentType === 3 ? "pcb" : "other";
      const selectedDesignators = [];
      try {
        const selList =
          prevDoc?.documentType === 1
            ? (await eda.sch_SelectControl.getAllSelectedPrimitives().catch(() => [])) || []
            : prevDoc?.documentType === 3
              ? (await eda.pcb_SelectControl.getAllSelectedPrimitives().catch(() => [])) || []
              : [];
        const seenSel = new Set();
        for (const item of selList) {
          const des = String((await item?.getState_Designator?.()) ?? item?.designator ?? "").trim();
          if (des && !seenSel.has(des)) {
            seenSel.add(des);
            selectedDesignators.push(des);
          }
        }
      } catch {
        // ignore selection errors
      }

      let schematics = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
      let boardsRaw = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      if (schematics.length === 0 || boardsRaw.length === 0) {
        for (let i = 0; i < 12; i++) {
          await eda.dmt_Project.waitForReady(undefined, 3000).catch(() => false);
          schematics = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
          boardsRaw = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
          if (schematics.length > 0 && boardsRaw.length > 0) break;
          await new Promise((r) => eda.sys_Timer.setTimeoutTimer("lgb-" + i + "-" + Math.random(), 250, r));
        }
      }

      const boards = boardsRaw.map((b) => ({
        name: b.name || "Board1",
        schematic: b.schematic
          ? {
              uuid: b.schematic.uuid,
              name: b.schematic.name || "Schematic1",
              pages: (b.schematic.page || []).map((p) => ({ uuid: p.uuid, name: p.name || "P1" })),
            }
          : undefined,
        pcb: b.pcb ? { uuid: b.pcb.uuid, name: b.pcb.name || "PCB1" } : undefined,
      }));

      const rawComponents = [];
      let schDrcCount = null;
      let canvasPreview = null;
      let switchedTab = false;
      let activeDocUuid = prevDoc?.uuid || null;
      let activeTabId = prevDoc?.tabId || null;

      async function ensureTab(docUuid) {
        if (activeDocUuid === docUuid && activeTabId) {
          return activeTabId;
        }
        const tabId = await eda.dmt_EditorControl.openDocument(docUuid).catch(() => null);
        if (tabId) {
          activeDocUuid = docUuid;
          activeTabId = tabId;
          if (!prevDoc?.tabId || tabId !== prevDoc.tabId) switchedTab = true;
          await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);
        }
        return tabId;
      }

      async function blobToBase64(blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return { base64: btoa(bin), byteLength: bytes.length, mimeType: blob.type || "image/png" };
      }

      try {
        for (const sch of schematics) {
          const pages = sch.page || [];
          for (const page of pages) {
            if (activePageOnly && prevDoc?.documentType === 1 && prevDoc?.uuid && page.uuid !== prevDoc.uuid) {
              continue;
            }
            const tabId = await ensureTab(page.uuid);
            if (!tabId) continue;

            const comps = (await eda.sch_PrimitiveComponent.getAll("part").catch(() => [])) || [];
            for (const c of comps) {
              const designator = String((await c.getState_Designator?.()) ?? "").trim();
              if (!designator) continue;
              const other = (await c.getState_OtherProperty?.()) || {};
              let fpObj = null;
              try {
                fpObj = await c.getState_Footprint?.();
              } catch {
                fpObj = null;
              }
              const fpName =
                (typeof fpObj === "string" ? fpObj : fpObj?.name || fpObj?.title) ||
                other["Supplier Footprint"] ||
                other["Footprint"] ||
                undefined;
              rawComponents.push({
                primitiveId: String((await c.getState_PrimitiveId?.()) ?? ""),
                designator,
                name: String((await c.getState_Name?.()) ?? ""),
                schematicName: sch.name || "Schematic1",
                pageName: page.name || "P1",
                pageUuid: page.uuid,
                x: Number((await c.getState_X?.()) ?? 0),
                y: Number((await c.getState_Y?.()) ?? 0),
                rotation: Number((await c.getState_Rotation?.()) ?? 0),
                addIntoBom: (await c.getState_AddIntoBom?.()) !== false,
                manufacturer: (await c.getState_Manufacturer?.()) || undefined,
                manufacturerPart: (await c.getState_ManufacturerId?.()) || undefined,
                lcscId: (await c.getState_SupplierId?.()) || undefined,
                footprint: fpName ? String(fpName) : undefined,
                otherProperty: other,
              });
            }

            if (schDrcCount === null) {
              const drc = await eda.sch_Drc.check(false, false, true).catch(() => null);
              if (Array.isArray(drc)) schDrcCount = drc.length;
              else if (typeof drc === "boolean") schDrcCount = drc ? 0 : 1;
            }

            if (capturePreview && !canvasPreview) {
              await eda.dmt_EditorControl.zoomToAllPrimitives(tabId).catch(() => false);
              const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId).catch(() => null);
              if (blob && blob.size > 0) {
                const encoded = await blobToBase64(blob);
                canvasPreview = {
                  docType: "schematic",
                  pageUuid: page.uuid,
                  pageName: page.name || "P1",
                  ...encoded,
                  capturedAt: new Date().toISOString(),
                };
              }
            }
          }
        }

        const pcbPlacements = [];
        let ratlinesCount = 0;

        if (includePcb && !(activePageOnly && prevDoc?.documentType === 1)) {
          for (const b of boards) {
            if (!b.pcb?.uuid) continue;
            if (activePageOnly && prevDoc?.documentType === 3 && prevDoc?.uuid && b.pcb.uuid !== prevDoc.uuid) {
              continue;
            }
            const pcbTabId = await ensureTab(b.pcb.uuid);
            if (!pcbTabId) continue;

            const pcbComps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
            for (const pc of pcbComps) {
              const designator = String((await pc.getState_Designator?.()) ?? "").trim();
              if (!designator) continue;
              pcbPlacements.push({
                primitiveId: String((await pc.getState_PrimitiveId?.()) ?? ""),
                designator,
                x: Number((await pc.getState_X?.()) ?? 0),
                y: Number((await pc.getState_Y?.()) ?? 0),
                angle: Number((await pc.getState_Rotation?.()) ?? 0),
                layerId: Number((await pc.getState_Layer?.()) ?? 1),
                locked: Boolean(await pc.getState_PrimitiveLock?.()),
                pcbName: b.pcb.name || "PCB1",
              });
            }

            const ratRes = await eda.pcb_Document.getRatlines({ pageSize: 200 }).catch(() => null);
            if (Array.isArray(ratRes)) ratlinesCount += ratRes.length;
            else if (ratRes && typeof ratRes.total === "number") ratlinesCount += ratRes.total;
            else if (ratRes && Array.isArray(ratRes.items)) ratlinesCount += ratRes.items.length;

            if (capturePreview && !canvasPreview) {
              await eda.dmt_EditorControl.zoomToAllPrimitives(pcbTabId).catch(() => false);
              const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(pcbTabId).catch(() => null);
              if (blob && blob.size > 0) {
                const encoded = await blobToBase64(blob);
                canvasPreview = {
                  docType: "pcb",
                  pageUuid: b.pcb.uuid,
                  pageName: b.pcb.name || "PCB1",
                  ...encoded,
                  capturedAt: new Date().toISOString(),
                };
              }
            }
          }
        }

        const liveDevices = {};
        if (liveDeviceLookup) {
          const uniqueCids = [
            ...new Set(
              rawComponents
                .map((c) => c.lcscId || c.otherProperty?.["Supplier Part"])
                .filter((cid) => typeof cid === "string" && cid.trim().length > 0),
            ),
          ];
          for (const cid of uniqueCids.slice(0, 60)) {
            const d = await eda.lib_Device.getByLcscIds(cid).catch(() => null);
            if (!d) continue;
            const p = d.otherProperty || {};
            liveDevices[cid] = {
              lcscId: cid,
              name: d.name,
              libraryUuid: d.libraryUuid,
              partClass: p["JLCPCB Part Class"] || "Unknown",
              footprint: p["Supplier Footprint"] || d.footprintName,
              manufacturer: p["Manufacturer"],
              manufacturerPart: p["Manufacturer Part"],
              datasheetUrl: p["Datasheet"],
              description: d.description,
              otherProperty: p,
            };
          }
        }

        return {
          projectUuid: proj.uuid,
          projectName: proj.name || proj.friendlyName || "Live Project",
          friendlyName: proj.friendlyName || proj.name || "Live Project",
          teamUuid: proj.teamUuid || undefined,
          boards,
          rawComponents,
          pcbPlacements,
          ratlinesCount,
          schDrcCount,
          liveDevices,
          canvasPreview,
          activeDocType,
          selectedDesignators,
        };
      } finally {
        if (switchedTab && prevDoc?.tabId && activeTabId !== prevDoc.tabId) {
          await eda.dmt_EditorControl.activateDocument(prevDoc.tabId).catch(() => false);
        }
      }
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(
      `直连读取嘉立创EDA实时窗口失败：${res.error?.message ?? JSON.stringify(res.error ?? "unknown error")}`,
    );
  }

  const payload = res.value;
  const localProjectDir = resolveLocalProjectDir(payload.teamUuid, payload.friendlyName);
  const bomParts = buildBomPartsFromLiveComponents(payload.rawComponents, payload.liveDevices);
  const schematicPositions: LiveCanvasComponentPosition[] = payload.rawComponents.map((c) => ({
    designator: c.designator,
    primitiveId: c.primitiveId,
    x: c.x,
    y: c.y,
    rotation: c.rotation,
    docType: "schematic",
    pageUuid: c.pageUuid,
    pageName: c.pageName,
    schematicName: c.schematicName,
  }));

  const pcbPlacements: PcbComponentPlacement[] = payload.pcbPlacements.map((p) => ({
    primitiveId: p.primitiveId,
    designator: p.designator,
    x: p.x,
    y: p.y,
    angle: p.angle,
    layerId: p.layerId,
    locked: p.locked,
    pcbFile: p.pcbName,
  }));

  const diagnostic = diagnoseBom(bomParts, {
    projectPath: localProjectDir ?? `live-eda://${targetSession.sessionId}/${payload.friendlyName}`,
    target: options.target ?? "domestic-stock",
    resolverMode: Object.keys(payload.liveDevices).length > 0 ? "live-eda" : "offline-snapshot",
    nominalRailVoltageV: options.nominalRailVoltageV,
  });

  return {
    sessionId: targetSession.sessionId,
    sessionTitle: targetSession.title,
    projectUuid: payload.projectUuid,
    projectName: payload.projectName,
    friendlyName: payload.friendlyName,
    teamUuid: payload.teamUuid,
    localProjectDir,
    activeDocType: payload.activeDocType,
    selectedDesignators: payload.selectedDesignators,
    boards: payload.boards,
    bomParts,
    schematicPositions,
    pcbPlacements,
    ratlinesCount: payload.ratlinesCount,
    schDrcCount: payload.schDrcCount,
    canvasPreview: payload.canvasPreview,
    diagnostic,
    inspectedAt: new Date().toISOString(),
  };
}

/**
 * Highlight specific designators right on the user's live JLCEDA Pro canvas using
 * `eda.dmt_EditorControl.generateIndicatorMarkers` (non-destructive overlay markers).
 */
export async function highlightLiveGuiComponents(options: {
  sessionId?: string;
  items: LiveHighlightItem[];
  canvas?: "schematic" | "pcb";
  zoom?: boolean;
  clearExisting?: boolean;
  client?: LcedaCliClient;
}): Promise<LiveHighlightResult> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) {
    throw new Error("未检测到可标注的嘉立创EDA实时窗口");
  }

  const canvas = options.canvas ?? "schematic";
  const res = await client.invoke<Omit<LiveHighlightResult, "sessionId">>({
    sessionId,
    timeoutMs: 30_000,
    args: {
      items: options.items,
      canvas,
      zoom: options.zoom !== false,
      clearExisting: options.clearExisting !== false,
    },
    code: `
      const { items, canvas, zoom, clearExisting } = __CLI__.args;
      const wanted = new Map(items.map((it) => [String(it.designator).trim().toUpperCase(), it]));
      let targetUuid = null;
      let targetName = "";

      if (canvas === "pcb") {
        const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
        const pcb = boards.find((b) => b.pcb?.uuid)?.pcb;
        if (!pcb) throw new Error("当前工程中没有找到 PCB 文档");
        targetUuid = pcb.uuid;
        targetName = pcb.name || "PCB1";
      } else {
        const schs = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
        const page = schs[0]?.page?.[0];
        if (!page) throw new Error("当前工程中没有找到原理图图页");
        targetUuid = page.uuid;
        targetName = page.name || "P1";
      }

      const tabId = await eda.dmt_EditorControl.openDocument(targetUuid);
      if (!tabId) throw new Error("无法激活目标画布文档：" + targetName);
      await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);

      if (clearExisting) {
        await eda.dmt_EditorControl.removeIndicatorMarkers(tabId).catch(() => false);
      }

      const comps =
        canvas === "pcb"
          ? (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || []
          : (await eda.sch_PrimitiveComponent.getAll("part").catch(() => [])) || [];

      const matched = [];
      const matchedSet = new Set();
      for (const c of comps) {
        const des = String((await c.getState_Designator?.()) ?? "").trim();
        const key = des.toUpperCase();
        if (!wanted.has(key)) continue;
        const spec = wanted.get(key);
        matchedSet.add(key);
        matched.push({
          designator: des,
          x: Number((await c.getState_X?.()) ?? 0),
          y: Number((await c.getState_Y?.()) ?? 0),
          level: spec.level || "warn",
        });
      }

      const COLOR_BY_LEVEL = {
        error: { r: 239, g: 68, b: 68, alpha: 0.95 },
        warn: { r: 245, g: 158, b: 11, alpha: 0.95 },
        converged: { r: 34, g: 197, b: 94, alpha: 0.95 },
        l2: { r: 37, g: 99, b: 235, alpha: 0.95 },
        info: { r: 100, g: 116, b: 139, alpha: 0.9 },
      };

      const radius = canvas === "pcb" ? 110 : 60;
      const boxHalf = canvas === "pcb" ? 135 : 75;
      const shapesByLevel = new Map();
      for (const m of matched) {
        const lvl = COLOR_BY_LEVEL[m.level] ? m.level : "warn";
        const bucket = shapesByLevel.get(lvl) || [];
        bucket.push({ type: "circle", x: m.x, y: m.y, r: radius });
        if (lvl === "error" || lvl === "l2") {
          bucket.push({
            type: "rectangle",
            left: m.x - boxHalf,
            right: m.x + boxHalf,
            top: m.y - boxHalf,
            bottom: m.y + boxHalf,
          });
        }
        shapesByLevel.set(lvl, bucket);
      }

      let markerCount = 0;
      let zoomedOnce = false;
      for (const [lvl, shapes] of shapesByLevel.entries()) {
        if (!shapes.length) continue;
        const shouldZoom = zoom && !zoomedOnce;
        const drew = Boolean(
          await eda.dmt_EditorControl.generateIndicatorMarkers(
            shapes,
            COLOR_BY_LEVEL[lvl] || COLOR_BY_LEVEL.warn,
            3,
            shouldZoom,
            tabId,
          ),
        );
        if (drew) {
          markerCount += shapes.length;
          if (shouldZoom) zoomedOnce = true;
        }
      }
      const ok = markerCount > 0;

      const missingDesignators = items
        .map((i) => i.designator)
        .filter((d) => !matchedSet.has(String(d).trim().toUpperCase()));

      return {
        canvas,
        pageUuid: targetUuid,
        pageName: targetName,
        tabId,
        highlightedDesignators: matched.map((m) => m.designator),
        missingDesignators,
        markerCount,
        zoomed: zoomedOnce,
      };
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(`画布高亮标注失败：${res.error?.message ?? JSON.stringify(res.error)}`);
  }

  return {
    sessionId,
    ...res.value,
  };
}

/**
 * Remove all indicator markers from the active or first schematic/PCB canvas of a live JLCEDA session.
 */
export async function clearLiveGuiHighlights(options: {
  sessionId?: string;
  tabId?: string;
  client?: LcedaCliClient;
} = {}): Promise<{ sessionId: string; removed: boolean }> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) throw new Error("未检测到嘉立创EDA实时窗口");

  const res = await client.invoke<{ removed: boolean; clearedTabs?: number }>({
    sessionId,
    timeoutMs: 15_000,
    args: { tabId: options.tabId ?? null },
    code: `
      const explicitTabId = __CLI__.args.tabId;
      if (explicitTabId) {
        const removed = Boolean(
          await eda.dmt_EditorControl.removeIndicatorMarkers(explicitTabId).catch(() => false),
        );
        return { removed, clearedTabs: removed ? 1 : 0 };
      }

      const prevDoc = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
      const tabIds = new Set();
      try {
        const tree = await eda.dmt_EditorControl.getSplitScreenTree().catch(() => null);
        const splitIds = [];
        const walk = (node) => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node.tabs)) {
            for (const t of node.tabs) {
              if (t && typeof t.tabId === "string" && t.tabId && (t.documentType === 1 || t.documentType === 3)) {
                tabIds.add(t.tabId);
              }
            }
          }
          if (typeof node.id === "string" && node.id) splitIds.push(node.id);
          if (Array.isArray(node.children)) node.children.forEach(walk);
        };
        walk(tree);
        if (tabIds.size === 0 && splitIds.length > 0) {
          for (const sid of splitIds) {
            const tabs = (await eda.dmt_EditorControl.getTabsBySplitScreenId(sid).catch(() => [])) || [];
            for (const t of tabs) {
              if (t && typeof t.tabId === "string" && t.tabId && (t.documentType === 1 || t.documentType === 3)) {
                tabIds.add(t.tabId);
              }
            }
          }
        }
      } catch {}

      let clearedTabs = 0;
      try {
        for (const tid of tabIds) {
          await eda.dmt_EditorControl.activateDocument(tid).catch(() => false);
          const ok = Boolean(await eda.dmt_EditorControl.removeIndicatorMarkers(tid).catch(() => false));
          if (ok) clearedTabs++;
        }
        const activeOk = Boolean(await eda.dmt_EditorControl.removeIndicatorMarkers(undefined).catch(() => false));
        return { removed: clearedTabs > 0 || activeOk, clearedTabs };
      } finally {
        if (prevDoc?.tabId) {
          await eda.dmt_EditorControl.activateDocument(prevDoc.tabId).catch(() => false);
        }
      }
    `,
  });

  return { sessionId, removed: Boolean(res.ok && res.value?.removed) };
}

/**
 * Capture a PNG/WebP screenshot of the currently rendered JLCEDA schematic or PCB canvas
 * for Multimodal Visual HardwareAudit (e.g. DeepSeek-V4.1-Flash vision inspection).
 */
export async function captureLiveCanvasPreview(options: {
  sessionId?: string;
  canvas?: "schematic" | "pcb" | "active";
  zoomToFit?: boolean;
  client?: LcedaCliClient;
} = {}): Promise<LiveCanvasCapture & { sessionId: string }> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) {
    throw new Error("未检测到打开的嘉立创EDA实时窗口");
  }

  const res = await client.invoke<LiveCanvasCapture>({
    sessionId,
    timeoutMs: 30_000,
    args: {
      canvas: options.canvas ?? "active",
      zoomToFit: options.zoomToFit !== false,
    },
    code: `
      const { canvas, zoomToFit } = __CLI__.args;
      let docType = "schematic";
      let pageUuid = "";
      let pageName = "ActiveCanvas";
      let tabId = null;

      if (canvas === "active") {
        const cur = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
        if (cur?.tabId) {
          tabId = cur.tabId;
          pageUuid = cur.uuid || "";
          docType = cur.documentType === 3 ? "pcb" : "schematic";
        }
      }

      if (!tabId) {
        if (canvas === "pcb") {
          const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
          const pcb = boards.find((b) => b.pcb?.uuid)?.pcb;
          if (!pcb) throw new Error("当前工程没有可用的 PCB 文档");
          pageUuid = pcb.uuid;
          pageName = pcb.name || "PCB1";
          docType = "pcb";
        } else {
          const schs = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
          const page = schs[0]?.page?.[0];
          if (!page) throw new Error("当前工程没有可用的原理图图页");
          pageUuid = page.uuid;
          pageName = page.name || "P1";
          docType = "schematic";
        }
        tabId = await eda.dmt_EditorControl.openDocument(pageUuid);
        if (!tabId) throw new Error("无法打开目标画布文档进行截图");
        await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);
      }

      if (zoomToFit) {
        await eda.dmt_EditorControl.zoomToAllPrimitives(tabId).catch(() => false);
        await new Promise((r) => setTimeout(r, 400));
      }
      const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(tabId);
      if (!blob || blob.size === 0) {
        throw new Error("当前画布未能渲染出图像数据（getCurrentRenderedAreaImage 返回空）");
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return {
        docType,
        pageUuid,
        pageName,
        mimeType: blob.type || "image/png",
        byteLength: bytes.length,
        base64: btoa(bin),
        capturedAt: new Date().toISOString(),
      };
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(`画布截图失败：${res.error?.message ?? JSON.stringify(res.error)}`);
  }

  return { sessionId, ...res.value };
}

export interface LiveLocateResult {
  sessionId: string;
  designator: string;
  canvas: "schematic" | "pcb";
  pageUuid: string;
  pageName: string;
  tabId: string;
  selected: boolean;
  zoomed: boolean;
}

/**
 * Select and zoom to a specific component (`designator`) across schematic pages or PCB in live JLCEDA Pro.
 */
export async function locateLiveGuiComponent(options: {
  sessionId?: string;
  designator: string;
  canvas?: "schematic" | "pcb";
  client?: LcedaCliClient;
}): Promise<LiveLocateResult> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) {
    throw new Error("未检测到可定位的嘉立创EDA实时窗口");
  }
  const targetDes = options.designator.trim().toUpperCase();
  const canvas = options.canvas ?? "schematic";

  const res = await client.invoke<Omit<LiveLocateResult, "sessionId">>({
    sessionId,
    timeoutMs: 30_000,
    args: { targetDes, canvas },
    code: `
      const { targetDes, canvas } = __CLI__.args;
      if (canvas === "pcb") {
        const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
        const pcb = boards.find((b) => b.pcb?.uuid)?.pcb;
        if (!pcb) throw new Error("当前工程未包含 PCB 文档");
        const tabId = await eda.dmt_EditorControl.openDocument(pcb.uuid);
        if (!tabId) throw new Error("无法激活 PCB 文档");
        await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);
        const comps = (await eda.pcb_PrimitiveComponent.getAll().catch(() => [])) || [];
        let hit = null;
        for (const c of comps) {
          const d = String((await c.getState_Designator?.()) ?? "").trim().toUpperCase();
          if (d === targetDes) { hit = c; break; }
        }
        if (!hit) throw new Error("PCB 画布中未找到位号 " + targetDes);
        const pid = await hit.getState_PrimitiveId();
        const x = Number((await hit.getState_X?.()) ?? 0);
        const y = Number((await hit.getState_Y?.()) ?? 0);
        await eda.dmt_EditorControl.removeIndicatorMarkers(tabId).catch(() => false);
        await eda.dmt_EditorControl.generateIndicatorMarkers(
          [{ type: "circle", x, y, r: 120 }],
          { r: 37, g: 99, b: 235, alpha: 0.95 },
          3,
          false,
          tabId,
        ).catch(() => false);
        const selected = Boolean(await eda.pcb_SelectControl.doSelectPrimitives([pid]).catch(() => false));
        const bounds = await eda.dmt_EditorControl.zoomToSelectedPrimitives(tabId).catch(() => false);
        return {
          designator: targetDes,
          canvas: "pcb",
          pageUuid: pcb.uuid,
          pageName: pcb.name || "PCB1",
          tabId,
          selected,
          zoomed: Boolean(bounds),
        };
      }

      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
      const pages = schs.flatMap((s) => s.page || []);
      for (const page of pages) {
        const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
        if (!tabId) continue;
        await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);
        const comps = (await eda.sch_PrimitiveComponent.getAll("part").catch(() => [])) || [];
        for (const c of comps) {
          const d = String((await c.getState_Designator?.()) ?? "").trim().toUpperCase();
          if (d !== targetDes) continue;
          const pid = await c.getState_PrimitiveId();
          const x = Number((await c.getState_X?.()) ?? 0);
          const y = Number((await c.getState_Y?.()) ?? 0);
          await eda.dmt_EditorControl.removeIndicatorMarkers(tabId).catch(() => false);
          await eda.dmt_EditorControl.generateIndicatorMarkers(
            [{ type: "circle", x, y, r: 65 }],
            { r: 37, g: 99, b: 235, alpha: 0.95 },
            3,
            false,
            tabId,
          ).catch(() => false);
          const selected = Boolean(await eda.sch_SelectControl.doSelectPrimitives([pid]).catch(() => false));
          const bounds = await eda.dmt_EditorControl.zoomToSelectedPrimitives(tabId).catch(() => false);
          return {
            designator: targetDes,
            canvas: "schematic",
            pageUuid: page.uuid,
            pageName: page.name || "P1",
            tabId,
            selected,
            zoomed: Boolean(bounds),
          };
        }
      }
      throw new Error("所有原理图页中均未找到位号 " + targetDes);
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(`画布定位器件失败：${res.error?.message ?? JSON.stringify(res.error)}`);
  }
  return { sessionId, ...res.value };
}

export interface LiveJlcOrderResult {
  ok: boolean;
  sessionId: string;
  mode: "smt" | "components" | "pcb";
  url: string | null;
  openedInEda: boolean;
}

/**
 * Retrieve the silent JLCPCB order URL (SMT components / BOM parts / PCB) directly from live JLCEDA Pro,
 * and optionally open it via `eda.sys_Window.open`.
 */
export async function triggerLiveJlcOrder(options: {
  sessionId?: string;
  mode?: "smt" | "components" | "pcb";
  openInEda?: boolean;
  client?: LcedaCliClient;
}): Promise<LiveJlcOrderResult> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) {
    throw new Error("未检测到可下单的嘉立创EDA实时窗口");
  }
  const mode = options.mode ?? "smt";
  const openInEda = options.openInEda === true;

  const res = await client.invoke<{ ok: boolean; url: string | null; openedInEda: boolean }>({
    sessionId,
    timeoutMs: 45_000,
    args: { mode, openInEda },
    code: `
      const { mode, openInEda } = __CLI__.args;
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const pcbUuid = boards.find((b) => b.pcb?.uuid)?.pcb?.uuid;
      let url = null;
      if (pcbUuid) {
        const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
        if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);
        if (mode === "pcb") {
          url = await eda.pcb_ManufactureData.getPcbOrderUrl().catch(() => null);
        } else if (mode === "components") {
          url = await eda.pcb_ManufactureData.getComponentsOrderUrl().catch(() => null);
        } else {
          url = await eda.pcb_ManufactureData.getSmtComponentsOrderUrl().catch(() => null);
        }
      } else {
        if (mode === "components") {
          url = await eda.sch_ManufactureData.getComponentsOrderUrl().catch(() => null);
        } else {
          url = await eda.sch_ManufactureData.getSmtComponentsOrderUrl().catch(() => null);
        }
      }
      let opened = false;
      if (openInEda && typeof url === "string" && url.startsWith("http")) {
        try {
          await eda.sys_Window?.open?.(url);
          opened = true;
        } catch {}
      }
      return { ok: Boolean(url), url: typeof url === "string" ? url : null, openedInEda: opened };
    `,
  });

  return {
    ok: Boolean(res.ok && res.value?.ok),
    sessionId,
    mode,
    url: res.value?.url ?? null,
    openedInEda: Boolean(res.value?.openedInEda),
  };
}

export interface LiveSplitScreenResult {
  sessionId: string;
  mode: "split" | "merge";
  splitActive: boolean;
  schematicName?: string;
  pcbName?: string;
}

/**
 * Toggle horizontal split-screen between Schematic and PCB in live JLCEDA Pro (`createSplitScreen` / `mergeAllDocumentFromSplitScreen`).
 */
export async function toggleLiveSplitScreen(options: {
  sessionId?: string;
  mode?: "split" | "merge";
  client?: LcedaCliClient;
} = {}): Promise<LiveSplitScreenResult> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) {
    throw new Error("未检测到可分屏的嘉立创EDA实时窗口");
  }
  const mode = options.mode === "merge" ? "merge" : "split";

  const res = await client.invoke<Omit<LiveSplitScreenResult, "sessionId">>({
    sessionId,
    timeoutMs: 30_000,
    args: { mode },
    code: `
      const { mode } = __CLI__.args;
      if (mode === "merge") {
        await eda.dmt_EditorControl.mergeAllDocumentFromSplitScreen().catch(() => false);
        return { mode: "merge", splitActive: false };
      }
      await eda.dmt_EditorControl.mergeAllDocumentFromSplitScreen().catch(() => false);
      const schs = (await eda.dmt_Schematic.getAllSchematicsInfo().catch(() => [])) || [];
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const schPage = schs[0]?.page?.[0];
      const pcb = boards.find((b) => b.pcb?.uuid)?.pcb;
      if (!schPage?.uuid || !pcb?.uuid) {
        throw new Error("当前工程需要同时具备原理图和 PCB 才能开启左右分屏对照");
      }
      const schTabId = await eda.dmt_EditorControl.openDocument(schPage.uuid);
      if (schTabId) await eda.dmt_EditorControl.waitForDocumentReady(schTabId, 15000).catch(() => false);
      const pcbTabId = await eda.dmt_EditorControl.openDocument(pcb.uuid);
      if (!pcbTabId) throw new Error("无法打开 PCB 文档以创建分屏");
      await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 15000).catch(() => false);

      const splitRes = await eda.dmt_EditorControl.createSplitScreen("horizontal", pcbTabId).catch(() => null);
      return {
        mode: "split",
        splitActive: Boolean(splitRes?.newSplitScreenId),
        schematicName: schPage.name || "P1",
        pcbName: pcb.name || "PCB1",
      };
    `,
  });

  if (!res.ok || !res.value) {
    throw new Error(`分屏控制失败：${res.error?.message ?? JSON.stringify(res.error)}`);
  }
  return { sessionId, ...res.value };
}

export interface LiveRayTracerPreviewResult {
  sessionId: string;
  available: boolean;
  renderMode?: "raytracer" | "webgpu-3d";
  engineInfo?: { engine?: string; fps?: number; ptNum?: number } | null;
  mimeType?: string;
  byteLength?: number;
  base64?: string;
  dataUrl?: string;
  capturedAt: string;
  reason?: string;
}

/**
 * Open JLCEDA PCB 3D Preview, probe RayTracerEngine with a bounded timeout,
 * and seamlessly fall back to live WebGPU 3D raster capture when raytracing is unavailable.
 */
export async function captureLiveRayTracerImage(options: {
  sessionId?: string;
  waitMs?: number;
  client?: LcedaCliClient;
} = {}): Promise<LiveRayTracerPreviewResult> {
  const client = options.client ?? new LcedaCliClient();
  const status = await listLiveEdaSessions(client);
  if (!status.connected) {
    throw new Error(status.error ?? "嘉立创EDA(专业版) 未连接");
  }
  const sessionId = options.sessionId ?? status.preferredUserSessionId ?? status.sessions[0]?.sessionId;
  if (!sessionId) {
    throw new Error("未检测到可渲染的嘉立创EDA实时窗口");
  }
  const waitMs = Math.max(400, Math.min(options.waitMs ?? 1200, 5000));

  const res = await client.invoke<Omit<LiveRayTracerPreviewResult, "sessionId">>({
    sessionId,
    timeoutMs: 35_000,
    args: { waitMs },
    code: `
      const { waitMs } = __CLI__.args;
      const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
      const pcb = boards.find((b) => b.pcb?.uuid)?.pcb;
      if (!pcb?.uuid) {
        return {
          available: false,
          capturedAt: new Date().toISOString(),
          reason: "当前工程暂无 PCB 文档，无法执行 3D 渲染预览",
        };
      }

      const pcbTabId = await eda.dmt_EditorControl.openDocument(pcb.uuid).catch(() => null);
      if (!pcbTabId) {
        return {
          available: false,
          capturedAt: new Date().toISOString(),
          reason: "无法打开 PCB 文档以启动 3D 预览",
        };
      }
      await eda.dmt_EditorControl.waitForDocumentReady(pcbTabId, 15000).catch(() => false);

      const previewTabId = await eda.dmt_EditorControl.openPcb3DPreview(pcbTabId).catch(() => null);
      if (!previewTabId || typeof previewTabId !== "string") {
        return {
          available: false,
          capturedAt: new Date().toISOString(),
          reason: "无法打开 PCB 3D 预览标签页（请确认客户端版本支持 openPcb3DPreview）",
        };
      }
      await eda.dmt_EditorControl.waitForDocumentReady(previewTabId, 15000).catch(() => false);
      await new Promise((r) => setTimeout(r, waitMs));

      const engineInfo = await eda.pcb_3DPreview?.getEngineInfo?.().catch(() => null);

      async function encodeBlob(blob) {
        if (!blob || typeof blob.arrayBuffer !== "function" || !blob.size) return null;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.length === 0) return null;
        let bin = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const mimeType = blob.type || "image/png";
        const base64 = btoa(bin);
        return {
          mimeType,
          byteLength: bytes.length,
          base64,
          dataUrl: "data:" + mimeType + ";base64," + base64,
        };
      }

      // 1. Try photorealistic RayTracer with bounded race so unavailable/headless never hangs
      const rtInit = await Promise.race([
        eda.pcb_RayTracerEngine?.init?.()
          .then((v) => ({ ok: v !== undefined }))
          .catch(() => ({ ok: false })) ?? Promise.resolve({ ok: false }),
        new Promise((r) => setTimeout(() => r({ ok: false, timeout: true }), 4000)),
      ]);
      if (rtInit && rtInit.ok) {
        await new Promise((r) => setTimeout(r, Math.min(waitMs, 1500)));
        const rtBlob = await Promise.race([
          eda.pcb_RayTracerEngine?.exportImage?.().catch(() => null) ?? Promise.resolve(null),
          new Promise((r) => setTimeout(() => r(null), 4000)),
        ]);
        const encodedRt = await encodeBlob(rtBlob);
        if (encodedRt) {
          return {
            available: true,
            renderMode: "raytracer",
            engineInfo,
            ...encodedRt,
            capturedAt: new Date().toISOString(),
          };
        }
      }

      // 2. Fallback to live WebGPU 3D preview capture
      const rasterBlob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(previewTabId).catch(() => null);
      const encodedRaster = await encodeBlob(rasterBlob);
      if (encodedRaster) {
        return {
          available: true,
          renderMode: "webgpu-3d",
          engineInfo,
          ...encodedRaster,
          capturedAt: new Date().toISOString(),
        };
      }

      return {
        available: false,
        engineInfo,
        capturedAt: new Date().toISOString(),
        reason: "3D 预览首帧尚未就绪，请稍后重试",
      };
    `,
  });

  if (!res.ok || !res.value) {
    return {
      sessionId,
      available: false,
      capturedAt: new Date().toISOString(),
      reason: res.error?.message ?? "3D 实体预览导出失败",
    };
  }
  return { sessionId, ...res.value };
}
