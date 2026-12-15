import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditProjectDfm, extractPcbDfmGeometryFromEprj3 } from "./dfm-bridge.js";

const REPO_ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));

describe("DFM bridge .epcb2 geometry extraction", () => {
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
});
