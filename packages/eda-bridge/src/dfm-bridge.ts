import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  auditPcbDfm,
  type DfmAuditReport,
  type DfmBoardOutlineBbox,
  type DfmComponentBox,
  type DfmPadRect,
  type DfmTraceSegment,
  type DfmViaPoint,
  type PcbDfmGeometryInput,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { accumulatePolyPathBounds, extractPcbDfmGeometryFromEprj2 } from "./eprj2-reader.js";
import { parseEdaDocStream, resolveEprj3Directory, type EdaDocRecord } from "./eprj3-reader.js";
import { inspectLiveGuiSession, parseLiveEdaSessionId } from "./live-gui-bridge.js";

const MIL_TO_MM = 0.0254;

/**
 * Deduplicate append-only `.epcb2` stream records by `header.id`, keeping the
 * latest active state and discarding empty `{}` tombstone records.
 */
export function dedupeLatestPcbRecords(records: EdaDocRecord[]): EdaDocRecord[] {
  const latestByKey = new Map<string, EdaDocRecord | null>();
  for (const r of records) {
    const key = `${r.header.type}::${r.header.id ?? Math.random()}`;
    const hasKeys = r.payload && Object.keys(r.payload).length > 0;
    latestByKey.set(key, hasKeys ? r : null);
  }
  return [...latestByKey.values()].filter((r): r is EdaDocRecord => r !== null);
}

function updateBounds(
  bbox: { minX: number; minY: number; maxX: number; maxY: number },
  x: number,
  y: number,
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  bbox.minX = Math.min(bbox.minX, x);
  bbox.minY = Math.min(bbox.minY, y);
  bbox.maxX = Math.max(bbox.maxX, x);
  bbox.maxY = Math.max(bbox.maxY, y);
}

function rotatePoint(x: number, y: number, angleDeg: number): { rx: number; ry: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    rx: x * cos - y * sin,
    ry: x * sin + y * cos,
  };
}

/**
 * Extract structured PCB manufacturing geometry from a local `.eprj3` directory or `.eprj2` SQLite file.
 */
export function extractPcbDfmGeometryFromEprj3(inputPath: string): PcbDfmGeometryInput {
  const abs = resolve(inputPath);
  if (abs.toLowerCase().endsWith(".eprj2")) {
    return extractPcbDfmGeometryFromEprj2(abs);
  }
  const { projectDir } = resolveEprj3Directory(inputPath);
  const pcbFilePath = findFirstPcbFile(projectDir);
  const docs = parseEdaDocStream(pcbFilePath);

  // Map embedded FOOTPRINT PADs by footprint uuid
  const footprintPads = new Map<
    string,
    Array<{ xMil: number; yMil: number; widthMil: number; heightMil: number; holeMil: number }>
  >();
  for (const doc of docs) {
    if (doc.docType !== "FOOTPRINT" || !doc.uuid) continue;
    const deduped = dedupeLatestPcbRecords(doc.records);
    const pads = deduped
      .filter((r) => r.header.type === "PAD")
      .map((r) => {
        const def = (r.payload.defaultPad as { width?: number; height?: number } | undefined) ?? {};
        const hole = (r.payload.hole as { width?: number; height?: number } | undefined) ?? {};
        return {
          xMil: Number(r.payload.centerX ?? 0),
          yMil: Number(r.payload.centerY ?? 0),
          widthMil: Number(def.width ?? 0),
          heightMil: Number(def.height ?? 0),
          holeMil: Number(hole.width ?? 0),
        };
      });
    footprintPads.set(doc.uuid, pads);
  }

  const pcbDoc = docs.find((d) => d.docType === "PCB");
  if (!pcbDoc) {
    throw new Error(`No PCB document section found in ${projectDir}`);
  }

  const activeRecords = dedupeLatestPcbRecords(pcbDoc.records);
  const layers = activeRecords.filter((r) => r.header.type === "LAYER");
  const copperLayers = layers.filter(
    (l) =>
      l.payload.use === true &&
      ["TOP", "BOTTOM", "INNER", "SIGNAL", "PLANE"].includes(String(l.payload.layerType ?? "")),
  );
  const copperLayerCount = Math.max(copperLayers.length, 2);

  // Sum LAYER_PHYS thicknesses (mil -> mm)
  const physRecords = activeRecords.filter((r) => r.header.type === "LAYER_PHYS");
  const totalThicknessMil = physRecords.reduce((sum, p) => sum + Number(p.payload.thickness ?? 0), 0);
  const boardThicknessMm =
    totalThicknessMil > 10 ? Math.round(totalThicknessMil * MIL_TO_MM * 100) / 100 : undefined;

  const outlineBbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const traces: DfmTraceSegment[] = [];
  const vias: DfmViaPoint[] = [];
  const pads: DfmPadRect[] = [];
  const components: DfmComponentBox[] = [];
  const silkHeightsMil: number[] = [];

  const attrsByParent = new Map<string, Record<string, string>>();
  for (const r of activeRecords) {
    if (r.header.type !== "ATTR") continue;
    const pid = typeof r.payload.parentId === "string" ? r.payload.parentId : "";
    const k = typeof r.payload.key === "string" ? r.payload.key : "";
    if (!pid || !k || r.payload.value == null) continue;
    const bag = attrsByParent.get(pid) ?? {};
    bag[k] = String(r.payload.value);
    attrsByParent.set(pid, bag);
  }

  for (const r of activeRecords) {
    const t = r.header.type;
    const p = r.payload;
    const layerId = Number(p.layerId ?? 0);

    if (t === "LINE") {
      if (layerId === 11) {
        updateBounds(outlineBbox, Number(p.startX), Number(p.startY));
        updateBounds(outlineBbox, Number(p.endX), Number(p.endY));
      } else if ([1, 2, 15, 16, 17, 18].includes(layerId)) {
        traces.push({
          layerId,
          widthMil: Number(p.width ?? 0),
          netName: typeof p.netName === "string" ? p.netName : undefined,
        });
      }
    } else if (t === "ARC" && layerId === 11) {
      updateBounds(outlineBbox, Number(p.startX), Number(p.startY));
      updateBounds(outlineBbox, Number(p.endX), Number(p.endY));
    } else if (t === "POLY" && layerId === 11) {
      accumulatePolyPathBounds(outlineBbox, p.path);
      const pts = Array.isArray(p.points) ? p.points : [];
      for (const pt of pts) {
        if (Array.isArray(pt) && pt.length >= 2) {
          updateBounds(outlineBbox, Number(pt[0]), Number(pt[1]));
        } else if (pt && typeof pt === "object") {
          const obj = pt as { x?: number; y?: number };
          if (obj.x !== undefined && obj.y !== undefined) updateBounds(outlineBbox, Number(obj.x), Number(obj.y));
        }
      }
    } else if (t === "VIA") {
      vias.push({
        xMil: Number(p.x ?? p.centerX ?? 0),
        yMil: Number(p.y ?? p.centerY ?? 0),
        drillMil: Number(p.holeDiameter ?? p.drillWidth ?? p.innerDiameter ?? 12),
        outerMil: Number(p.viaDiameter ?? p.diameter ?? p.outerDiameter ?? 24),
        netName: typeof p.netName === "string" ? p.netName : undefined,
      });
    } else if (t === "STRING") {
      if ([3, 4].includes(layerId)) {
        const h = Number(p.fontSize ?? p.height ?? 0);
        if (h > 0) silkHeightsMil.push(h);
      }
    } else if (t === "COMPONENT") {
      const pid = r.header.id ?? "";
      const pAttrs = attrsByParent.get(pid) ?? {};
      const inline = (p.attrs as Record<string, string> | undefined) ?? {};
      const designator = (pAttrs["Designator"] ?? inline["Designator"] ?? "").trim();
      if (!designator) continue;

      const cx = Number(p.x ?? 0);
      const cy = Number(p.y ?? 0);
      const angle = Number(p.angle ?? 0);
      components.push({
        designator,
        layerId: layerId || 1,
        xMil: cx,
        yMil: cy,
      });

      let fpUuid: string | undefined = pAttrs["Footprint"] ?? inline["Footprint"];
      if (!fpUuid && inline["DeviceName"]) {
        try {
          const parsedDev = JSON.parse(inline["DeviceName"]) as { uuid?: string; footprintUuid?: string };
          fpUuid = parsedDev.footprintUuid;
        } catch {
          // ignore
        }
      }
      const fpPadList = fpUuid ? footprintPads.get(fpUuid) : undefined;
      if (fpPadList) {
        for (const pad of fpPadList) {
          const { rx, ry } = rotatePoint(pad.xMil, pad.yMil, angle);
          const swap = Math.abs(Math.round(angle) % 180) === 90;
          pads.push({
            designator,
            layerId: layerId || 1,
            xMil: cx + rx,
            yMil: cy + ry,
            widthMil: swap ? pad.heightMil : pad.widthMil,
            heightMil: swap ? pad.widthMil : pad.heightMil,
            holeMil: pad.holeMil,
          });
        }
      }
    }
  }

  let outline: DfmBoardOutlineBbox | undefined;
  if (Number.isFinite(outlineBbox.minX) && outlineBbox.maxX > outlineBbox.minX && outlineBbox.maxY > outlineBbox.minY) {
    outline = {
      minXMil: outlineBbox.minX,
      minYMil: outlineBbox.minY,
      maxXMil: outlineBbox.maxX,
      maxYMil: outlineBbox.maxY,
      widthMm: (outlineBbox.maxX - outlineBbox.minX) * MIL_TO_MM,
      heightMm: (outlineBbox.maxY - outlineBbox.minY) * MIL_TO_MM,
    };
  }

  return {
    projectPath: projectDir,
    pcbName: basename(pcbFilePath, ".epcb2") || "PCB1",
    copperLayerCount,
    boardThicknessMm,
    outline,
    traces,
    vias,
    pads,
    components,
    silkHeightsMil,
  };
}

function findFirstPcbFile(projectDir: string): string {
  const queue = [projectDir];
  while (queue.length > 0) {
    const dir = queue.shift()!;
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (entry.toLowerCase().endsWith(".epcb2")) return full;
      if (statSync(full).isDirectory()) queue.push(full);
    }
  }
  throw new Error(`No .epcb2 file found under ${projectDir}`);
}

export async function auditProjectDfm(options: {
  projectPath?: string;
  liveSessionId?: string;
  useLiveEda?: boolean;
  client?: LcedaCliClient;
}): Promise<DfmAuditReport> {
  const uriSid = parseLiveEdaSessionId(options.projectPath);
  const sid = options.liveSessionId?.trim() || uriSid;

  if (options.useLiveEda || sid) {
    const client = options.client ?? new LcedaCliClient();
    const snap = await inspectLiveGuiSession({
      sessionId: sid,
      includePcb: true,
      capturePreview: false,
      liveDeviceLookup: false,
      client,
    });
    if (snap.localProjectDir && existsSync(snap.localProjectDir)) {
      const geo = extractPcbDfmGeometryFromEprj3(snap.localProjectDir);
      geo.ratlinesCount = snap.ratlinesCount;
      return auditPcbDfm(geo);
    }

    const pcbGeo = await client.invoke<{
      traces: DfmTraceSegment[];
      vias: DfmViaPoint[];
      ratlinesCount: number;
    }>({
      sessionId: snap.sessionId,
      timeoutMs: 30_000,
      code: `
        const boards = await eda.dmt_Board.getAllBoardsInfo().catch(() => []);
        const pcbUuid = boards?.[0]?.pcb?.uuid;
        const prev = await eda.dmt_SelectControl.getCurrentDocumentInfo().catch(() => null);
        let tabId = prev?.uuid === pcbUuid ? prev?.tabId : null;
        if (!tabId && pcbUuid) {
          tabId = await eda.dmt_EditorControl.openDocument(pcbUuid).catch(() => null);
          if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 15000).catch(() => false);
        }
        const rawLines = (await eda.pcb_PrimitiveLine.getAll().catch(() => [])) || [];
        const traces = [];
        for (const l of rawLines) {
          const lid = Number((await l.getState_Layer?.()) ?? 1);
          if (![1, 2, 15, 16, 17, 18].includes(lid)) continue;
          const w = Number((await l.getState_LineWidth?.()) ?? 0);
          if (w > 0) traces.push({ layerId: lid, widthMil: w });
        }
        const rawVias = (await eda.pcb_PrimitiveVia.getAll().catch(() => [])) || [];
        const vias = [];
        for (const v of rawVias) {
          vias.push({
            xMil: Number((await v.getState_X?.()) ?? 0),
            yMil: Number((await v.getState_Y?.()) ?? 0),
            drillMil: Number((await v.getState_HoleDiameter?.()) ?? 12),
            outerMil: Number((await v.getState_Diameter?.()) ?? 24),
          });
        }
        if (prev?.tabId && tabId && prev.tabId !== tabId) {
          await eda.dmt_EditorControl.activateDocument(prev.tabId).catch(() => false);
        }
        return { traces, vias, ratlinesCount: 0 };
      `,
    });

    return auditPcbDfm({
      projectPath: `live-eda://${snap.sessionId}/${snap.friendlyName}`,
      pcbName: snap.boards[0]?.pcb?.name ?? "PCB1",
      copperLayerCount: 2,
      traces: pcbGeo.ok && pcbGeo.value ? pcbGeo.value.traces : [],
      vias: pcbGeo.ok && pcbGeo.value ? pcbGeo.value.vias : [],
      pads: [],
      components: snap.pcbPlacements.map((p) => ({
        designator: p.designator,
        layerId: p.layerId,
        xMil: p.x,
        yMil: p.y,
      })),
      silkHeightsMil: [],
      ratlinesCount: snap.ratlinesCount,
    });
  }

  if (!options.projectPath) {
    throw new Error("auditProjectDfm requires projectPath unless useLiveEda or liveSessionId is provided");
  }
  const geo = extractPcbDfmGeometryFromEprj3(options.projectPath);
  return auditPcbDfm(geo);
}
