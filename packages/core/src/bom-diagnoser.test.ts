import { describe, expect, it } from "vitest";
import { diagnoseBom, formatDiagnosticMarkdown } from "./bom-diagnoser.js";
import {
  detectDiscontinued,
  parseCapacitanceFarad,
  parseElectricalSpecs,
  parsePassiveSpec,
  parseResistanceOhm,
} from "./spec-parser.js";
import type { BomPartRecord } from "./types.js";

describe("spec-parser & bom-diagnoser", () => {
  it("parses resistance, capacitance, and discontinued flags accurately", () => {
    expect(parseResistanceOhm("10kΩ")).toBe(10_000);
    expect(parseResistanceOhm("4.7kΩ")).toBe(4_700);
    expect(parseResistanceOhm("2R2")).toBe(2.2);
    expect(parseCapacitanceFarad("100nF")).toBeCloseTo(1e-7, 12);
    expect(parseCapacitanceFarad("10uF")).toBeCloseTo(1e-5, 12);
    expect(detectDiscontinued({ "LCSC Part Name": "翠绿 停产" })).toBe(true);
    expect(detectDiscontinued({ "LCSC Part Name": "厚膜电阻 10kΩ" })).toBe(false);
  });

  it("identifies L1 basic convergence savings, L2 discontinued parts, and wide-temp risks", () => {
    const rProps = {
      Value: "10kΩ",
      "JLCPCB Part Class": "Extended Part",
      "Supplier Footprint": "0603",
      "Operating Temperature": "-55℃~+155℃",
    };
    const cProps = {
      Value: "10uF",
      "JLCPCB Part Class": "Basic Part",
      "Supplier Footprint": "0603",
      "Voltage Rated": "10V",
      "Operating Temperature": "-55℃~+85℃",
    };
    const parts: BomPartRecord[] = [
      {
        designator: "R1",
        primitiveId: "p1",
        name: "RC0603FR-0710KP",
        lcscId: "C859094",
        footprint: "0603",
        partClass: "Extended Part",
        valueText: "10kΩ",
        passive: parsePassiveSpec("R1", rProps),
        specs: parseElectricalSpecs(rProps),
      },
      {
        designator: "R2",
        primitiveId: "p2",
        name: "RC0603FR-0710KP",
        lcscId: "C859094",
        footprint: "0603",
        partClass: "Extended Part",
        valueText: "10kΩ",
        passive: parsePassiveSpec("R2", rProps),
        specs: parseElectricalSpecs(rProps),
      },
      {
        designator: "LED1",
        primitiveId: "p3",
        name: "19-217/GHC-YR1S2/3T",
        lcscId: "C72043",
        footprint: "0603",
        partClass: "Extended Part",
        discontinued: true,
        specs: {},
      },
      {
        designator: "C1",
        primitiveId: "p4",
        name: "CL10A106KP8NNNC",
        lcscId: "C19702",
        footprint: "0603",
        partClass: "Basic Part",
        valueText: "10uF",
        passive: parsePassiveSpec("C1", cProps),
        specs: parseElectricalSpecs(cProps),
      },
    ];

    const report = diagnoseBom(parts, {
      projectPath: "/tmp/demo.eprj3",
      target: "wide-temp-margin",
      resolverMode: "offline-snapshot",
      nominalRailVoltageV: 12,
    });

    expect(report.summary.l1ConvergeableParts).toBe(2);
    expect(report.summary.l1ConvergeableUniqueSkus).toBe(1);
    expect(report.summary.estimatedFeederFeeSavedCny).toBe(20);
    expect(report.summary.discontinuedParts).toBe(1);
    expect(report.summary.marginRiskParts).toBe(1);

    const md = formatDiagnosticMarkdown(report);
    expect(md).toContain("C25804");
    expect(md).toContain("L2_CROSS_MODEL_ECO");
  });
});
