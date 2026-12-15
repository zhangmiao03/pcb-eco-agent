import { describe, expect, it } from "vitest";
import { auditPcbDfm } from "./dfm-auditor.js";

describe("JLCPCB DFM auditor", () => {
  it("passes cleanly on a standard 2-layer <=100mm board with safe geometry", () => {
    const report = auditPcbDfm({
      projectPath: "/tmp/clean.eprj3",
      pcbName: "PCB1",
      copperLayerCount: 2,
      boardThicknessMm: 1.6,
      outline: { minXMil: 0, minYMil: 0, maxXMil: 2000, maxYMil: 2000, widthMm: 50.8, heightMm: 50.8 },
      traces: [{ layerId: 1, widthMil: 8, netName: "VCC" }],
      vias: [{ xMil: 500, yMil: 500, drillMil: 12, outerMil: 24 }],
      pads: [{ designator: "U1", layerId: 1, xMil: 1000, yMil: 1000, widthMil: 24, heightMil: 60, holeMil: 0 }],
      components: [
        { designator: "U1", layerId: 1, xMil: 1000, yMil: 1000 },
        { designator: "R1", layerId: 1, xMil: 1300, yMil: 1000 },
      ],
      silkHeightsMil: [35],
      ratlinesCount: 0,
      drcErrorsCount: 0,
    });

    expect(report.manufacturable).toBe(true);
    expect(report.overallStatus).toBe("PASS");
    expect(report.summary.estimatedExtraFeeCny).toBe(0);
    expect(report.findings).toHaveLength(0);
  });

  it("detects cost adders (>100mm, double-sided SMT, fine trace, small drill, via-in-pad)", () => {
    const report = auditPcbDfm({
      projectPath: "/tmp/cost.eprj3",
      pcbName: "PCB1",
      copperLayerCount: 2,
      boardThicknessMm: 1.6,
      outline: { minXMil: 0, minYMil: 0, maxXMil: 4500, maxYMil: 3000, widthMm: 114.3, heightMm: 76.2 },
      traces: [{ layerId: 1, widthMil: 4.2, netName: "SPI_CLK" }],
      vias: [{ xMil: 1000, yMil: 1000, drillMil: 8, outerMil: 18 }],
      pads: [{ designator: "U1", layerId: 1, xMil: 1000, yMil: 1000, widthMil: 24, heightMil: 60, holeMil: 0 }],
      components: [
        { designator: "U1", layerId: 1, xMil: 1000, yMil: 1000 },
        { designator: "C1", layerId: 2, xMil: 1400, yMil: 1000 },
      ],
      silkHeightsMil: [40],
      ratlinesCount: 0,
    });

    expect(report.manufacturable).toBe(true);
    expect(report.overallStatus).toBe("COST_WARNING");
    expect(report.summary.viaInPadCount).toBe(1);
    expect(report.summary.estimatedExtraFeeCny).toBe(220);
    expect(report.findings.map((f) => f.ruleId)).toEqual(
      expect.arrayContaining([
        "DFM_SIZE_OVER_100MM",
        "DFM_TRACE_FINE_SURCHARGE",
        "DFM_VIA_SMALL_SURCHARGE",
        "DFM_VIA_IN_PAD",
        "DFM_DOUBLE_SIDE_SMT",
      ]),
    );
  });

  it("blocks manufacturability on <3.5mil traces, overlaps, and open ratlines", () => {
    const report = auditPcbDfm({
      projectPath: "/tmp/blocked.eprj3",
      pcbName: "PCB1",
      copperLayerCount: 2,
      outline: { minXMil: 0, minYMil: 0, maxXMil: 2000, maxYMil: 2000, widthMm: 50.8, heightMm: 50.8 },
      traces: [{ layerId: 1, widthMil: 2.8, netName: "NET_THIN" }],
      vias: [],
      pads: [],
      components: [
        { designator: "R1", layerId: 1, xMil: 1000, yMil: 1000 },
        { designator: "R2", layerId: 1, xMil: 1010, yMil: 1005 },
      ],
      silkHeightsMil: [40],
      ratlinesCount: 2,
    });

    expect(report.manufacturable).toBe(false);
    expect(report.overallStatus).toBe("BLOCKED");
    expect(report.summary.blockerCount).toBe(3);
  });
});
