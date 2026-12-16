import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { BomDiagnosticItem } from "@pcb-eco/core";
import {
  computeTierUnitPrice,
  DiskPriceCache,
  mapJlcpcbRawItemToQuote,
  quoteBomReplacementDelta,
} from "./live-pricing.js";

describe("JLCPCB live pricing & replacement cost delta", () => {
  it("maps Basic, Preferred Extended, and Extended parts with tier prices", () => {
    const basic = mapJlcpcbRawItemToQuote(
      {
        componentCode: "C25804",
        componentModelEn: "0603WAF1002T5E",
        componentLibraryType: "base",
        preferredComponentFlag: false,
        stockCount: 42_762_759,
        componentPrices: [
          { startNumber: 1, endNumber: 999, productPrice: 0.0017 },
          { startNumber: 1000, endNumber: 4999, productPrice: 0.0013 },
        ],
      },
      "C25804",
      7.25,
    );
    expect(basic.libraryType).toBe("Basic Part");
    expect(basic.unitPrice1Cny).toBeCloseTo(0.0123, 3);
    expect(computeTierUnitPrice(basic, 1000)).toBeCloseTo(0.0094, 3);

    const preferred = mapJlcpcbRawItemToQuote(
      {
        componentCode: "C9865",
        componentLibraryType: "expand",
        preferredComponentFlag: true,
        stockCount: 437_422,
        componentPrices: [
          { startNumber: 1, endNumber: 49, productPrice: 0.2819 },
          { startNumber: 50, endNumber: 149, productPrice: 0.2154 },
        ],
      },
      "C9865",
      7.25,
    );
    expect(preferred.libraryType).toBe("Preferred Extended");
    expect(computeTierUnitPrice(preferred, 50)).toBeCloseTo(0.2154 * 7.25, 2);
  });

  it("caches quotes on disk and computes accurate before/after cost delta without fabricating missing prices", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jlc-price-test-"));
    try {
      const cachePath = join(dir, "price-cache.json");
      const mockQuotes = new Map([
        [
          "C859094",
          mapJlcpcbRawItemToQuote({
            componentCode: "C859094",
            componentLibraryType: "expand",
            stockCount: 2847,
            componentPrices: [{ startNumber: 1, endNumber: 999, productPrice: 0.008 }],
          }, "C859094"),
        ],
        [
          "C25804",
          mapJlcpcbRawItemToQuote({
            componentCode: "C25804",
            componentLibraryType: "base",
            stockCount: 42_762_759,
            componentPrices: [{ startNumber: 1, endNumber: 999, productPrice: 0.0017 }],
          }, "C25804"),
        ],
      ]);

      const items: BomDiagnosticItem[] = [
        {
          designator: "R1",
          lcscId: "C859094",
          name: "RC0603FR-0710KP",
          footprint: "0603",
          partClass: "Extended Part",
          action: "L1_BASIC_CONVERGE",
          severity: "warn",
          recommendedLcscId: "C25804",
          recommendedName: "0603WAF1002T5E",
          recommendedPartClass: "Basic Part",
          reasons: ["收敛基础库"],
          marginViolations: [],
        },
        {
          designator: "U99",
          name: "UNPRICED_IC",
          partClass: "Unknown",
          action: "MANUAL_REVIEW",
          severity: "warn",
          reasons: ["无编号"],
          marginViolations: [],
        },
      ];

      const report = await quoteBomReplacementDelta(items, {
        live: true,
        cachePath,
        fetcher: async (cid) => mockQuotes.get(cid) ?? null,
      });

      expect(report.pricedSkuCount).toBe(2);
      expect(report.rows[0]?.feederFeeDeltaCny).toBe(-20);
      expect(report.rows[0]?.unitDeltaPct).toBeLessThan(-70);
      expect(report.rows[1]?.oldQuote).toBeUndefined();
      expect(report.totals.qty5.oldFeederCny).toBe(20);
      expect(report.totals.qty5.newFeederCny).toBe(0);
      expect(report.totals.qty5.totalSavedCny).toBeGreaterThan(20);

      // Verify second run hits disk cache cleanly
      const cache = new DiskPriceCache(cachePath);
      expect(cache.get("C25804")?.source).toBe("disk-cache");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
