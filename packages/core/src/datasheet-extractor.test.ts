import { describe, expect, it } from "vitest";
import {
  buildRegulatorContextFromJlcDevice,
  extractRegulatorContextFromDatasheet,
} from "./datasheet-extractor.js";
import { solveBasicPartFeedbackDivider } from "./formula-engine.js";
import { parseHardwarePromptIntent } from "./harness-protocol.js";

describe("datasheet-extractor & verified divider catalog", () => {
  it("solves 0603 Basic Part dividers across 3.3V/5.0V rails while preserving baseline Case 02 pair", () => {
    const d33_06 = solveBasicPartFeedbackDivider({ targetVoutV: 3.3, vrefV: 0.6, footprint: "0603" });
    expect(d33_06.rTopLcscId).toBe("C25803");
    expect(d33_06.rBottomLcscId).toBe("C31850");
    expect(d33_06.relativeErrorPct).toBeLessThan(1.0);

    const d33_08 = solveBasicPartFeedbackDivider({ targetVoutV: 3.3, vrefV: 0.8, footprint: "0603" });
    expect(d33_08.relativeErrorPct).toBeLessThan(1.0);

    const d50_06 = solveBasicPartFeedbackDivider({ targetVoutV: 5.0, vrefV: 0.6, footprint: "0603" });
    expect(d50_06.relativeErrorPct).toBeLessThan(1.0);

    const d50_08 = solveBasicPartFeedbackDivider({ targetVoutV: 5.0, vrefV: 0.8, footprint: "0603" });
    expect(d50_08.rTopLcscId).toBe("C23153");
    expect(d50_08.rBottomLcscId).toBe("C23234");
    expect(d50_08.actualVoutV).toBeCloseTo(4.96, 3);
    expect(d50_08.relativeErrorPct).toBeLessThan(1.0);

    const d33_596 = solveBasicPartFeedbackDivider({ targetVoutV: 3.3, vrefV: 0.596, footprint: "0603" });
    expect(d33_596.relativeErrorPct).toBeLessThan(1.0);
  });

  it("parses real LCEDA-Pro SCT2430STER (C509397) attributes & 9-pin ESOP-8 geometry", () => {
    const ctx = buildRegulatorContextFromJlcDevice({
      lcscId: "C509397",
      name: "SCT2430STER",
      footprint: "ESOP-8",
      otherProperty: {
        "Supplier Part": "C509397",
        Manufacturer: "SCT(芯洲科技)",
        "Manufacturer Part": "SCT2430STER",
        "Voltage - Supply": "3.8V~40V",
        "Output Voltage": "800mV~40V",
        "Output Current": "3.5A",
        "Operating Temperature": "-40℃~+125℃@(TJ)",
      },
      symbolPins: [
        { pinNumber: "1", pinName: "BOOT" },
        { pinNumber: "2", pinName: "VIN" },
        { pinNumber: "3", pinName: "EN" },
        { pinNumber: "4", pinName: "RT/CLK" },
        { pinNumber: "5", pinName: "FB" },
        { pinNumber: "6", pinName: "COMP" },
        { pinNumber: "7", pinName: "GND" },
        { pinNumber: "8", pinName: "SW" },
        { pinNumber: "9", pinName: "EP" },
      ],
    });

    expect(ctx.partName).toBe("SCT2430STER");
    expect(ctx.vinMinV).toBe(3.8);
    expect(ctx.vinMaxV).toBe(40);
    expect(ctx.ioutMaxA).toBe(3.5);
    expect(ctx.vrefV).toBe(0.8);
    expect(ctx.tempMinC).toBe(-40);
    expect(ctx.tempMaxC).toBe(125);
    expect(ctx.pins.find((p) => p.pinNumber === "9")?.role).toBe("GND");
    expect(ctx.pins.find((p) => p.pinNumber === "5")?.role).toBe("FB");
  });

  it("extracts multimodal datasheet specs while preserving authoritative symbol pin numbers", async () => {
    const baseCtx = buildRegulatorContextFromJlcDevice({
      lcscId: "C509397",
      name: "SCT2430STER",
      footprint: "ESOP-8",
      symbolPins: [
        { pinNumber: "2", pinName: "VIN" },
        { pinNumber: "5", pinName: "FB" },
        { pinNumber: "7", pinName: "GND" },
        { pinNumber: "9", pinName: "EP" },
      ],
    });

    const okOut = await extractRegulatorContextFromDatasheet({
      vendor: "deepseek",
      datasheetImage: { mimeType: "image/png", base64: "iVBORw0KGgo=", label: "sct2430.png" },
      baseContext: baseCtx,
      turnInvoker: async (p) => {
        const userMsg = p.messages.find((m) => m.role === "user");
        expect(userMsg && "images" in userMsg ? userMsg.images?.length : 0).toBe(1);
        return {
          vendor: "deepseek",
          modelUsed: "deepseek-flash",
          protocol: "openai-compatible",
          assistantText: JSON.stringify({
            partName: "SCT2430STER",
            vinMinV: 3.8,
            vinMaxV: 40,
            ioutMaxA: 3.5,
            vrefV: 0.8,
            tempMinC: -40,
            tempMaxC: 125,
            pins: [{ pinNumber: "99", pinName: "WRONG_NUM", role: "FB" }],
          }),
          toolCalls: [],
          finishReason: "stop",
        };
      },
    });

    expect(okOut.modelUsed).toBe("deepseek-flash");
    expect(okOut.context.vinMaxV).toBe(40);
    expect(okOut.context.vrefV).toBe(0.8);
    expect(okOut.context.pins.map((p) => p.pinNumber)).toEqual(["2", "5", "7", "9"]);
  });

  it("extracts zero-spec L2 candidate C-ID and designator from natural language prompts", () => {
    const parsed = parseHardwarePromptIntent(
      "把 U1 换成国产 40V 芯洲 SCT2430STER (C509397)，按 24V 工业输入核验并重算分压",
      { hasL2Spec: false },
    );
    expect(parsed.intent).toBe("l2_cross_model_buck");
    expect(parsed.candidateLcscId).toBe("C509397");
    expect(parsed.targetDesignator).toBe("U1");
    expect(parsed.overrideVinV).toBe(24);
  });
});
