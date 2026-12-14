import { describe, expect, it } from "vitest";
import { checkVendorReadiness, parseHardwarePromptIntent } from "./harness-protocol.js";

describe("MiiMiao-style Hardware Harness Protocol", () => {
  it("extracts 24V Vin override, 5.0V Vout override, +125C temp, and read-only constraints from natural language", () => {
    const p24 = parseHardwarePromptIntent("如果输入电压升到 24V 还能用这颗芯片吗？", {
      hasL2Spec: true,
    });
    expect(p24.intent).toBe("l2_cross_model_buck");
    expect(p24.overrideVinV).toBe(24);

    const p5 = parseHardwarePromptIntent("把输出电压调成 5.0V 重算一下立创基础库分压电阻", {
      hasL2Spec: true,
    });
    expect(p5.intent).toBe("l2_cross_model_buck");
    expect(p5.overrideVoutV).toBe(5);

    const pWide = parseHardwarePromptIntent("如果要求 +125℃ 工业宽温工况会怎么处理？", {
      hasL2Spec: true,
    });
    expect(pWide.overrideTempMaxC).toBe(125);
    expect(pWide.targetProfile).toBe("wide-temp-margin");

    const pRo = parseHardwarePromptIntent("帮我只诊断一下 BOM 基础库占比，不要改图");
    expect(pRo.readOnlyRequested).toBe(true);
    expect(pRo.intent).toBe("diagnose_bom");

    const pSmt = parseHardwarePromptIntent("帮我导出 JLCPCB 投产包、Gerber 和坐标文件，准备 SMT 下单");
    expect(pSmt.intent).toBe("export_smt_pack");
  });

  it("enforces fail-closed provider readiness without silent vendor fallback", () => {
    expect(checkVendorReadiness("deterministic", false).ready).toBe(true);
    const blocked = checkVendorReadiness("deepseek", false);
    expect(blocked.ready).toBe(false);
    expect(blocked.blockReason).toContain("不静默回退");

    const byok = checkVendorReadiness("deepseek", false, "sk-temp-session-key");
    expect(byok.ready).toBe(true);
  });
});
