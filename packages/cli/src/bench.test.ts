import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runVendorBenchmark } from "./bench.js";

describe("eco-bench multi-vendor benchmark suite", () => {
  it("runs deterministic baseline across all 5 acceptance cases and writes JSON + SUMMARY.md", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "eco-bench-test-"));
    try {
      const card = await runVendorBenchmark({
        vendor: "deterministic",
        outDir: tmpDir,
      });

      expect(card.vendor).toBe("deterministic");
      expect(card.passedCases).toBe(5);
      expect(card.totalCases).toBe(5);
      expect(card.pinMappingExactMatch).toBe(true);
      expect(card.dividerErrorPct).toBeLessThan(1.0);
      expect(card.guardrailPrecisionPct).toBe(100);

      const savedJson = JSON.parse(readFileSync(join(tmpDir, "deterministic.json"), "utf8"));
      expect(savedJson.passedCases).toBe(5);
      const summaryMd = readFileSync(join(tmpDir, "SUMMARY.md"), "utf8");
      expect(summaryMd).toContain("eco-bench 全球 10 家模型厂商同版本实测汇总");
      expect(summaryMd).toContain("5/5");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
