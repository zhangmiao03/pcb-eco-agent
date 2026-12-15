import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditProjectDfm, extractPcbDfmGeometryFromEprj3 } from "./dfm-bridge.js";
import { readEprj3Project } from "./eprj3-reader.js";
import { verifyThreeWayConsistency } from "./multi-variant-executor.js";

const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));

describe("DFM bridge .epcb2 and .eprj2 real-world geometry extraction", () => {
  it("extracts layer stackup and deduped traces from 24V showcase .epcb2", async () => {
    const projectDir = join(
      REPO_ROOT,
      "benchmarks/real-world-showcase/industrial-24v-iot-hub/project",
    );
    const geo = extractPcbDfmGeometryFromEprj3(projectDir);

    expect(geo.copperLayerCount).toBe(2);
    expect(geo.boardThicknessMm).toBeCloseTo(1.6, 1);
    expect(geo.components).toHaveLength(18);
    expect(geo.traces.length).toBeGreaterThan(20);

    const report = await auditProjectDfm({ projectPath: projectDir });
    expect(report.summary.topPartsCount).toBe(18);
    expect(report.summary.bottomPartsCount).toBe(0);
    expect(report.summary.minTraceMil).toBe(10);
    expect(report.manufacturable).toBe(true);
  });

  it("audits real STM32G431 .eprj2 (116 parts, 115x90mm outline, 0.05mm annular ring)", async () => {
    const eprj2File = join(
      REPO_ROOT,
      "benchmarks/real-world-showcase/stm32g431-lanqiao-devboard/stm32g431-lanqiao.eprj2",
    );
    const parsed = readEprj3Project(eprj2File);
    expect(parsed.bomParts).toHaveLength(116);
    expect(verifyThreeWayConsistency(eprj2File).consistent).toBe(true);

    const report = await auditProjectDfm({ projectPath: eprj2File });
    expect(report.summary.copperLayerCount).toBe(2);
    expect(report.summary.boardSizeMm).toBe("115.0×90.0");
    expect(report.summary.topPartsCount).toBe(116);
    expect(report.findings.some((f) => f.ruleId === "DFM_SIZE_OVER_100MM")).toBe(true);
    expect(report.findings.some((f) => f.ruleId === "DFM_ANNULAR_RING_BLOCKER")).toBe(true);
    expect(report.findings.some((f) => f.ruleId === "DFM_EDGE_CLEARANCE_BLOCKER")).toBe(false);
  });

  it("audits official 4-layer EasyEDA showcase board (4L, 96.5x49.5mm, Bottom U6 surcharge)", async () => {
    const projectDir = join(
      REPO_ROOT,
      "benchmarks/real-world-showcase/easyeda-prompt-badge-4layer/project",
    );
    const report = await auditProjectDfm({ projectPath: projectDir });
    expect(report.summary.copperLayerCount).toBe(4);
    expect(report.summary.boardSizeMm).toBe("96.5×49.5");
    expect(report.summary.topPartsCount).toBe(294);
    expect(report.summary.bottomPartsCount).toBe(1);
    const doubleSmt = report.findings.find((f) => f.ruleId === "DFM_DOUBLE_SIDE_SMT");
    expect(doubleSmt?.affectedItems).toContain("U6");
    expect(report.manufacturable).toBe(true);
  });
});
