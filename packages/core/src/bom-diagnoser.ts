import { findBasicPassiveMatch } from "./basic-catalog.js";
import type {
  BomDiagnosticItem,
  BomDiagnosticReport,
  BomPartRecord,
  EcoVariantTarget,
} from "./types.js";

export interface DiagnoseBomOptions {
  projectPath: string;
  target: EcoVariantTarget;
  resolverMode: "live-eda" | "offline-snapshot" | "hybrid";
  /** Reference JLC SMT extended feeder fee in CNY per unique extended SKU (default 20 CNY) */
  extendedFeederFeeRateCny?: number;
  /** Assumed board max rail voltage for capacitor derating check (default 5V) */
  nominalRailVoltageV?: number;
}

export function diagnoseBom(
  parts: BomPartRecord[],
  options: DiagnoseBomOptions,
): BomDiagnosticReport {
  const feederRate = options.extendedFeederFeeRateCny ?? 20;
  const railV = options.nominalRailVoltageV ?? 5.0;
  const bomParts = parts.filter((p) => p.addIntoBom !== false);

  const items: BomDiagnosticItem[] = [];
  const uniqueAllSkus = new Set<string>();
  const uniqueExtendedSkus = new Set<string>();
  const l1UniqueExtendedSkus = new Set<string>();

  let basicPartCount = 0;
  let extendedPartCount = 0;
  let unknownClassCount = 0;
  let l1ConvergeableParts = 0;
  let l2CrossModelParts = 0;
  let discontinuedParts = 0;
  let marginRiskParts = 0;

  for (const part of bomParts) {
    const skuKey = part.lcscId || `${part.name}::${part.footprint ?? ""}`;
    uniqueAllSkus.add(skuKey);

    if (part.partClass === "Basic Part") basicPartCount++;
    else if (part.partClass === "Extended Part") {
      extendedPartCount++;
      uniqueExtendedSkus.add(skuKey);
    } else {
      unknownClassCount++;
    }

    const reasons: string[] = [];
    const marginViolations: string[] = [];

    // 1. Margin & wide-temp checks
    if (options.target === "wide-temp-margin") {
      if (part.specs.tempMinC !== undefined && part.specs.tempMinC > -40) {
        marginViolations.push(`低温规格 ${part.specs.tempMinC}℃ 未达到工业宽温 -40℃`);
      }
      if (part.specs.tempMaxC !== undefined && part.specs.tempMaxC < 125) {
        marginViolations.push(`高温规格 ${part.specs.tempMaxC}℃ 未达到工业宽温 +125℃`);
      }
    }
    if (part.passive?.kind === "capacitor" && part.passive.voltageRatingV !== undefined) {
      if (part.passive.voltageRatingV < railV * 2) {
        marginViolations.push(
          `电容耐压 ${part.passive.voltageRatingV}V < 2×母线电压 (${(railV * 2).toFixed(1)}V) 降额建议`,
        );
      }
    }
    if (marginViolations.length > 0) {
      marginRiskParts++;
    }

    // 2. Discontinued / out-of-stock check
    if (part.discontinued || part.inStock === false) {
      discontinuedParts++;
      l2CrossModelParts++;
      reasons.push(part.discontinued ? "器件已标注停产/EOL，必须执行跨型号替代" : "立创商城当前缺货，需执行跨型号现货替代");
      items.push({
        designator: part.designator,
        lcscId: part.lcscId,
        name: part.name,
        footprint: part.footprint,
        partClass: part.partClass,
        action: "L2_CROSS_MODEL_ECO",
        severity: "critical",
        reasons,
        marginViolations,
      });
      continue;
    }

    // 3. L1 Extended or unassigned passive -> verified Basic Part exact convergence
    if (part.partClass !== "Basic Part" && part.passive) {
      const requiredV =
        part.passive.kind === "capacitor"
          ? Math.max(part.passive.voltageRatingV ?? 0, railV * 2)
          : undefined;
      const basicMatch = findBasicPassiveMatch(part.passive, part.footprint, requiredV);
      if (basicMatch) {
        l1ConvergeableParts++;
        if (part.partClass === "Extended Part") {
          l1UniqueExtendedSkus.add(skuKey);
        }
        reasons.push(
          part.partClass === "Extended Part"
            ? `扩展库 ${part.passive.displayValue} (${part.footprint}) 可无损收敛至立创基础库 ${basicMatch.lcscId} (${basicMatch.name})`
            : `未绑定/泛用阻容 ${part.passive.displayValue} (${part.footprint ?? "通用"}) 可直接对齐立创基础库 ${basicMatch.lcscId} (${basicMatch.name})`,
        );
        items.push({
          designator: part.designator,
          lcscId: part.lcscId,
          name: part.name,
          footprint: part.footprint,
          partClass: part.partClass,
          action: "L1_BASIC_CONVERGE",
          severity: "warn",
          recommendedLcscId: basicMatch.lcscId,
          recommendedName: basicMatch.name,
          recommendedPartClass: "Basic Part",
          reasons,
          marginViolations,
        });
        continue;
      }

      // Check if an exact value+footprint Basic Part exists but was blocked by the voltage-downgrade safety guardrail
      const lowerVoltageCandidate = findBasicPassiveMatch(part.passive, part.footprint, undefined);
      if (
        lowerVoltageCandidate &&
        requiredV !== undefined &&
        lowerVoltageCandidate.voltageRatingV !== undefined &&
        lowerVoltageCandidate.voltageRatingV < requiredV
      ) {
        items.push({
          designator: part.designator,
          lcscId: part.lcscId,
          name: part.name,
          footprint: part.footprint,
          partClass: part.partClass,
          action: "MANUAL_REVIEW",
          severity: "warn",
          reasons: [
            `存在同规格基础库 ${lowerVoltageCandidate.lcscId} (${lowerVoltageCandidate.voltageRatingV}V)，但低于原件耐压要求 (${requiredV}V)，触发「禁止耐压降级」安全护栏拦截`,
          ],
          marginViolations,
        });
        continue;
      }
    }

    // 4. Extended active IC -> L2 Cross-model ECO candidate
    const isActiveIc = /^(U|IC|Q|D)/i.test(part.designator);
    if (part.partClass === "Extended Part" && isActiveIc) {
      l2CrossModelParts++;
      reasons.push("扩展库有源芯片/半导体，需结合 Datasheet 核验是否可进行 L2 跨型号现货/国产替料");
      items.push({
        designator: part.designator,
        lcscId: part.lcscId,
        name: part.name,
        footprint: part.footprint,
        partClass: part.partClass,
        action: "L2_CROSS_MODEL_ECO",
        severity: options.target === "domestic-stock" ? "critical" : "warn",
        reasons,
        marginViolations,
      });
      continue;
    }

    // 5. Margin upgrade needed even on Basic Part (e.g. under-rated capacitor for 12V rail)
    if (marginViolations.length > 0) {
      const upgradeMatch =
        part.passive?.kind === "capacitor"
          ? findBasicPassiveMatch(part.passive, part.footprint, railV * 2)
          : undefined;
      const canUpgrade = upgradeMatch && upgradeMatch.lcscId !== part.lcscId;
      items.push({
        designator: part.designator,
        lcscId: part.lcscId,
        name: part.name,
        footprint: part.footprint,
        partClass: part.partClass,
        action: "MARGIN_UPGRADE",
        severity: "warn",
        recommendedLcscId: canUpgrade ? upgradeMatch.lcscId : undefined,
        recommendedName: canUpgrade ? upgradeMatch.name : undefined,
        recommendedPartClass: canUpgrade ? "Basic Part" : undefined,
        reasons: canUpgrade
          ? [
              `检测到耐压/温区裕量风险，可原位升级为高耐压基础库 ${upgradeMatch.lcscId} (${upgradeMatch.name}, ${upgradeMatch.voltageRatingV}V)`,
            ]
          : ["存在电气耐压或工作温度裕量风险，建议定向升级"],
        marginViolations,
      });
      continue;
    }

    // 6. Basic Part compliant or manual review
    if (part.partClass === "Basic Part") {
      items.push({
        designator: part.designator,
        lcscId: part.lcscId,
        name: part.name,
        footprint: part.footprint,
        partClass: part.partClass,
        action: "KEEP_BASIC",
        severity: "info",
        reasons: ["已命中立创基础库，保持不变"],
        marginViolations: [],
      });
    } else {
      items.push({
        designator: part.designator,
        lcscId: part.lcscId,
        name: part.name,
        footprint: part.footprint,
        partClass: part.partClass,
        action: "MANUAL_REVIEW",
        severity: "warn",
        reasons: ["未在内置基础库序列命中精确平替或缺少立创 C 编号，建议联网检索/人工复核"],
        marginViolations,
      });
    }
  }

  const totalBomParts = bomParts.length;
  const currentBasicRatePct =
    totalBomParts > 0 ? Math.round((basicPartCount / totalBomParts) * 1000) / 10 : 0;
  const projectedBasicRatePct =
    totalBomParts > 0
      ? Math.round(((basicPartCount + l1ConvergeableParts) / totalBomParts) * 1000) / 10
      : 0;

  return {
    projectPath: options.projectPath,
    target: options.target,
    generatedAt: new Date().toISOString(),
    resolverMode: options.resolverMode,
    summary: {
      totalBomParts,
      uniqueSkus: uniqueAllSkus.size,
      basicPartCount,
      extendedPartCount,
      unknownClassCount,
      uniqueExtendedSkus: uniqueExtendedSkus.size,
      l1ConvergeableParts,
      l1ConvergeableUniqueSkus: l1UniqueExtendedSkus.size,
      l2CrossModelParts,
      discontinuedParts,
      marginRiskParts,
      currentBasicRatePct,
      projectedBasicRatePct,
      extendedFeederFeeRateCny: feederRate,
      estimatedFeederFeeSavedCny: l1UniqueExtendedSkus.size * feederRate,
    },
    items,
  };
}

export function formatDiagnosticMarkdown(report: BomDiagnosticReport): string {
  const s = report.summary;
  const lines: string[] = [
    `# BOM 供应链齐套与裕量诊断报告`,
    ``,
    `- **工程路径**：\`${report.projectPath}\``,
    `- **改版目标**：\`${report.target}\``,
    `- **解析模式**：\`${report.resolverMode}\``,
    `- **BOM 器件总数**：${s.totalBomParts} 颗（唯一料号 ${s.uniqueSkus} 种）`,
    `- **当前基础库占比**：${s.currentBasicRatePct}%（Basic: ${s.basicPartCount} / Extended: ${s.extendedPartCount} / Unknown: ${s.unknownClassCount}）`,
    `- **L1 一键基础库收敛后预计占比**：**${s.projectedBasicRatePct}%**（可平替 ${s.l1ConvergeableParts} 颗 / ${s.l1ConvergeableUniqueSkus} 种扩展库料号）`,
    `- **预估节省 SMT 扩展库换料费**：**¥${s.estimatedFeederFeeSavedCny}**（按参考标准 ¥${s.extendedFeederFeeRateCny}/种计算）`,
    `- **L2 跨型号芯片替料 / 停产风险项**：${s.l2CrossModelParts} 颗（其中停产/缺货 ${s.discontinuedParts} 颗）`,
    `- **耐压 / 宽温裕量告警项**：${s.marginRiskParts} 颗`,
    ``,
    `## 逐位号诊断明细`,
    ``,
    `| 位号 | 原立创编号 | 原器件 | 封装 | 库类别 | 建议动作 | 推荐基础库料号 | 说明 |`,
    `|---|---|---|---|---|---|---|---|`,
  ];

  for (const item of report.items) {
    const rec = item.recommendedLcscId ? `${item.recommendedLcscId} (${item.recommendedName ?? ""})` : "—";
    const note = [...item.reasons, ...item.marginViolations].join("；");
    lines.push(
      `| ${item.designator} | ${item.lcscId ?? "—"} | ${item.name} | ${item.footprint ?? "—"} | ${item.partClass} | \`${item.action}\` | ${rec} | ${note} |`,
    );
  }
  return lines.join("\n");
}
