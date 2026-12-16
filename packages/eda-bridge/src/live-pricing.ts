import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { BomDiagnosticItem } from "@pcb-eco/core";

export const USD_TO_CNY_RATE = 7.25;

export interface JlcPriceTier {
  minQty: number;
  maxQty: number;
  unitPriceUsd: number;
  unitPriceCny: number;
}

export type JlcPricingLibraryType =
  | "Basic Part"
  | "Preferred Extended"
  | "Extended Part"
  | "Unknown";

export interface JlcPartPriceQuote {
  lcscId: string;
  model?: string;
  brand?: string;
  footprint?: string;
  libraryType: JlcPricingLibraryType;
  preferredExtended: boolean;
  stockCount?: number;
  priceTiers: JlcPriceTier[];
  unitPrice1Usd?: number;
  unitPrice1Cny?: number;
  lcscUrl?: string;
  source: "live-jlcpcb" | "disk-cache";
  fetchedAtMs: number;
}

export interface BomReplacementDiffRow {
  designator: string;
  fromLcscId?: string;
  toLcscId?: string;
  fromName: string;
  toName?: string;
  footprint?: string;
  action: string;
  oldQuote?: JlcPartPriceQuote;
  newQuote?: JlcPartPriceQuote;
  unitDeltaCny?: number;
  unitDeltaPct?: number;
  feederFeeDeltaCny: number;
  stockSummary: string;
  diffBadges: string[];
}

export interface BoardCostBucket {
  oldPartsCny: number;
  newPartsCny: number;
  oldFeederCny: number;
  newFeederCny: number;
  totalSavedCny: number;
}

export interface BomPriceDeltaReport {
  fxRateUsdToCny: number;
  pricedSkuCount: number;
  requestedSkuCount: number;
  liveQueried: boolean;
  cacheHits: number;
  totals: {
    qty1: BoardCostBucket;
    qty5: BoardCostBucket;
    qty50: BoardCostBucket;
  };
  rows: BomReplacementDiffRow[];
}

interface DiskPriceCachePayload {
  version: 1;
  entries: Record<string, JlcPartPriceQuote>;
}

const DEFAULT_PRICE_CACHE_PATH = join(process.cwd(), ".pcb-eco-data", "jlc-price-cache.json");
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;
const JLCPCB_SMT_SEARCH_URL =
  "https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList";

function roundCny(val: number): number {
  return Math.round(val * 10000) / 10000;
}

export function normalizePricingLibraryType(
  rawLibType?: string,
  preferredFlag?: boolean,
): JlcPricingLibraryType {
  const s = String(rawLibType ?? "").trim().toLowerCase();
  if (s === "base" || s === "basic" || s === "basic part" || s.includes("基础")) {
    return "Basic Part";
  }
  if (preferredFlag) return "Preferred Extended";
  if (s === "expand" || s === "extended" || s === "extended part" || s.includes("扩展")) {
    return "Extended Part";
  }
  return "Unknown";
}

export function formatStockCount(count?: number): string {
  if (count === undefined || !Number.isFinite(count)) return "—";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(Math.round(count));
}

export class DiskPriceCache {
  private readonly cachePath: string;
  private entries: Record<string, JlcPartPriceQuote> = {};
  private loaded = false;

  constructor(cachePath: string = DEFAULT_PRICE_CACHE_PATH) {
    this.cachePath = resolve(cachePath);
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!existsSync(this.cachePath)) return;
      const parsed = JSON.parse(readFileSync(this.cachePath, "utf8")) as DiskPriceCachePayload;
      if (parsed?.version === 1 && parsed.entries && typeof parsed.entries === "object") {
        this.entries = parsed.entries;
      }
    } catch {
      this.entries = {};
    }
  }

  private flush(): void {
    try {
      mkdirSync(dirname(this.cachePath), { recursive: true });
      const ordered = Object.entries(this.entries).sort(
        ([, a], [, b]) => (b.fetchedAtMs ?? 0) - (a.fetchedAtMs ?? 0),
      );
      const trimmed = Object.fromEntries(ordered.slice(0, CACHE_MAX_ENTRIES));
      this.entries = trimmed;
      const payload: DiskPriceCachePayload = { version: 1, entries: trimmed };
      const tmpPath = `${this.cachePath}.tmp-${process.pid}`;
      writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
      renameSync(tmpPath, this.cachePath);
    } catch {
      // Non-fatal cache write error
    }
  }

  get(lcscId: string, nowMs = Date.now()): JlcPartPriceQuote | undefined {
    this.ensureLoaded();
    const key = lcscId.trim().toUpperCase();
    const hit = this.entries[key];
    if (!hit) return undefined;
    if (nowMs - (hit.fetchedAtMs ?? 0) > CACHE_TTL_MS) return undefined;
    return { ...hit, source: "disk-cache" };
  }

  putMany(quotes: JlcPartPriceQuote[]): void {
    if (quotes.length === 0) return;
    this.ensureLoaded();
    for (const q of quotes) {
      this.entries[q.lcscId.trim().toUpperCase()] = q;
    }
    this.flush();
  }
}

export interface JlcpcbRawComponentItem {
  componentCode?: string;
  componentModelEn?: string;
  componentBrandEn?: string;
  componentSpecificationEn?: string;
  componentLibraryType?: string;
  preferredComponentFlag?: boolean;
  stockCount?: number;
  lcscGoodsUrl?: string;
  componentPrices?: Array<{
    startNumber?: number;
    endNumber?: number;
    productPrice?: number;
  }>;
}

export function mapJlcpcbRawItemToQuote(
  hit: JlcpcbRawComponentItem,
  lcscId: string,
  fxRate = USD_TO_CNY_RATE,
  fetchedAtMs = Date.now(),
): JlcPartPriceQuote {
  const tiers: JlcPriceTier[] = (hit.componentPrices ?? [])
    .map((t) => {
      const unitPriceUsd = Number(t.productPrice ?? NaN);
      if (!Number.isFinite(unitPriceUsd) || unitPriceUsd <= 0) return null;
      return {
        minQty: Number(t.startNumber ?? 1),
        maxQty: Number(t.endNumber ?? -1),
        unitPriceUsd,
        unitPriceCny: roundCny(unitPriceUsd * fxRate),
      };
    })
    .filter((t): t is JlcPriceTier => t !== null)
    .sort((a, b) => a.minQty - b.minQty);

  const preferredExtended = Boolean(hit.preferredComponentFlag);
  const libraryType = normalizePricingLibraryType(hit.componentLibraryType, preferredExtended);
  const firstTier = tiers[0];

  return {
    lcscId: (hit.componentCode || lcscId).trim().toUpperCase(),
    model: hit.componentModelEn || undefined,
    brand: hit.componentBrandEn || undefined,
    footprint: hit.componentSpecificationEn || undefined,
    libraryType,
    preferredExtended,
    stockCount: typeof hit.stockCount === "number" ? hit.stockCount : undefined,
    priceTiers: tiers,
    unitPrice1Usd: firstTier?.unitPriceUsd,
    unitPrice1Cny: firstTier?.unitPriceCny,
    lcscUrl: hit.lcscGoodsUrl || undefined,
    source: "live-jlcpcb",
    fetchedAtMs,
  };
}

export async function fetchJlcpcbPartPrice(
  lcscId: string,
  timeoutMs = 6000,
): Promise<JlcPartPriceQuote | null> {
  const cid = lcscId.trim().toUpperCase();
  if (!/^C\d+$/.test(cid) || /^C99\d{6,}$/.test(cid)) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(JLCPCB_SMT_SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "pcb-eco-agent/1.0",
      },
      body: JSON.stringify({ keyword: cid, pageSize: 3, currentPage: 1 }),
      signal: ctrl.signal,
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      code?: number;
      data?: { componentPageInfo?: { list?: JlcpcbRawComponentItem[] } };
    };
    const list = json?.data?.componentPageInfo?.list;
    if (!Array.isArray(list) || list.length === 0) return null;
    const exact =
      list.find((row) => String(row.componentCode ?? "").trim().toUpperCase() === cid) ?? list[0];
    if (!exact) return null;
    return mapJlcpcbRawItemToQuote(exact, cid);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJlcpcbPricesBatch(
  lcscIds: string[],
  options: {
    live?: boolean;
    cachePath?: string;
    concurrency?: number;
    fetcher?: (cid: string) => Promise<JlcPartPriceQuote | null>;
  } = {},
): Promise<{ quotes: Map<string, JlcPartPriceQuote>; liveQueried: boolean; cacheHits: number }> {
  const uniqueIds = [
    ...new Set(
      lcscIds
        .map((id) => id.trim().toUpperCase())
        .filter((id) => /^C\d+$/.test(id) && !/^C99\d{6,}$/.test(id)),
    ),
  ];
  const quotes = new Map<string, JlcPartPriceQuote>();
  const cache = new DiskPriceCache(options.cachePath);
  let cacheHits = 0;
  const missing: string[] = [];

  for (const cid of uniqueIds) {
    const hit = cache.get(cid);
    if (hit) {
      quotes.set(cid, hit);
      cacheHits += 1;
    } else {
      missing.push(cid);
    }
  }

  let liveQueried = false;
  if (options.live !== false && missing.length > 0) {
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, 8));
    const fetcher = options.fetcher ?? ((cid: string) => fetchJlcpcbPartPrice(cid));
    const freshList: JlcPartPriceQuote[] = [];
    let cursor = 0;
    liveQueried = true;

    const worker = async () => {
      while (cursor < missing.length) {
        const idx = cursor++;
        const cid = missing[idx];
        const q = await fetcher(cid);
        if (q) {
          quotes.set(cid, q);
          freshList.push(q);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()));
    if (freshList.length > 0) cache.putMany(freshList);
  }

  return { quotes, liveQueried, cacheHits };
}

export function computeTierUnitPrice(
  quote: JlcPartPriceQuote | undefined,
  qty: number,
): number | undefined {
  if (!quote || quote.priceTiers.length === 0) return undefined;
  const q = Math.max(1, qty);
  for (const tier of quote.priceTiers) {
    const maxOk = tier.maxQty === -1 || q <= tier.maxQty;
    if (q >= tier.minQty && maxOk) return tier.unitPriceCny;
  }
  return quote.priceTiers[quote.priceTiers.length - 1]?.unitPriceCny;
}

export async function quoteBomReplacementDelta(
  items: BomDiagnosticItem[],
  options: {
    live?: boolean;
    cachePath?: string;
    extendedFeederFeeRateCny?: number;
    fetcher?: (cid: string) => Promise<JlcPartPriceQuote | null>;
  } = {},
): Promise<BomPriceDeltaReport> {
  const feederRate = options.extendedFeederFeeRateCny ?? 20;
  const allCids: string[] = [];
  for (const it of items) {
    if (it.lcscId) allCids.push(it.lcscId);
    if (it.recommendedLcscId) allCids.push(it.recommendedLcscId);
  }
  const uniqueRequested = new Set(
    allCids.map((id) => id.trim().toUpperCase()).filter((id) => /^C\d+$/.test(id)),
  );

  const { quotes, liveQueried, cacheHits } = await fetchJlcpcbPricesBatch(allCids, {
    live: options.live,
    cachePath: options.cachePath,
    fetcher: options.fetcher,
  });

  const oldExtendedSkus = new Set<string>();
  const newExtendedSkus = new Set<string>();
  const rows: BomReplacementDiffRow[] = [];

  for (const it of items) {
    const oldCid = it.lcscId?.trim().toUpperCase();
    const newCid = it.recommendedLcscId?.trim().toUpperCase();
    const oldQuote = oldCid ? quotes.get(oldCid) : undefined;
    const newQuote = newCid ? quotes.get(newCid) : undefined;

    const oldSkuKey = oldCid || `${it.name}::${it.footprint ?? ""}`;
    const newSkuKey = newCid || oldSkuKey;

    const oldIsExt = (oldQuote?.libraryType ?? it.partClass) === "Extended Part";
    const oldIsPref = oldQuote?.libraryType === "Preferred Extended";
    if (oldIsExt || oldIsPref) oldExtendedSkus.add(oldSkuKey);

    const newLib = newCid
      ? newQuote?.libraryType ??
        (it.recommendedPartClass === "Basic Part" ? "Basic Part" : "Extended Part")
      : oldQuote?.libraryType ?? it.partClass;
    if (newLib === "Extended Part" || newLib === "Preferred Extended") {
      newExtendedSkus.add(newSkuKey);
    }

    const oldP1 = oldQuote?.unitPrice1Cny;
    const newP1 = newQuote?.unitPrice1Cny;
    const unitDeltaCny =
      oldP1 !== undefined && newP1 !== undefined ? roundCny(newP1 - oldP1) : undefined;
    const unitDeltaPct =
      unitDeltaCny !== undefined && oldP1 && oldP1 > 0
        ? Math.round((unitDeltaCny / oldP1) * 1000) / 10
        : undefined;

    const feederFeeDeltaCny =
      newCid && oldIsExt && newLib === "Basic Part" ? -feederRate : 0;

    const stockSummary = newCid
      ? `${formatStockCount(oldQuote?.stockCount)} → ${formatStockCount(newQuote?.stockCount)}`
      : formatStockCount(oldQuote?.stockCount);

    const diffBadges: string[] = [];
    if (newCid && oldIsExt && newLib === "Basic Part") {
      diffBadges.push(`扩展→基础 省¥${feederRate}换料`);
    } else if (newCid && newQuote?.preferredExtended) {
      diffBadges.push("优享库");
    } else if (oldQuote?.preferredExtended) {
      diffBadges.push("优享库");
    }
    if (unitDeltaPct !== undefined && unitDeltaPct <= -10) {
      diffBadges.push(`单价 ${unitDeltaPct}%`);
    } else if (unitDeltaPct !== undefined && unitDeltaPct >= 20) {
      diffBadges.push(`单价 +${unitDeltaPct}%`);
    }

    rows.push({
      designator: it.designator,
      fromLcscId: oldCid,
      toLcscId: newCid,
      fromName: it.name,
      toName: it.recommendedName,
      footprint: it.footprint,
      action: it.action,
      oldQuote,
      newQuote,
      unitDeltaCny,
      unitDeltaPct,
      feederFeeDeltaCny,
      stockSummary,
      diffBadges,
    });
  }

  const calcBucket = (boards: number): BoardCostBucket => {
    let oldParts = 0;
    let newParts = 0;
    const qtyByOldSku = new Map<string, number>();
    const qtyByNewSku = new Map<string, number>();
    for (const r of rows) {
      const oldKey = r.fromLcscId || r.fromName;
      const newKey = r.toLcscId || oldKey;
      qtyByOldSku.set(oldKey, (qtyByOldSku.get(oldKey) ?? 0) + boards);
      qtyByNewSku.set(newKey, (qtyByNewSku.get(newKey) ?? 0) + boards);
    }

    for (const r of rows) {
      const oldKey = r.fromLcscId || r.fromName;
      const newKey = r.toLcscId || oldKey;
      const oldUnit = computeTierUnitPrice(r.oldQuote, qtyByOldSku.get(oldKey) ?? boards);
      const newUnit = r.toLcscId
        ? computeTierUnitPrice(r.newQuote, qtyByNewSku.get(newKey) ?? boards) ?? oldUnit
        : oldUnit;
      if (oldUnit !== undefined) oldParts += oldUnit * boards;
      if (newUnit !== undefined) newParts += newUnit * boards;
    }

    const oldFeederCny = oldExtendedSkus.size * feederRate;
    const newFeederCny = newExtendedSkus.size * feederRate;
    const totalSavedCny = Math.round((oldParts + oldFeederCny - (newParts + newFeederCny)) * 100) / 100;

    return {
      oldPartsCny: Math.round(oldParts * 100) / 100,
      newPartsCny: Math.round(newParts * 100) / 100,
      oldFeederCny,
      newFeederCny,
      totalSavedCny,
    };
  };

  return {
    fxRateUsdToCny: USD_TO_CNY_RATE,
    pricedSkuCount: quotes.size,
    requestedSkuCount: uniqueRequested.size,
    liveQueried,
    cacheHits,
    totals: {
      qty1: calcBucket(1),
      qty5: calcBucket(5),
      qty50: calcBucket(50),
    },
    rows,
  };
}

export function formatPriceDeltaMarkdown(report: BomPriceDeltaReport): string {
  const q5 = report.totals.qty5;
  const lines = [
    `# 立创实时核价与替换前后差价报告`,
    `- **核价覆盖**：\`${report.pricedSkuCount}/${report.requestedSkuCount}\` 个唯一 SKU（汇率 1 USD = ${report.fxRateUsdToCny} CNY · 缓存命中 ${report.cacheHits}）`,
    `- **5 片打样参考**：元器件 ¥${q5.oldPartsCny.toFixed(2)} + 换料费 ¥${q5.oldFeederCny} → **¥${q5.newPartsCny.toFixed(2)} + ¥${q5.newFeederCny}**（**预计立省 ¥${q5.totalSavedCny.toFixed(2)}**）`,
    ``,
    `| 位号 | 原料号 | 原单价(CNY) | 替换料号 | 新单价(CNY) | 库存变化 | 差异标签 |`,
    `|---|---|---:|---|---:|---|---|`,
  ];

  for (const r of report.rows.filter((x) => x.toLcscId || x.oldQuote)) {
    lines.push(
      `| ${r.designator} | ${r.fromLcscId ?? "—"} | ${r.oldQuote?.unitPrice1Cny?.toFixed(4) ?? "—"} | ${r.toLcscId ?? "保持"} | ${r.newQuote?.unitPrice1Cny?.toFixed(4) ?? "—"} | ${r.stockSummary} | ${r.diffBadges.join(" · ") || "—"} |`,
    );
  }
  return lines.join("\n");
}
