import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  detectDiscontinued,
  normalizeFootprintCode,
  normalizePartClass,
  parseElectricalSpecs,
  parsePassiveSpec,
  type BomPartRecord,
} from "@pcb-eco/core";

import { readEprj2Project } from "./eprj2-reader.js";

export interface EdaDocRecord {
  header: { type: string; id?: string; ticket?: number };
  payload: Record<string, unknown>;
}

export interface EdaSubDocument {
  docType: string;
  uuid?: string;
  head: Record<string, unknown>;
  records: EdaDocRecord[];
}

export interface PcbComponentPlacement {
  primitiveId: string;
  designator: string;
  uniqueId?: string;
  x: number;
  y: number;
  angle: number;
  layerId: number;
  locked: boolean;
  pcbFile: string;
}

export interface ParsedEprj3Project {
  projectDir: string;
  manifestPath?: string;
  schematicFiles: string[];
  pcbFiles: string[];
  bomParts: BomPartRecord[];
  pcbPlacements: PcbComponentPlacement[];
  fileHashes: Record<string, string>;
}

export function parseEdaDocStream(filePath: string): EdaSubDocument[] {
  const content = readFileSync(filePath, "utf8");
  const docs: EdaSubDocument[] = [];
  let current: EdaSubDocument | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const sepIdx = line.indexOf("||");
    if (sepIdx === -1) continue;
    const headerStr = line.slice(0, sepIdx);
    let payloadStr = line.slice(sepIdx + 2);
    if (payloadStr.endsWith("|")) {
      payloadStr = payloadStr.slice(0, -1);
    }

    const header = JSON.parse(headerStr) as { type: string; id?: string; ticket?: number };
    const payload = payloadStr ? (JSON.parse(payloadStr) as Record<string, unknown>) : {};

    if (header.type === "DOCHEAD") {
      current = {
        docType: String(payload.docType ?? ""),
        uuid: typeof payload.uuid === "string" ? payload.uuid : undefined,
        head: payload,
        records: [],
      };
      docs.push(current);
    } else if (current) {
      current.records.push({ header, payload });
    }
  }
  return docs;
}

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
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

export function resolveEprj3Directory(inputPath: string): { projectDir: string; manifestPath?: string } {
  const abs = resolve(inputPath);
  if (!existsSync(abs)) {
    throw new Error(`Project path does not exist: ${abs}`);
  }
  const st = statSync(abs);
  if (st.isFile() && (abs.endsWith(".eprj3") || abs.toLowerCase().endsWith(".eprj2"))) {
    return { projectDir: dirname(abs), manifestPath: abs };
  }
  if (st.isDirectory()) {
    const manifest = readdirSync(abs).find((f) => f.endsWith(".eprj3"));
    return {
      projectDir: abs,
      manifestPath: manifest ? join(abs, manifest) : undefined,
    };
  }
  throw new Error(`Expected .eprj3 directory or manifest file, got: ${abs}`);
}

export function computeDirectoryHashes(dir: string): Record<string, string> {
  if (statSync(dir).isFile()) {
    return { [basename(dir)]: createHash("sha256").update(readFileSync(dir)).digest("hex") };
  }
  const files = walkFiles(dir).sort();
  const hashes: Record<string, string> = {};
  for (const f of files) {
    const rel = relative(dir, f).replaceAll("\\", "/");
    const hash = createHash("sha256").update(readFileSync(f)).digest("hex");
    hashes[rel] = hash;
  }
  return hashes;
}

export function readEprj3Project(inputPath: string): ParsedEprj3Project {
  const abs = resolve(inputPath);
  if (existsSync(abs) && statSync(abs).isFile() && abs.toLowerCase().endsWith(".eprj2")) {
    return readEprj2Project(abs);
  }
  const { projectDir, manifestPath } = resolveEprj3Directory(inputPath);
  const allFiles = walkFiles(projectDir);
  const schematicFiles = allFiles.filter((f) => f.endsWith(".esch2")).sort();
  const pcbFiles = allFiles.filter((f) => f.endsWith(".epcb2")).sort();

  const bomParts: BomPartRecord[] = [];

  for (const schFile of schematicFiles) {
    const docs = parseEdaDocStream(schFile);
    const schematicName = basename(dirname(schFile));
    const pageName = basename(schFile, ".esch2");

    // Index embedded DEVICE metadata by UUID
    const deviceMetaByUuid = new Map<
      string,
      { title: string; attributes: Record<string, string | number | boolean | undefined> }
    >();
    for (const doc of docs) {
      if (doc.docType === "DEVICE" && doc.uuid) {
        const metaRec = doc.records.find((r) => r.header.type === "META");
        const title = String(metaRec?.payload?.title ?? "");
        const attributes =
          (metaRec?.payload?.attributes as Record<string, string | number | boolean | undefined>) ?? {};
        deviceMetaByUuid.set(doc.uuid, { title, attributes });
      }
    }

    for (const doc of docs) {
      if (doc.docType !== "SCH_PAGE") continue;
      const components = doc.records.filter((r) => r.header.type === "COMPONENT");
      const attrs = doc.records.filter((r) => r.header.type === "ATTR");

      const attrsByParent = new Map<string, Record<string, unknown>>();
      for (const a of attrs) {
        const parentId = typeof a.payload.parentId === "string" ? a.payload.parentId : "";
        const key = typeof a.payload.key === "string" ? a.payload.key : "";
        if (!parentId || !key) continue;
        let bag = attrsByParent.get(parentId);
        if (!bag) {
          bag = {};
          attrsByParent.set(parentId, bag);
        }
        bag[key] = a.payload.value;
      }

      for (const comp of components) {
        const primitiveId = comp.header.id ?? "";
        const compAttrs = attrsByParent.get(primitiveId) ?? {};
        const devUuid = typeof compAttrs["Device"] === "string" ? compAttrs["Device"] : undefined;
        const devMeta = devUuid ? deviceMetaByUuid.get(devUuid) : undefined;

        const merged: Record<string, string> = {};
        if (devMeta) {
          for (const [k, v] of Object.entries(devMeta.attributes)) {
            if (v !== undefined && v !== null) merged[k] = String(v);
          }
        }
        for (const [k, v] of Object.entries(compAttrs)) {
          if (v !== undefined && v !== null) merged[k] = String(v);
        }

        const designator = (merged["Designator"] ?? "").trim();
        // Skip title block frames or drawings without designators
        if (!designator) continue;

        const addIntoBomRaw = (merged["Add into BOM"] ?? "yes").toLowerCase();
        const addIntoBom = addIntoBomRaw !== "no" && addIntoBomRaw !== "false" && addIntoBomRaw !== "0";

        const fallbackName = devMeta?.title || merged["Manufacturer Part"] || designator;
        const resolvedName = resolveTemplateValue(merged["Name"], merged, fallbackName);
        const rawFp = merged["Supplier Footprint"] || merged["Footprint"];
        const footprint = normalizeFootprintCode(rawFp) ?? rawFp;
        const lcscId = merged["Supplier Part"]?.trim() || undefined;
        const partClass = normalizePartClass(merged["JLCPCB Part Class"]);
        const valueText = merged["Value"]?.trim() || undefined;

        bomParts.push({
          designator,
          primitiveId,
          schematicName,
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
    }
  }

  const pcbPlacements: PcbComponentPlacement[] = [];
  for (const pcbFile of pcbFiles) {
    const docs = parseEdaDocStream(pcbFile);
    for (const doc of docs) {
      if (doc.docType !== "PCB") continue;
      const components = doc.records.filter((r) => r.header.type === "COMPONENT");
      const attrs = doc.records.filter((r) => r.header.type === "ATTR");
      const attrsByParent = new Map<string, Record<string, string>>();
      for (const a of attrs) {
        const parentId = typeof a.payload.parentId === "string" ? a.payload.parentId : "";
        const key = typeof a.payload.key === "string" ? a.payload.key : "";
        if (!parentId || !key || a.payload.value == null) continue;
        let bag = attrsByParent.get(parentId);
        if (!bag) {
          bag = {};
          attrsByParent.set(parentId, bag);
        }
        bag[key] = String(a.payload.value);
      }

      for (const comp of components) {
        const primitiveId = comp.header.id ?? "";
        const pAttrs = attrsByParent.get(primitiveId) ?? {};
        const inlineAttrs = (comp.payload.attrs as Record<string, string> | undefined) ?? {};
        const designator = (pAttrs["Designator"] ?? inlineAttrs["Designator"] ?? "").trim();
        if (!designator) continue;

        pcbPlacements.push({
          primitiveId,
          designator,
          uniqueId: inlineAttrs["Unique ID"] ?? pAttrs["Unique ID"],
          x: Number(comp.payload.x ?? 0),
          y: Number(comp.payload.y ?? 0),
          angle: Number(comp.payload.angle ?? 0),
          layerId: Number(comp.payload.layerId ?? 1),
          locked: Boolean(comp.payload.locked ?? false),
          pcbFile: relative(projectDir, pcbFile).replaceAll("\\", "/"),
        });
      }
    }
  }

  return {
    projectDir,
    manifestPath,
    schematicFiles,
    pcbFiles,
    bomParts,
    pcbPlacements,
    fileHashes: computeDirectoryHashes(projectDir),
  };
}
