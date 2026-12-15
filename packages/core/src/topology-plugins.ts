import { checkElectricalSafetyMargin, solveBasicPartFeedbackDivider } from "./formula-engine.js";
import type { FeedbackDividerSolution } from "./types.js";

export type TopologyPluginId =
  | "buck-regulator"
  | "ldo-regulator"
  | "interface-transceiver"
  | "power-mosfet";

export interface TopologyPinNet {
  pinNumber: string;
  pinName: string;
  net: string;
}

export interface TopologyComponentSummary {
  designator: string;
  partName: string;
  lcscId?: string;
  footprint?: string;
  pins: TopologyPinNet[];
}

export interface TopologyDetectionMatch {
  pluginId: TopologyPluginId;
  topologyLabel: string;
  designator: string;
  partName: string;
  lcscId?: string;
  detectedProtocol?: string;
  matchedRoles: string[];
  pinCount: number;
}

export interface CandidateChipSummary {
  lcscId: string;
  partName: string;
  footprint?: string;
  vinMaxV?: number;
  ioutMaxA?: number;
  vrefV?: number;
  fixedVoutV?: number;
  dropoutV?: number;
  vccNomV?: number;
  interfaceProtocol?: "rs485" | "can" | "usb-uart";
  mosfetChannel?: "N" | "P";
  vgsThV?: number;
  rdsOnMohm?: number;
  tempMinC?: number;
  tempMaxC?: number;
  pins: Array<{ pinNumber: string; pinName: string }>;
}

export interface TopologyReplacementRequest {
  sourceComponent: TopologyComponentSummary;
  candidate: CandidateChipSummary;
  circuitMaxVinV: number;
  circuitMinVinV?: number;
  circuitTargetVoutV?: number;
  circuitMaxIoutA: number;
  gateDriveV?: number;
  requiredTempMinC?: number;
  requiredTempMaxC?: number;
  sourceChannel?: "N" | "P";
  sourceVccNomV?: number;
  fbFootprint?: string;
}

export interface TopologyReplacementPlan {
  pluginId: TopologyPluginId;
  topologyLabel: string;
  designator: string;
  approved: boolean;
  safetyViolations: string[];
  warnings: string[];
  newPinNetMap: Record<string, string>;
  ncPinNumbers: string[];
  dividerSolution?: FeedbackDividerSolution;
  thermalNote?: string;
}

export interface TopologyReplacementPlugin {
  id: TopologyPluginId;
  label: string;
  detect(comp: TopologyComponentSummary): TopologyDetectionMatch | null;
  plan(req: TopologyReplacementRequest): TopologyReplacementPlan;
}

function normPinName(name: string): string {
  return name.trim().toUpperCase().replace(/[^A-Z0-9+-]/g, "");
}

function inferGenericRole(pinName: string): string {
  const n = normPinName(pinName);
  if (/^VIN$|^IN$|^VCC$|^VDD$|^PVIN$|^VBUS$/.test(n)) return "POWER_IN";
  if (/^VOUT$|^OUT$|^VO$/.test(n)) return "POWER_OUT";
  if (/^GND$|^VSS$|^PGND$|^AGND$|^EP$|^PAD$/.test(n)) return "GND";
  if (/^SW$|^LX$|^PH$/.test(n)) return "SW";
  if (/^FB$|^ADJ$|^VSNS$|^VSENSE$|^VFB$/.test(n)) return "FB";
  if (/^BST$|^BOOT$/.test(n)) return "BST";
  if (/^EN$|^SHDN$|^CE$/.test(n)) return "EN";
  if (/^A$|^RS485A$|^D\+$|^DP$|^CANH$/.test(n)) return "BUS_P";
  if (/^B$|^RS485B$|^D-$|^DM$|^CANL$/.test(n)) return "BUS_N";
  if (/^RO$|^RXD$|^RX$/.test(n)) return "UART_RX";
  if (/^DI$|^TXD$|^TX$/.test(n)) return "UART_TX";
  if (/^DE$|^RE$|^DERE$/.test(n)) return "DIR_CTRL";
  if (/^G$|^GATE$/.test(n)) return "GATE";
  if (/^D$|^DRAIN$/.test(n)) return "DRAIN";
  if (/^S$|^SOURCE$/.test(n)) return "SOURCE";
  return n;
}

function mapPinsByRole(
  sourcePins: TopologyPinNet[],
  candidatePins: Array<{ pinNumber: string; pinName: string }>,
): { newPinNetMap: Record<string, string>; ncPinNumbers: string[] } {
  const netByRole = new Map<string, string>();
  const gndNet = sourcePins.find((p) => inferGenericRole(p.pinName) === "GND")?.net || "GND";

  for (const sp of sourcePins) {
    if (!sp.net) continue;
    const role = inferGenericRole(sp.pinName);
    if (!netByRole.has(role)) netByRole.set(role, sp.net);
  }

  const newPinNetMap: Record<string, string> = {};
  const ncPinNumbers: string[] = [];

  for (const cp of candidatePins) {
    const role = inferGenericRole(cp.pinName);
    const exact = sourcePins.find((s) => normPinName(s.pinName) === normPinName(cp.pinName) && s.net)?.net;
    const matched = exact ?? netByRole.get(role) ?? (role === "GND" ? gndNet : undefined);
    if (matched) {
      newPinNetMap[cp.pinNumber] = matched;
    } else {
      ncPinNumbers.push(cp.pinNumber);
    }
  }
  return { newPinNetMap, ncPinNumbers };
}

function thermalBudgetWatts(footprint?: string): number {
  const f = (footprint ?? "").toUpperCase();
  if (f.includes("TO-252") || f.includes("DPAK") || f.includes("TO-220")) return 1.5;
  if (f.includes("SOT-223") || f.includes("ESOP") || f.includes("SOP-8")) return 1.0;
  if (f.includes("SOT-89")) return 0.6;
  return 0.3;
}

export const buckRegulatorPlugin: TopologyReplacementPlugin = {
  id: "buck-regulator",
  label: "Buck 降压开关稳压器",
  detect(comp) {
    if (!comp.designator.toUpperCase().startsWith("U")) return null;
    const roles = new Set(comp.pins.map((p) => inferGenericRole(p.pinName)));
    if (roles.has("FB") && roles.has("SW")) {
      return {
        pluginId: "buck-regulator",
        topologyLabel: "Buck 降压开关稳压器",
        designator: comp.designator,
        partName: comp.partName,
        lcscId: comp.lcscId,
        matchedRoles: [...roles],
        pinCount: comp.pins.length,
      };
    }
    return null;
  },
  plan(req) {
    const safetyViolations = checkElectricalSafetyMargin({
      circuitMaxVinV: req.circuitMaxVinV,
      circuitMaxIoutA: req.circuitMaxIoutA,
      requiredTempMinC: req.requiredTempMinC,
      requiredTempMaxC: req.requiredTempMaxC,
      candidateVinMaxV: req.candidate.vinMaxV ?? 0,
      candidateIoutMaxA: req.candidate.ioutMaxA ?? 0,
      candidateTempMinC: req.candidate.tempMinC ?? -40,
      candidateTempMaxC: req.candidate.tempMaxC ?? 85,
    });
    const warnings: string[] = [];
    let dividerSolution: FeedbackDividerSolution | undefined;
    if (req.circuitTargetVoutV && req.candidate.vrefV && req.circuitTargetVoutV > req.candidate.vrefV) {
      dividerSolution = solveBasicPartFeedbackDivider({
        targetVoutV: req.circuitTargetVoutV,
        vrefV: req.candidate.vrefV,
        footprint: req.fbFootprint ?? "0603",
      });
    } else if (!req.candidate.vrefV) {
      safetyViolations.push("候选 Buck 芯片缺少基准电压 Vref 参数，无法完成分压闭环重算。");
    }
    const { newPinNetMap, ncPinNumbers } = mapPinsByRole(req.sourceComponent.pins, req.candidate.pins);
    return {
      pluginId: "buck-regulator",
      topologyLabel: "Buck 降压开关稳压器",
      designator: req.sourceComponent.designator,
      approved: safetyViolations.length === 0,
      safetyViolations,
      warnings,
      newPinNetMap,
      ncPinNumbers,
      dividerSolution,
    };
  },
};

export const ldoRegulatorPlugin: TopologyReplacementPlugin = {
  id: "ldo-regulator",
  label: "LDO 线性稳压器",
  detect(comp) {
    if (!comp.designator.toUpperCase().startsWith("U")) return null;
    const roles = new Set(comp.pins.map((p) => inferGenericRole(p.pinName)));
    if (!roles.has("SW") && roles.has("POWER_IN") && roles.has("POWER_OUT") && roles.has("GND")) {
      return {
        pluginId: "ldo-regulator",
        topologyLabel: "LDO 线性稳压器",
        designator: comp.designator,
        partName: comp.partName,
        lcscId: comp.lcscId,
        matchedRoles: [...roles],
        pinCount: comp.pins.length,
      };
    }
    return null;
  },
  plan(req) {
    const safetyViolations = checkElectricalSafetyMargin({
      circuitMaxVinV: req.circuitMaxVinV,
      circuitMaxIoutA: req.circuitMaxIoutA,
      requiredTempMinC: req.requiredTempMinC,
      requiredTempMaxC: req.requiredTempMaxC,
      candidateVinMaxV: req.candidate.vinMaxV ?? 0,
      candidateIoutMaxA: req.candidate.ioutMaxA ?? 0,
      candidateTempMinC: req.candidate.tempMinC ?? -40,
      candidateTempMaxC: req.candidate.tempMaxC ?? 85,
    });
    const warnings: string[] = [];
    const targetVout = req.circuitTargetVoutV ?? req.candidate.fixedVoutV ?? 3.3;
    const minVin = req.circuitMinVinV ?? req.circuitMaxVinV;
    const dropoutV = req.candidate.dropoutV ?? 1.1;

    if (minVin - targetVout < dropoutV) {
      safetyViolations.push(
        `LDO 压差不足：最小压差 ${(minVin - targetVout).toFixed(2)}V < 器件压降要求 ${dropoutV}V，负载下将掉压失效。`,
      );
    }

    if (req.candidate.fixedVoutV && Math.abs(req.candidate.fixedVoutV - targetVout) > 0.05) {
      safetyViolations.push(
        `固定输出 LDO 电压不匹配：候选 ${req.candidate.fixedVoutV}V ≠ 目标 ${targetVout}V。`,
      );
    }

    const powerDissipationW = Math.max(0, (req.circuitMaxVinV - targetVout) * req.circuitMaxIoutA);
    const maxWatts = thermalBudgetWatts(req.candidate.footprint ?? req.sourceComponent.footprint);
    const thermalNote = `LDO 功耗 Pd = (${req.circuitMaxVinV}V - ${targetVout}V) × ${req.circuitMaxIoutA}A = ${powerDissipationW.toFixed(2)}W（封装热限 ${maxWatts.toFixed(2)}W）`;
    if (powerDissipationW > maxWatts) {
      safetyViolations.push(`LDO 过热阻断：${thermalNote}，超出封装自然散热能力，建议改用 Buck。`);
    }

    let dividerSolution: FeedbackDividerSolution | undefined;
    const hasFbPin = req.candidate.pins.some((p) => inferGenericRole(p.pinName) === "FB");
    if (hasFbPin && req.candidate.vrefV && targetVout > req.candidate.vrefV) {
      dividerSolution = solveBasicPartFeedbackDivider({
        targetVoutV: targetVout,
        vrefV: req.candidate.vrefV,
        footprint: req.fbFootprint ?? "0603",
      });
    }

    if ((req.candidate.partName || "").toUpperCase().includes("1117")) {
      warnings.push("AMS1117 等老一代 LDO 对输出电容 ESR 有下限要求（建议保留钽电容或 10uF MLCC + 串联小阻尼/核验稳定区）。");
    }

    const { newPinNetMap, ncPinNumbers } = mapPinsByRole(req.sourceComponent.pins, req.candidate.pins);
    return {
      pluginId: "ldo-regulator",
      topologyLabel: "LDO 线性稳压器",
      designator: req.sourceComponent.designator,
      approved: safetyViolations.length === 0,
      safetyViolations,
      warnings,
      newPinNetMap,
      ncPinNumbers,
      dividerSolution,
      thermalNote,
    };
  },
};

export const interfaceTransceiverPlugin: TopologyReplacementPlugin = {
  id: "interface-transceiver",
  label: "通信接口收发器 (RS485/CAN/USB)",
  detect(comp) {
    if (!comp.designator.toUpperCase().startsWith("U")) return null;
    const pinUpper = new Set(comp.pins.map((p) => normPinName(p.pinName)));
    if ((pinUpper.has("A") && pinUpper.has("B") && (pinUpper.has("RO") || pinUpper.has("DI"))) || (pinUpper.has("CANH") && pinUpper.has("CANL"))) {
      const protocol = pinUpper.has("CANH") ? "CAN" : "RS485";
      return {
        pluginId: "interface-transceiver",
        topologyLabel: "通信接口收发器 (RS485/CAN/USB)",
        designator: comp.designator,
        partName: comp.partName,
        lcscId: comp.lcscId,
        detectedProtocol: protocol,
        matchedRoles: [...pinUpper],
        pinCount: comp.pins.length,
      };
    }
    if ((pinUpper.has("D+") || pinUpper.has("DP")) && (pinUpper.has("TXD") || pinUpper.has("RXD"))) {
      return {
        pluginId: "interface-transceiver",
        topologyLabel: "通信接口收发器 (RS485/CAN/USB)",
        designator: comp.designator,
        partName: comp.partName,
        lcscId: comp.lcscId,
        detectedProtocol: "USB-UART",
        matchedRoles: [...pinUpper],
        pinCount: comp.pins.length,
      };
    }
    return null;
  },
  plan(req) {
    const safetyViolations: string[] = [];
    const warnings: string[] = [];
    const srcVcc = req.sourceVccNomV ?? req.circuitMaxVinV;
    const candVcc = req.candidate.vccNomV;

    if (candVcc && Math.abs(candVcc - srcVcc) > 0.6) {
      safetyViolations.push(
        `供电电平域冲突：原电路接口供电 ${srcVcc}V，候选收发器额定 ${candVcc}V（3.3V/5V 不兼容）`,
      );
    }
    if (req.candidate.vinMaxV !== undefined && req.candidate.vinMaxV < srcVcc) {
      safetyViolations.push(
        `耐压门禁阻断：接口供电 ${srcVcc}V > 候选极限耐压 ${req.candidate.vinMaxV}V`,
      );
    }
    if (
      req.requiredTempMaxC !== undefined &&
      req.candidate.tempMaxC !== undefined &&
      req.candidate.tempMaxC < req.requiredTempMaxC
    ) {
      safetyViolations.push(
        `温区门禁阻断：要求最高工作温度 +${req.requiredTempMaxC}℃，候选仅支持 +${req.candidate.tempMaxC}℃`,
      );
    }

    const { newPinNetMap, ncPinNumbers } = mapPinsByRole(req.sourceComponent.pins, req.candidate.pins);
    warnings.push("请核对总线侧 TVS 保护与上/下拉偏置电阻阻值，避免多节点挂载总线电容超标。");
    return {
      pluginId: "interface-transceiver",
      topologyLabel: "通信接口收发器 (RS485/CAN/USB)",
      designator: req.sourceComponent.designator,
      approved: safetyViolations.length === 0,
      safetyViolations,
      warnings,
      newPinNetMap,
      ncPinNumbers,
    };
  },
};

export const powerMosfetPlugin: TopologyReplacementPlugin = {
  id: "power-mosfet",
  label: "功率 MOSFET 开关管",
  detect(comp) {
    const roles = new Set(comp.pins.map((p) => inferGenericRole(p.pinName)));
    if (roles.has("GATE") && roles.has("DRAIN") && roles.has("SOURCE")) {
      return {
        pluginId: "power-mosfet",
        topologyLabel: "功率 MOSFET 开关管",
        designator: comp.designator,
        partName: comp.partName,
        lcscId: comp.lcscId,
        matchedRoles: [...roles],
        pinCount: comp.pins.length,
      };
    }
    return null;
  },
  plan(req) {
    const safetyViolations: string[] = [];
    const warnings: string[] = [];
    if (req.sourceChannel && req.candidate.mosfetChannel && req.sourceChannel !== req.candidate.mosfetChannel) {
      safetyViolations.push(
        `MOSFET 沟道极性冲突：原管为 ${req.sourceChannel}-Channel，候选为 ${req.candidate.mosfetChannel}-Channel`,
      );
    }
    const vdsMin = req.circuitMaxVinV * 1.3;
    if ((req.candidate.vinMaxV ?? 0) < vdsMin) {
      safetyViolations.push(
        `MOSFET Vds 耐压裕量不足：要求 ≥ ${vdsMin.toFixed(1)}V (1.3×${req.circuitMaxVinV}V)，候选仅 ${req.candidate.vinMaxV ?? 0}V`,
      );
    }
    const idMin = req.circuitMaxIoutA * 1.5;
    if ((req.candidate.ioutMaxA ?? 0) < idMin) {
      safetyViolations.push(
        `MOSFET Id 电流余量不足：要求 ≥ ${idMin.toFixed(1)}A (1.5×${req.circuitMaxIoutA}A)，候选仅 ${req.candidate.ioutMaxA ?? 0}A`,
      );
    }
    if (req.gateDriveV !== undefined && req.candidate.vgsThV !== undefined && req.candidate.vgsThV >= req.gateDriveV) {
      safetyViolations.push(
        `栅极开启阈值过高：Vgs(th)=${req.candidate.vgsThV}V ≥ 驱动电平 ${req.gateDriveV}V，无法完全导通`,
      );
    }

    const rdsOhm = (req.candidate.rdsOnMohm ?? 50) / 1000;
    const conductionW = req.circuitMaxIoutA * req.circuitMaxIoutA * rdsOhm;
    const maxWatts = thermalBudgetWatts(req.candidate.footprint ?? req.sourceComponent.footprint);
    const thermalNote = `MOSFET 导通损耗 I²·Rds(on) = ${conductionW.toFixed(3)}W（封装热限 ${maxWatts.toFixed(2)}W）`;
    if (conductionW > maxWatts) {
      safetyViolations.push(`MOSFET 导通发热超限：${thermalNote}`);
    }

    const { newPinNetMap, ncPinNumbers } = mapPinsByRole(req.sourceComponent.pins, req.candidate.pins);
    return {
      pluginId: "power-mosfet",
      topologyLabel: "功率 MOSFET 开关管",
      designator: req.sourceComponent.designator,
      approved: safetyViolations.length === 0,
      safetyViolations,
      warnings,
      newPinNetMap,
      ncPinNumbers,
      thermalNote,
    };
  },
};

export const DEFAULT_TOPOLOGY_PLUGINS: TopologyReplacementPlugin[] = [
  buckRegulatorPlugin,
  ldoRegulatorPlugin,
  interfaceTransceiverPlugin,
  powerMosfetPlugin,
];

export function detectCircuitTopologies(components: TopologyComponentSummary[]): TopologyDetectionMatch[] {
  const matches: TopologyDetectionMatch[] = [];
  for (const comp of components) {
    for (const plugin of DEFAULT_TOPOLOGY_PLUGINS) {
      const hit = plugin.detect(comp);
      if (hit) {
        matches.push(hit);
        break;
      }
    }
  }
  return matches;
}

export function planTopologyReplacement(req: TopologyReplacementRequest): TopologyReplacementPlan {
  for (const plugin of DEFAULT_TOPOLOGY_PLUGINS) {
    if (plugin.detect(req.sourceComponent)) {
      return plugin.plan(req);
    }
  }
  return buckRegulatorPlugin.plan(req);
}

export function formatTopologyPlanMarkdown(plan: TopologyReplacementPlan): string {
  const lines = [
    `# 多品类替料拓扑重构方案 (${plan.topologyLabel})`,
    `- **位号**：${plan.designator}`,
    `- **门禁裁决**：${plan.approved ? "✅ APPROVED（电气/热/极性硬门禁全部通过）" : "❌ REJECTED（已阻断不安全替换）"}`,
    ...(plan.thermalNote ? [`- **热功耗评估**：${plan.thermalNote}`] : []),
    ...(plan.dividerSolution
      ? [
          `- **基础库分压重算**：R1=${plan.dividerSolution.rTopOhm}Ω (${plan.dividerSolution.rTopLcscId}) / R2=${plan.dividerSolution.rBottomOhm}Ω (${plan.dividerSolution.rBottomLcscId}) → ${plan.dividerSolution.actualVoutV}V（误差 ${plan.dividerSolution.relativeErrorPct.toFixed(4)}%）`,
        ]
      : []),
    ...(plan.safetyViolations.length > 0
      ? [`- **阻断原因**：${plan.safetyViolations.join("；")}`]
      : []),
    ...(plan.warnings.length > 0 ? [`- **工程注意**：${plan.warnings.join("；")}`] : []),
    `- **重连引脚映射**：${Object.entries(plan.newPinNetMap).map(([pin, net]) => `Pin${pin}→${net}`).join(", ") || "无"}`,
  ];
  return lines.join("\n");
}
