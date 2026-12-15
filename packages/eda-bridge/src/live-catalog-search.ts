import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  normalizeFootprintCode,
  normalizePartClass,
  searchStaticBasicCatalog,
} from "@pcb-eco/core";
import { LcedaCliClient } from "./cli-client.js";
import { listLiveEdaSessions } from "./live-gui-bridge.js";

export interface CatalogSearchItem {
  lcscId: string;
  name: string;
  partClass: "Basic Part" | "Extended Part" | "Unknown";
  footprint?: string;
  manufacturer?: string;
  manufacturerPart?: string;
  description?: string;
  datasheetUrl?: string;
  source: "static-basic" | "disk-cache" | "live-jlc";
}

export interface CatalogSearchResult {
  query: string;
  footprintFilter?: string;
  preferBasic: boolean;
  liveQueried: boolean;
  cacheHits: number;
  items: CatalogSearchItem[];
}

interface CachedDeviceRecord extends CatalogSearchItem {
  cachedAtMs: number;
}

interface DiskCatalogPayload {
  version: 1;
  devices: Record<string, CachedDeviceRecord>;
}

const DEFAULT_CACHE_PATH = join(process.cwd(), ".pcb-eco-data", "device-catalog-cache.json");
const MAX_CACHE_ENTRIES = 500;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Filter out blank strings and community/unofficial pseudo-IDs (e.g. C9900018477).
 */
export function isValidLcscPartId(cid: string | undefined | null): boolean {
  if (!cid) return false;
  const trimmed = cid.trim().toUpperCase();
  if (!/^C\d+$/.test(trimmed)) return false;
  if (/^C99\d{6,}$/.test(trimmed)) return false;
  return true;
}

export class DiskDeviceCache {
  readonly filePath: string;
  private payload: DiskCatalogPayload = { version: 1, devices: {} };

  constructor(filePath: string = DEFAULT_CACHE_PATH) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as DiskCatalogPayload;
      if (parsed && parsed.version === 1 && parsed.devices) {
        const now = Date.now();
        for (const [k, rec] of Object.entries(parsed.devices)) {
          if (now - (rec.cachedAtMs ?? 0) <= TTL_MS && isValidLcscPartId(rec.lcscId)) {
            this.payload.devices[k.toUpperCase()] = rec;
          }
        }
      }
    } catch {
      this.payload = { version: 1, devices: {} };
    }
  }

  putMany(items: CatalogSearchItem[]): void {
    const now = Date.now();
    for (const item of items) {
      if (!isValidLcscPartId(item.lcscId)) continue;
      const key = item.lcscId.trim().toUpperCase();
      this.payload.devices[key] = {
        ...item,
        lcscId: key,
        cachedAtMs: now,
      };
    }

    const entries = Object.entries(this.payload.devices);
    if (entries.length > MAX_CACHE_ENTRIES) {
      entries.sort((a, b) => (b[1].cachedAtMs ?? 0) - (a[1].cachedAtMs ?? 0));
      this.payload.devices = Object.fromEntries(entries.slice(0, MAX_CACHE_ENTRIES));
    }

    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.payload, null, 2), "utf8");
      renameSync(tmp, this.filePath);
    } catch {
      // ignore disk write failures
    }
  }

  search(query: string, footprint?: string, limit = 15): CatalogSearchItem[] {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const wantFp = footprint ? normalizeFootprintCode(footprint) : undefined;
    const now = Date.now();

    const matches: Array<{ item: CatalogSearchItem; hits: number }> = [];
    for (const rec of Object.values(this.payload.devices)) {
      if (now - rec.cachedAtMs > TTL_MS) continue;
      const recFp = normalizeFootprintCode(rec.footprint);
      if (wantFp && recFp !== wantFp) continue;

      const hay = `${rec.lcscId} ${rec.name} ${rec.footprint ?? ""} ${rec.manufacturer ?? ""} ${rec.manufacturerPart ?? ""} ${rec.description ?? ""}`.toLowerCase();
      let hits = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) hits++;
      }
      if (tokens.length > 0 && hits === 0) continue;
      matches.push({ item: { ...rec, source: "disk-cache" }, hits });
    }

    matches.sort((a, b) => b.hits - a.hits);
    return matches.slice(0, limit).map((m) => m.item);
  }
}

export async function searchJlcCatalog(options: {
  query: string;
  footprint?: string;
  preferBasic?: boolean;
  live?: boolean;
  sessionId?: string;
  limit?: number;
  cachePath?: string;
  client?: LcedaCliClient;
}): Promise<CatalogSearchResult> {
  const limit = Math.max(1, Math.min(options.limit ?? 12, 50));
  const preferBasic = options.preferBasic !== false;
  const wantFp = options.footprint ? normalizeFootprintCode(options.footprint) : undefined;
  const cache = new DiskDeviceCache(options.cachePath);

  const byCid = new Map<string, CatalogSearchItem>();

  // 1. Offline Basic Part verified catalog
  for (const s of searchStaticBasicCatalog({ query: options.query, footprint: wantFp, limit })) {
    byCid.set(s.lcscId, {
      lcscId: s.lcscId,
      name: s.name,
      partClass: "Basic Part",
      footprint: s.footprint,
      manufacturer: s.manufacturer,
      manufacturerPart: s.name,
      description: `${s.kind} ${s.displayValue}${s.voltageRatingV ? ` ${s.voltageRatingV}V` : ""}`,
      source: "static-basic",
    });
  }

  // 2. Local disk cache
  const cachedItems = cache.search(options.query, wantFp, limit);
  for (const c of cachedItems) {
    if (!byCid.has(c.lcscId)) byCid.set(c.lcscId, c);
  }

  // 3. Optional live LCEDA-Pro LIB_Device.search + getByLcscIds enrichment
  let liveQueried = false;
  if (options.live !== false) {
    try {
      const client = options.client ?? new LcedaCliClient();
      const status = await listLiveEdaSessions(client);
      const targetSid =
        options.sessionId ?? status.preferredUserSessionId ?? status.sessions.find((s) => s.status === "alive")?.sessionId;
      if (targetSid) {
        const res = await client.invoke<Array<{ supplierId?: string; otherProperty?: Record<string, unknown> }>>({
          sessionId: targetSid,
          timeoutMs: 25_000,
          args: { key: options.query.trim() },
          code: `
            const raw = await eda.lib_Device.search(__CLI__.args.key, undefined, undefined, undefined, 20, 1).catch(() => []);
            const filtered = [];
            const seen = new Set();
            for (const row of raw || []) {
              const cid = String(row?.otherProperty?.["Supplier Part"] || row?.supplierId || "").trim().toUpperCase();
              if (!/^C\\d+$/.test(cid) || /^C99\\d{6,}$/.test(cid) || seen.has(cid)) continue;
              seen.add(cid);
              filtered.push(cid);
              if (filtered.length >= 10) break;
            }
            const enriched = [];
            for (const cid of filtered) {
              const d = await eda.lib_Device.getByLcscIds(cid).catch(() => null);
              if (!d) continue;
              const p = d.otherProperty || {};
              enriched.push({
                lcscId: cid,
                name: d.name,
                partClassRaw: p["JLCPCB Part Class"] || "",
                footprint: p["Supplier Footprint"] || d.footprintName || "",
                manufacturer: p["Manufacturer"] || d.manufacturer || "",
                manufacturerPart: p["Manufacturer Part"] || d.manufacturerId || "",
                description: d.description || "",
                datasheetUrl: p["Datasheet"] || "",
              });
            }
            return enriched;
          `,
        });

        if (res.ok && Array.isArray(res.value)) {
          liveQueried = true;
          const liveRaw = res.value as unknown as Array<{
            lcscId: string;
            name: string;
            partClassRaw?: string;
            footprint?: string;
            manufacturer?: string;
            manufacturerPart?: string;
            description?: string;
            datasheetUrl?: string;
          }>;
          const toCache: CatalogSearchItem[] = [];
          for (const row of liveRaw) {
            if (!isValidLcscPartId(row.lcscId)) continue;
            const normFp = normalizeFootprintCode(row.footprint) ?? row.footprint;
            if (wantFp && normFp !== wantFp) continue;
            const item: CatalogSearchItem = {
              lcscId: row.lcscId.toUpperCase(),
              name: row.name,
              partClass: normalizePartClass(row.partClassRaw),
              footprint: normFp,
              manufacturer: row.manufacturer || undefined,
              manufacturerPart: row.manufacturerPart || undefined,
              description: row.description || undefined,
              datasheetUrl: row.datasheetUrl || undefined,
              source: "live-jlc",
            };
            toCache.push(item);
            if (!byCid.has(item.lcscId) || item.source === "live-jlc") {
              byCid.set(item.lcscId, item);
            }
          }
          if (toCache.length > 0) cache.putMany(toCache);
        }
      }
    } catch {
      // Offline graceful fallback
    }
  }

  const trimmedQuery = options.query.trim().toLowerCase();
  const queryTokens = trimmedQuery.split(/\s+/).filter(Boolean);
  const scoreMatch = (item: CatalogSearchItem): number => {
    let score = 0;
    if (item.lcscId.toLowerCase() === trimmedQuery) score += 2;
    const haystack = [
      item.lcscId,
      item.name,
      item.footprint,
      item.manufacturer,
      item.manufacturerPart,
      item.description,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    for (const token of queryTokens) {
      if (haystack.includes(token)) score += 1;
    }
    return score;
  };

  const ranked = [...byCid.values()].sort((a, b) => {
    const matchDiff = scoreMatch(b) - scoreMatch(a);
    if (matchDiff !== 0) return matchDiff;
    if (preferBasic) {
      const aScore = a.partClass === "Basic Part" ? 2 : a.partClass === "Extended Part" ? 1 : 0;
      const bScore = b.partClass === "Basic Part" ? 2 : b.partClass === "Extended Part" ? 1 : 0;
      if (bScore !== aScore) return bScore - aScore;
    }
    return a.lcscId.localeCompare(b.lcscId);
  });

  return {
    query: options.query,
    footprintFilter: wantFp,
    preferBasic,
    liveQueried,
    cacheHits: cachedItems.length,
    items: ranked.slice(0, limit),
  };
}

export function formatCatalogSearchMarkdown(res: CatalogSearchResult): string {
  const lines = [
    `# 立创选型检索结果：\`${res.query}\``,
    `- **检索模式**：静态基础库 + 本地磁盘缓存(${res.cacheHits} 命中)${res.liveQueried ? " + 实时 LCEDA-Pro 在线库" : ""}${res.footprintFilter ? ` · 封装筛选 ${res.footprintFilter}` : ""}`,
    ``,
  ];
  if (res.items.length === 0) {
    lines.push(`未找到匹配的立创正规编号物料。`);
    return lines.join("\n");
  }
  lines.push(`| 立创编号 | 器件型号 | 封装 | 类别 | 品牌/参数 | 来源 |`);
  lines.push(`|---|---|---|---|---|---|`);
  for (const it of res.items) {
    lines.push(
      `| ${it.lcscId} | ${it.manufacturerPart ?? it.name} | ${it.footprint ?? "—"} | ${it.partClass} | ${(it.description ?? it.manufacturer ?? "—").slice(0, 48)} | ${it.source} |`,
    );
  }
  return lines.join("\n");
}
