import { describe, expect, it } from "vitest";
import { checkElectricalSafetyMargin, solveFeedbackDivider } from "./formula-engine.js";

describe("formula-engine", () => {
  it("solves E96 feedback divider within 1% error for 0.8V Vref -> 3.3V Vout", () => {
    const sol = solveFeedbackDivider({ targetVoutV: 3.3, vrefV: 0.8, series: "E96" });
    expect(sol.relativeErrorPct).toBeLessThan(1.0);
    expect(sol.actualVoutV).toBeCloseTo(3.3, 1);
  });

  it("solves E24 feedback divider within 1% error for 0.6V Vref -> 5.0V Vout", () => {
    const sol = solveFeedbackDivider({ targetVoutV: 5.0, vrefV: 0.6, series: "E24" });
    expect(sol.relativeErrorPct).toBeLessThan(1.0);
    expect(sol.actualVoutV).toBeCloseTo(5.0, 1);
  });

  it("rejects replacement whose Vin rating or temp range violates safety margin", () => {
    const violations = checkElectricalSafetyMargin({
      circuitMaxVinV: 12,
      circuitMaxIoutA: 1.5,
      requiredTempMinC: -40,
      requiredTempMaxC: 125,
      candidateVinMaxV: 12,
      candidateIoutMaxA: 1.0,
      candidateTempMinC: 0,
      candidateTempMaxC: 85,
    });
    expect(violations.length).toBe(4);
  });
});
