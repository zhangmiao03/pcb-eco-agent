import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import {
  detectDiscontinued,
  normalizeFootprintCode,
  normalizePartClass,
  parseElectricalSpecs,
  parsePassiveSpec,
  type BomPartRecord,
  type DfmBoardOutlineBbox,
  type DfmComponentBox,
  type DfmPadRect,
  type DfmTraceSegment,
  type DfmViaPoint,
  type PcbDfmGeometryInput,
} from "@pcb-eco/core";
import type { ParsedEprj3Project, PcbComponentPlacement } from "./eprj3-reader.js";

const MIL_TO_MM = 0.0254;
const COPPER_LAYER_TYPES = new Set(["TOP", "BOTTOM", "INNER", "SIGNAL", "PLANE"]);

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

/**
 * Accumulate bounding coordinates from an EasyEDA `POLY.path` DSL array
 * (`["R", x, y, w, h, ...]`, `["CIRCLE", cx, cy, r]`, or sequential `[x, y, "L", x, y, ...]`).
 */
export function accumulatePolyPathBounds(
  bbox: { minX: number; minY: number; maxX: number; maxY: number },
  path: unknown,
): void {
  if (!Array.isArray(path) || path.length === 0) return;
  const head = typeof path[0] === "string" ? path[0].toUpperCase() : "";

  if (head === "R" && path.length >= 5) {
    const x = Number(path[1]);
    const y = Number(path[2]);
    const w = Number(path[3]);
    const h = Number(path[4]);
    updateBounds(bbox, x, y);
    updateBounds(bbox, x + w, y - h);
    return;
  }

  if (head === "CIRCLE" && path.length >= 4) {
    const cx = Number(path[1]);
    const cy = Number(path[2]);
    const r = Math.abs(Number(path[3]));
    if (Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(r)) {
      updateBounds(bbox, cx - r, cy - r);
      updateBounds(bbox, cx + r, cy + r);
    }
    return;
  }

  let i = 0;
  while (i < path.length) {
    const tok = path[i];
    if (typeof tok === "string") {
      const cmd = tok.toUpperCase();
      i += 1;
      if ((cmd === "ARC" || cmd === "CARC") && i + 2 < path.length && typeof path[i] === "number") {
        i += 1;
      }
      continue;
    }
    if (typeof tok === "number" && i + 1 < path.length && typeof path[i + 1] === "number") {
      updateBounds(bbox, tok, path[i + 1] as number);
      i += 2;
      continue;
    }
    i += 1;
  }
}

function decodeEprj2DataStr(dataStr: string): string {
  if (dataStr.startsWith("base64")) {
    const compressed = Buffer.from(dataStr.slice(6), "base64");
    return gunzipSync(compressed).toString("utf8");
  }
  return dataStr;
}

function resolveTemplateValue(raw: string | undefined, attrs: Record<string, string>, fallback: string): string {
  if (!raw) return fallback;
  const m = raw.match(/^=\{(.+)\}$/);
  if (m) {
    const resolved = attrs[m[1]];
    if (resolved && !resolved.startsWith("={")) return resolved;
    return fallback;
  }
  return raw;
}

function rotatePoint(x: number, y: number, angleDeg: number): { rx: number; ry: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { rx: x * cos - y * sin, ry: x * sin + y * cos };
}

function isNonBomDesignator(designator: string): boolean {
  const d = designator.trim().toUpperCase();
  if (!d) return true;
  if (/^(GND|VCC|VDD|VSS|VBUS|\+\d|\-\d|NET|PWR|FLAG)/.test(d)) return true;
  return false;
}

function loadDeviceAttributesMap(db: DatabaseSync): {
  titles: Map<string, string>;
  attrs: Map<string, Record<string, string>>;
} {
  const titles = new Map<string, string>();
  const attrs = new Map<string, Record<string, string>>();

  try {
    const devRows = db.prepare("SELECT uuid, title, display_title FROM devices").all() as Array<{
      uuid: string;
      title: string;
      display_title: string;
    }>;
    for (const r of devRows) {
      titles.set(r.uuid, r.display_title || r.title || "");
    }
  } catch {
    // devices table may be empty
  }

  try {
    const attrRows = db.prepare("SELECT device_uuid, key, value FROM attributes").all() as Array<{
      device_uuid: string;
      key: string;
      value: string;
    }>;
    for (const r of attrRows) {
      const bag = attrs.get(r.device_uuid) ?? {};
      bag[r.key] = r.value;
      attrs.set(r.device_uuid, bag);
    }
  } catch {
    // attributes table may be empty
  }

  return { titles, attrs };
}

function parseV2ArrayLines(raw: string): unknown[][] {
  const out: unknown[][] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("[")) continue;
    try {
      const arr = JSON.parse(trimmed) as unknown;
      if (Array.isArray(arr) && arr.length > 0) out.push(arr);
    } catch {
      // skip malformed line
    }
  }
  return out;
}

/**
 * Parse an EasyEDA Pro `.eprj2` SQLite archive into the unified `ParsedEprj3Project` model.
 */
export function readEprj2Project(filePath: string): ParsedEprj3Project {
  const abs = resolve(filePath);
  const db = new DatabaseSync(abs, { readOnly: true });
  try {
    const { titles: devTitles, attrs: devAttrs } = loadDeviceAttributesMap(db);
    const docs = db
      .prepare("SELECT uuid, title, display_title, docType, dataStr, sheet_id FROM documents ORDER BY docType ASC, sheet_id ASC")
      .all() as Array<{
        uuid: string;
        title: string;
        display_title: string;
        docType: number;
        dataStr: string;
        sheet_id: number;
      }>;

    const bomParts: BomPartRecord[] = [];
    const seenDesignators = new Set<string>();
    const schematicFiles: string[] = [];
    const pcbFiles: string[] = [];
    const pcbPlacements: PcbComponentPlacement[] = [];

    for (const doc of docs) {
      const raw = decodeEprj2DataStr(doc.dataStr);
      const rows = parseV2ArrayLines(raw);

      if (doc.docType === 1) {
        const pageName = doc.display_title || doc.title || `sheet-${doc.sheet_id}`;
        schematicFiles.push(`${abs}#sch:${pageName}`);
        const comps: Array<{ id: string }> = [];
        const attrsByParent = new Map<string, Record<string, string>>();

        for (const arr of rows) {
          if (arr[0] === "COMPONENT" && typeof arr[1] === "string") {
            comps.push({ id: arr[1] });
          } else if (arr[0] === "ATTR" && typeof arr[2] === "string" && typeof arr[3] === "string") {
            const val = arr[4];
            if (val === null || val === undefined) continue;
            const bag = attrsByParent.get(arr[2]) ?? {};
            bag[arr[3]] = String(val);
            attrsByParent.set(arr[2], bag);
          }
        }

        for (const c of comps) {
          const compAttrs = attrsByParent.get(c.id) ?? {};
          const devUuid = compAttrs["Device"];
          const devBag = devUuid ? devAttrs.get(devUuid) : undefined;
          const merged: Record<string, string> = {};
          if (devBag) {
            for (const [k, v] of Object.entries(devBag)) {
              if (v !== undefined && v !== null) merged[k] = String(v);
            }
          }
          for (const [k, v] of Object.entries(compAttrs)) {
            if (v !== undefined && v !== null) merged[k] = String(v);
          }

          const designator = (merged["Designator"] ?? "").trim();
          if (!designator || isNonBomDesignator(designator)) continue;

          // Multi-unit schematic symbols share the same designator across units
          if (seenDesignators.has(designator)) continue;
          seenDesignators.add(designator);

          const addIntoBomRaw = (merged["Add into BOM"] ?? "yes").toLowerCase();
          const addIntoBom = addIntoBomRaw !== "no" && addIntoBomRaw !== "false" && addIntoBomRaw !== "0";

          const devTitle = devUuid ? devTitles.get(devUuid) : undefined;
          const fallbackName = devTitle || merged["Manufacturer Part"] || designator;
          const resolvedName = resolveTemplateValue(merged["Name"], merged, fallbackName);
          const rawFp = merged["Supplier Footprint"] || merged["Footprint"];
          const footprint = normalizeFootprintCode(rawFp) ?? rawFp;
          const lcscId = merged["Supplier Part"]?.trim() || undefined;
          const partClass = normalizePartClass(merged["JLCPCB Part Class"]);
          const valueText = merged["Value"]?.trim() || undefined;

          bomParts.push({
            designator,
            primitiveId: c.id,
            schematicName: "Schematic1",
            pageName,
            name: resolvedName,
            manufacturer: merged["Manufacturer"]?.trim() || undefined,
            manufacturerPart: merged["Manufacturer Part"]?.trim() || undefined,
            lcscId,
            footprint,
            partClass,
            datasheetUrl: merged["Datasheet"]?.trim() || undefined,
            valueText,
            passive: parsePassiveSpec(designator, merged),
            discontinued: detectDiscontinued(merged, merged["Description"]),
            specs: parseElectricalSpecs(merged),
            addIntoBom,
            rawProperties: merged,
          });
        }
      } else if (doc.docType === 3) {
        const pcbLabel = `${basename(abs)}#pcb:${doc.display_title || doc.title || "PCB1"}`;
        pcbFiles.push(pcbLabel);

        let curDocType = "";
        const attrsByParent = new Map<string, Record<string, string>>();
        const rawComps: Array<{
          id: string;
          layerId: number;
          x: number;
          y: number;
          angle: number;
          inline: Record<string, unknown>;
          locked: boolean;
        }> = [];

        for (const arr of rows) {
          if (arr[0] === "DOCTYPE") {
            curDocType = String(arr[1] ?? "");
            continue;
          }
          if (curDocType !== "PCB") continue;

          if (arr[0] === "COMPONENT" && typeof arr[1] === "string") {
            rawComps.push({
              id: arr[1],
              layerId: Number(arr[3] ?? 1),
              x: Number(arr[4] ?? 0),
              y: Number(arr[5] ?? 0),
              angle: Number(arr[6] ?? 0),
              inline: (arr[7] && typeof arr[7] === "object" ? (arr[7] as Record<string, unknown>) : {}) ?? {},
              locked: Boolean(arr[8]),
            });
          } else if (arr[0] === "ATTR" && typeof arr[3] === "string" && typeof arr[7] === "string") {
            const val = arr[8];
            if (val === null || val === undefined) continue;
            const bag = attrsByParent.get(arr[3]) ?? {};
            bag[arr[7]] = String(val);
            attrsByParent.set(arr[3], bag);
          }
        }

        for (const c of rawComps) {
          const bag = attrsByParent.get(c.id) ?? {};
          const designator = (bag["Designator"] ?? String(c.inline["Designator"] ?? "")).trim();
          if (!designator) continue;
          pcbPlacements.push({
            primitiveId: c.id,
            designator,
            uniqueId: bag["Unique ID"] ?? (typeof c.inline["Unique ID"] === "string" ? c.inline["Unique ID"] : undefined),
            x: c.x,
            y: c.y,
            angle: c.angle,
            layerId: c.layerId || 1,
            locked: c.locked,
            pcbFile: pcbLabel,
          });
        }
      }
    }

    const digest = createHash("sha256").update(readFileSync(abs)).digest("hex");
    return {
      projectDir: dirname(abs),
      manifestPath: abs,
      schematicFiles,
      pcbFiles,
      bomParts,
      pcbPlacements,
      fileHashes: { [basename(abs)]: digest },
    };
  } finally {
    db.close();
  }
}

/**
 * Extract structured PCB DFM manufacturing geometry from an `.eprj2` SQLite file.
 */
export function extractPcbDfmGeometryFromEprj2(filePath: string): PcbDfmGeometryInput {
  const abs = resolve(filePath);
  const db = new DatabaseSync(abs, { readOnly: true });
  try {
    const pcbDoc = db
      .prepare("SELECT title, display_title, dataStr FROM documents WHERE docType = 3 LIMIT 1")
      .get() as { title: string; display_title: string; dataStr: string } | undefined;

    if (!pcbDoc) {
      throw new Error(`No PCB document (docType=3) found in ${abs}`);
    }

    const raw = decodeEprj2DataStr(pcbDoc.dataStr);
    const rows = parseV2ArrayLines(raw);

    const footprintPads = new Map<
      string,
      Array<{ xMil: number; yMil: number; widthMil: number; heightMil: number; holeMil: number }>
    >();

    let curDocType = "";
    let curFpUuid = "";
    let copperLayerCount = 0;
    let totalThicknessMil = 0;
    const outlineBbox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const traces: DfmTraceSegment[] = [];
    const vias: DfmViaPoint[] = [];
    const pads: DfmPadRect[] = [];
    const components: DfmComponentBox[] = [];
    const silkHeightsMil: number[] = [];
    const attrsByParent = new Map<string, Record<string, string>>();
    const rawComps: Array<{
      id: string;
      layerId: number;
      x: number;
      y: number;
      angle: number;
      inline: Record<string, unknown>;
    }> = [];

    for (const arr of rows) {
      if (arr[0] === "DOCTYPE") {
        curDocType = String(arr[1] ?? "");
        curFpUuid = "";
        continue;
      }
      if (arr[0] === "HEAD" && curDocType === "FOOTPRINT" && arr[1] && typeof arr[1] === "object") {
        curFpUuid = String((arr[1] as { uuid?: string }).uuid ?? "");
        continue;
      }

      if (curDocType === "FOOTPRINT" && curFpUuid && arr[0] === "PAD") {
        const holeArr = Array.isArray(arr[9]) ? arr[9] : [];
        const shapeArr = Array.isArray(arr[10]) ? arr[10] : [];
        const list = footprintPads.get(curFpUuid) ?? [];
        list.push({
          xMil: Number(arr[6] ?? 0),
          yMil: Number(arr[7] ?? 0),
          holeMil: Number(holeArr[1] ?? 0),
          widthMil: Number(shapeArr[1] ?? 0),
          heightMil: Number(shapeArr[2] ?? shapeArr[1] ?? 0),
        });
        footprintPads.set(curFpUuid, list);
        continue;
      }

      if (curDocType !== "PCB") continue;

      if (arr[0] === "LAYER") {
        const layerType = String(arr[2] ?? "");
        const flags = Number(arr[4] ?? 0);
        if (COPPER_LAYER_TYPES.has(layerType) && (flags & 1) !== 0) {
          copperLayerCount += 1;
        }
      } else if (arr[0] === "LAYER_PHYS") {
        totalThicknessMil += Number(arr[3] ?? 0);
      } else if (arr[0] === "LINE") {
        const layerId = Number(arr[4] ?? 0);
        if (layerId === 11) {
          updateBounds(outlineBbox, Number(arr[5]), Number(arr[6]));
          updateBounds(outlineBbox, Number(arr[7]), Number(arr[8]));
        } else if ([1, 2, 15, 16, 17, 18].includes(layerId)) {
          traces.push({
            layerId,
            widthMil: Number(arr[9] ?? 0),
            netName: typeof arr[3] === "string" ? arr[3] : undefined,
          });
        }
      } else if (arr[0] === "POLY") {
        const layerId = Number(arr[4] ?? 0);
        if (layerId === 11) {
          accumulatePolyPathBounds(outlineBbox, arr[6]);
        }
      } else if (arr[0] === "VIA") {
        vias.push({
          xMil: Number(arr[5] ?? 0),
          yMil: Number(arr[6] ?? 0),
          drillMil: Number(arr[7] ?? 12),
          outerMil: Number(arr[8] ?? 24),
          netName: typeof arr[3] === "string" ? arr[3] : undefined,
        });
      } else if (arr[0] === "STRING") {
        const layerId = Number(arr[3] ?? 0);
        if (layerId === 3 || layerId === 4) {
          const h = Number(arr[8] ?? 0);
          if (h > 0) silkHeightsMil.push(h);
        }
      } else if (arr[0] === "ATTR" && typeof arr[3] === "string" && typeof arr[7] === "string") {
        const val = arr[8];
        if (val === null || val === undefined) continue;
        const bag = attrsByParent.get(arr[3]) ?? {};
        bag[arr[7]] = String(val);
        attrsByParent.set(arr[3], bag);
      } else if (arr[0] === "COMPONENT" && typeof arr[1] === "string") {
        rawComps.push({
          id: arr[1],
          layerId: Number(arr[3] ?? 1),
          x: Number(arr[4] ?? 0),
          y: Number(arr[5] ?? 0),
          angle: Number(arr[6] ?? 0),
          inline: (arr[7] && typeof arr[7] === "object" ? (arr[7] as Record<string, unknown>) : {}) ?? {},
        });
      }
    }

    for (const comp of rawComps) {
      const pAttrs = attrsByParent.get(comp.id) ?? {};
      const designator = (pAttrs["Designator"] ?? String(comp.inline["Designator"] ?? "")).trim();
      if (!designator) continue;

      components.push({
        designator,
        layerId: comp.layerId || 1,
        xMil: comp.x,
        yMil: comp.y,
      });

      const fpUuid = pAttrs["Footprint"];
      const fpPadList = fpUuid ? footprintPads.get(fpUuid) : undefined;
      if (fpPadList) {
        for (const pad of fpPadList) {
          const { rx, ry } = rotatePoint(pad.xMil, pad.yMil, comp.angle);
          const swap = Math.abs(Math.round(comp.angle) % 180) === 90;
          pads.push({
            designator,
            layerId: comp.layerId || 1,
            xMil: comp.x + rx,
            yMil: comp.y + ry,
            widthMil: swap ? pad.heightMil : pad.widthMil,
            heightMil: swap ? pad.widthMil : pad.heightMil,
            holeMil: pad.holeMil,
          });
        }
      }
    }

    let outline: DfmBoardOutlineBbox | undefined;
    if (
      Number.isFinite(outlineBbox.minX) &&
      outlineBbox.maxX > outlineBbox.minX &&
      outlineBbox.maxY > outlineBbox.minY
    ) {
      outline = {
        minXMil: outlineBbox.minX,
        minYMil: outlineBbox.minY,
        maxXMil: outlineBbox.maxX,
        maxYMil: outlineBbox.maxY,
        widthMm: (outlineBbox.maxX - outlineBbox.minX) * MIL_TO_MM,
        heightMm: (outlineBbox.maxY - outlineBbox.minY) * MIL_TO_MM,
      };
    }

    const boardThicknessMm =
      totalThicknessMil > 10 ? Math.round(totalThicknessMil * MIL_TO_MM * 100) / 100 : undefined;

    return {
      projectPath: abs,
      pcbName: pcbDoc.display_title || pcbDoc.title || basename(abs, ".eprj2"),
      copperLayerCount: Math.max(copperLayerCount, 2),
      boardThicknessMm,
      outline,
      traces,
      vias,
      pads,
      components,
      silkHeightsMil,
    };
  } finally {
    db.close();
  }
}
