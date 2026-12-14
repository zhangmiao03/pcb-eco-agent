import type { EcoLockAudit, EcoTransactionReport } from "./types.js";

/**
 * Empirically calibrated float tolerance (mil) based on LCEDA-Pro v4.1.128
 * rollbackCommandGroup floating-point noise (~4e-13 mil).
 */
export const DEFAULT_DRIFT_TOLERANCE_MIL = 1e-6;

export interface PlacementCoord {
  designator: string;
  x: number;
  y: number;
  rotation?: number;
  layer?: number;
}

export function auditLockedZoneDrift(
  before: PlacementCoord[],
  after: PlacementCoord[],
  lockedDesignators: Set<string>,
  toleranceMil = DEFAULT_DRIFT_TOLERANCE_MIL,
): EcoLockAudit {
  const afterMap = new Map<string, PlacementCoord>();
  for (const p of after) {
    afterMap.set(p.designator, p);
  }

  let lockedCount = 0;
  let maxDriftMil = 0;
  const driftedPrimitives: string[] = [];

  for (const b of before) {
    if (!lockedDesignators.has(b.designator)) continue;
    lockedCount++;
    const a = afterMap.get(b.designator);
    if (!a) {
      driftedPrimitives.push(`${b.designator} (missing after sync)`);
      maxDriftMil = Math.max(maxDriftMil, Infinity);
      continue;
    }
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    const drift = Math.max(dx, dy);
    if (drift > maxDriftMil) {
      maxDriftMil = drift;
    }
    if (drift > toleranceMil) {
      driftedPrimitives.push(
        `${b.designator} (dx=${dx.toFixed(6)}, dy=${dy.toFixed(6)} mil)`,
      );
    }
  }

  return {
    lockedCount,
    driftedCount: driftedPrimitives.length,
    maxDriftMil: Number.isFinite(maxDriftMil) ? Math.round(maxDriftMil * 1e9) / 1e9 : maxDriftMil,
    driftedPrimitives,
  };
}

export function formatEcoReportMarkdown(report: EcoTransactionReport): string {
  const b = report.beforeSummary;
  const a = report.afterSummary;
  const v = report.verification;

  const statusBadge = report.committed
    ? "✅ 已提交固化（COMMITTED）"
    : report.rolledBack
      ? `↩️ 已触发事务回滚（ROLLED BACK：${report.rollbackReason ?? "校验未通过"}）`
      : "❌ 执行中止";

  const lines: string[] = [
    `# ECO 工程变更与闭环验收报告`,
    ``,
    `- **Run ID**：\`${report.runId}\``,
    `- **事务状态**：${statusBadge}`,
    `- **改版目标**：\`${report.target}\``,
    `- **输入工程**：\`${report.projectPath}\``,
    ...(report.outputProjectPath ? [`- **输出工程**：\`${report.outputProjectPath}\``] : []),
    `- **生成时间**：${report.createdAt}`,
    ``,
    `## 一、改版前后量化对照`,
    ``,
    `| 指标 | 改版前（Before） | 改版后（After） | 变化 |`,
    `|---|---:|---:|---|`,
    `| BOM 器件总数 | ${b.totalBomParts} | ${a?.totalBomParts ?? "—"} | ${a ? (a.totalBomParts === b.totalBomParts ? "保持一致" : `${a.totalBomParts - b.totalBomParts}`) : "—"} |`,
    `| 基础库器件数（Basic Part） | ${b.basicPartCount} (${b.currentBasicRatePct}%) | ${a ? `${a.basicPartCount} (${a.currentBasicRatePct}%)` : "—"} | ${a ? `+${a.basicPartCount - b.basicPartCount} 颗 (+${(a.currentBasicRatePct - b.currentBasicRatePct).toFixed(1)}%)` : "—"} |`,
    `| 扩展库唯一料号数（Extended SKU） | ${b.uniqueExtendedSkus} | ${a?.uniqueExtendedSkus ?? "—"} | ${a ? `${a.uniqueExtendedSkus - b.uniqueExtendedSkus} 种` : "—"} |`,
    `| 预估节省 SMT 扩展库换料费 | ¥0 | **¥${b.estimatedFeederFeeSavedCny}** | 按参考标准 ¥${b.extendedFeederFeeRateCny}/种 |`,
    ``,
  ];

  if (v) {
    lines.push(
      `## 二、三重闭环复验与锁定区审计`,
      ``,
      `| 校验项 | 改前基线 | 改后结果 | 结论 |`,
      `|---|---:|---:|---|`,
      `| 锁定区坐标零漂移（容差 ≤ 1e-6 mil） | 锁定 ${v.lockAudit.lockedCount} 颗 | 漂移 ${v.lockAudit.driftedCount} 颗（最大 ${v.lockAudit.maxDriftMil} mil） | ${v.lockAudit.driftedCount === 0 ? "✅ PASS" : "❌ FAIL"} |`,
      `| 原理图 ERC/DRC（\`SCH_Drc\`） | ${v.schDrcBeforeCount} 条 | ${v.schDrcAfterCount} 条（Δ=${v.schDrcDelta}） | ${v.schDrcPassed ? "✅ PASS (0 新增)" : "❌ FAIL"} |`,
      `| PCB DRC（\`PCB_Drc.checkDetailed\`） | ${v.pcbDrcBeforeCount} 条 | ${v.pcbDrcAfterCount} 条（Δ=${v.pcbDrcDelta}） | ${v.pcbDrcPassed && !v.pcbDrcIncomplete ? "✅ PASS (0 新增)" : "❌ FAIL"} |`,
      `| 未连接飞线（\`getRatlines\`） | ${v.ratlinesBefore} 条 | ${v.ratlinesAfter} 条（Δ=${v.unroutedRatlinesDelta}） | ${v.unroutedRatlinesDelta <= 0 ? "✅ PASS (0 新增)" : "❌ FAIL"} |`,
      `| 源文件格式校验（\`format validate\`） | — | ${v.formatValidateErrors} 错误 | ${v.formatValidatePassed ? "✅ PASS" : "❌ FAIL"} |`,
      ``,
    );
  }

  lines.push(
    `## 三、已执行替换明细（共 ${report.appliedChanges.length} 颗）`,
    ``,
    `| 位号 | 原立创编号 | 原器件 | 新立创编号（Basic） | 新器件 | 写入方式 | PCB 位置漂移 (mil) |`,
    `|---|---|---|---|---|---|---:|`,
  );
  for (const c of report.appliedChanges) {
    lines.push(
      `| ${c.designator} | ${c.fromLcscId ?? "—"} | ${c.fromName} | **${c.toLcscId}** | ${c.toName} | \`${c.method}\` | ${c.driftMil.toFixed(6)} |`,
    );
  }

  if (report.guardedItems.length > 0) {
    lines.push(
      ``,
      `## 四、安全护栏拦截与待人工/L2 决策项（共 ${report.guardedItems.length} 颗）`,
      ``,
      `| 位号 | 原立创编号 | 原器件 | 动作类别 | 拦截/保留说明 |`,
      `|---|---|---|---|---|`,
    );
    for (const g of report.guardedItems) {
      lines.push(
        `| ${g.designator} | ${g.lcscId ?? "—"} | ${g.name} | \`${g.action}\` | ${[...g.reasons, ...g.marginViolations].join("；")} |`,
      );
    }
  }

  return lines.join("\n");
}
