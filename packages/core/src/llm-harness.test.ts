import { describe, expect, it } from "vitest";
import { solveBasicPartFeedbackDivider } from "./formula-engine.js";
import {
  GLOBAL_MODEL_VENDORS,
  planL2CrossModelEco,
  type L2CrossModelInput,
} from "./llm-harness.js";

const TPS54331_TO_SY8113_INPUT: L2CrossModelInput = {
  designator: "U1",
  circuitMaxVinV: 12,
  circuitTargetVoutV: 3.3,
  circuitMaxIoutA: 2.0,
  requiredTempMinC: -40,
  requiredTempMaxC: 85,
  fbTopDesignator: "R1",
  fbBottomDesignator: "R2",
  fbFootprint: "0603",
  existingPinNets: {
    "1": "BST_NODE",
    "2": "+12V_IN",
    "3": "BUCK_EN",
    "5": "BUCK_FB",
    "7": "GND",
    "8": "SW_NODE",
  },
  oldChip: {
    partName: "TPS54331DR",
    lcscId: "C9865",
    manufacturer: "TI(德州仪器)",
    footprint: "SOIC-8",
    vinMinV: 3.5,
    vinMaxV: 28,
    ioutMaxA: 3.0,
    vrefV: 0.8,
    tempMinC: -40,
    tempMaxC: 125,
    pins: [
      { pinNumber: "1", pinName: "BOOT", role: "BST" },
      { pinNumber: "2", pinName: "VIN", role: "VIN" },
      { pinNumber: "3", pinName: "EN", role: "EN" },
      { pinNumber: "4", pinName: "SS", role: "SS" },
      { pinNumber: "5", pinName: "VSENSE", role: "FB" },
      { pinNumber: "6", pinName: "COMP", role: "COMP" },
      { pinNumber: "7", pinName: "GND", role: "GND" },
      { pinNumber: "8", pinName: "PH", role: "SW" },
    ],
  },
  candidateChip: {
    partName: "SY8113BADC",
    lcscId: "C78989",
    manufacturer: "Silergy(矽力杰)",
    footprint: "TSOT-23-6",
    vinMinV: 4.5,
    vinMaxV: 18,
    ioutMaxA: 3.0,
    vrefV: 0.6,
    tempMinC: -40,
    tempMaxC: 85,
    pins: [
      { pinNumber: "1", pinName: "BS", role: "BST" },
      { pinNumber: "2", pinName: "GND", role: "GND" },
      { pinNumber: "3", pinName: "FB", role: "FB" },
      { pinNumber: "4", pinName: "EN", role: "EN" },
      { pinNumber: "5", pinName: "IN", role: "VIN" },
      { pinNumber: "6", pinName: "LX", role: "SW" },
    ],
  },
};

describe("llm-harness & Basic Part divider solver", () => {
  it("registers all 10 global model vendors", () => {
    expect(Object.keys(GLOBAL_MODEL_VENDORS)).toHaveLength(10);
  });

  it("solves verified Basic Part feedback divider for SY8113BADC (Vref=0.6V -> 3.3V, error < 1%)", () => {
    const sol = solveBasicPartFeedbackDivider({ targetVoutV: 3.3, vrefV: 0.6, footprint: "0603" });
    expect(sol.relativeErrorPct).toBeLessThan(1.0);
    expect(sol.rTopLcscId).toBe("C25803"); // 100kΩ Basic Part
    expect(sol.rBottomLcscId).toBe("C31850"); // 22kΩ Basic Part
    expect(sol.actualVoutV).toBeCloseTo(3.3273, 3);
  });

  it("approves 12V->3.3V TPS54331 -> SY8113BADC non-P2P ECO and maps all 6 nets cleanly", async () => {
    const plan = await planL2CrossModelEco(TPS54331_TO_SY8113_INPUT);
    expect(plan.approved).toBe(true);
    expect(plan.safetyViolations).toHaveLength(0);
    expect(plan.newPinNetMap).toEqual({
      "1": "BST_NODE",
      "2": "GND",
      "3": "BUCK_FB",
      "4": "BUCK_EN",
      "5": "+12V_IN",
      "6": "SW_NODE",
    });
    expect(plan.dividerSolution?.rTopLcscId).toBe("C25803");
    expect(plan.dividerSolution?.rBottomLcscId).toBe("C31850");
  });

  it("rejects SY8113BADC (Vin_max=18V) when circuit operates at 24V (Exception Case 04 safety gate)", async () => {
    const unsafeInput: L2CrossModelInput = {
      ...TPS54331_TO_SY8113_INPUT,
      circuitMaxVinV: 24,
    };
    const plan = await planL2CrossModelEco(unsafeInput);
    expect(plan.approved).toBe(false);
    expect(plan.safetyViolations.length).toBeGreaterThan(0);
    expect(plan.safetyViolations[0]).toContain("输入耐压裕量不足");
    expect(plan.dividerSolution).toBeUndefined();
  });
});
