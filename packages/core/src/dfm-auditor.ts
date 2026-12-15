export type DfmSeverity = "blocker" | "cost_adder" | "warning" | "pass";

export interface DfmTraceSegment {
  layerId: number;
  widthMil: number;
  netName?: string;
}

export interface DfmViaPoint {
  xMil: number;
  yMil: number;
  drillMil: number;
  outerMil: number;
  netName?: string;
}

export interface DfmPadRect {
  designator: string;
  layerId: number;
  xMil: number;
  yMil: number;
  widthMil: number;
  heightMil: number;
  holeMil: number;
}

export interface DfmComponentBox {
  designator: string;
  layerId: number;
  xMil: number;
  yMil: number;
  footprint?: string;
}

export interface DfmBoardOutlineBbox {
  minXMil: number;
  minYMil: number;
  maxXMil: number;
  maxYMil: number;
  widthMm: number;
  heightMm: number;
}

export interface PcbDfmGeometryInput {
  projectPath: string;
  pcbName: string;
  copperLayerCount: number;
  boardThicknessMm?: number;
  copperWeightOz?: number;
  outline?: DfmBoardOutlineBbox;
  traces: DfmTraceSegment[];
  vias: DfmViaPoint[];
  pads: DfmPadRect[];
  components: DfmComponentBox[];
  silkHeightsMil: number[];
  ratlinesCount?: number;
  drcErrorsCount?: number;
}

export interface DfmFinding {
  ruleId: string;
  title: string;
  severity: DfmSeverity;
  measured: string;
  limit: string;
  estimatedSurchargeCny?: number;
  affectedItems: string[];
  suggestion: string;
}

export interface DfmAuditReport {
  projectPath: string;
  pcbName: string;
  manufacturable: boolean;
  overallStatus: "PASS" | "COST_WARNING" | "BLOCKED";
  summary: {
    copperLayerCount: number;
    boardSizeMm: string | null;
    boardThicknessMm: number | null;
    topPartsCount: number;
    bottomPartsCount: number;
    minTraceMil: number | null;
    minViaDrillMm: number | null;
    minAnnularRingMm: number | null;
    viaInPadCount: number;
    blockerCount: number;
    costAdderCount: number;
    warningCount: number;
    estimatedExtraFeeCny: number;
  };
  findings: DfmFinding[];
}

const MIL_TO_MM = 0.0254;
const COURTYARD_PROXIMITY_MIL = 25;
const EDGE_BLOCKER_MM = 0.3;
const EDGE_WARN_MM = 1.0;

/**
 * Audit extracted PCB geometry against JLCPCB manufacturing capability limits
 * and common prototyping cost-adders (board size >100mm, 4+ layers, double-sided SMT,
 * fine trace <5mil, small drill <0.3mm, via-in-pad, board-edge clearance).
 */
export function auditPcbDfm(input: PcbDfmGeometryInput): DfmAuditReport {
  const findings: DfmFinding[] = [];
  const layers = Math.max(1, input.copperLayerCount);

  const traceWidthsMil = input.traces.map((t) => t.widthMil).filter((w) => Number.isFinite(w) && w > 0);
  const minTraceMil = traceWidthsMil.length > 0 ? Math.min(...traceWidthsMil) : null;

  const viaDrillsMm = input.vias.map((v) => v.drillMil * MIL_TO_MM).filter((d) => Number.isFinite(d) && d > 0);
  const minViaDrillMm = viaDrillsMm.length > 0 ? Math.min(...viaDrillsMm) : null;

  const annularRingsMm = input.vias
    .map((v) => ((v.outerMil - v.drillMil) / 2) * MIL_TO_MM)
    .filter((r) => Number.isFinite(r) && r >= 0);
  const minAnnularRingMm = annularRingsMm.length > 0 ? Math.min(...annularRingsMm) : null;

  const topPartsCount = input.components.filter((c) => c.layerId === 1).length;
  const bottomPartsCount = input.components.filter((c) => c.layerId === 2).length;

  // 1. Board Outline & JLCPCB 100x100mm special tier
  if (!input.outline || input.outline.widthMm <= 0 || input.outline.heightMm <= 0) {
    findings.push({
      ruleId: "DFM_OUTLINE_MISSING",
      title: "板框层（Board Outline）完整性",
      severity: "warning",
      measured: "未检测到闭合板框坐标",
      limit: "须包含闭合 Board Outline 图元",
      affectedItems: [],
      suggestion: "在嘉立创EDA BoardOutline 层绘制闭合板框后再导出 Gerber",
    });
  } else if (input.outline.widthMm > 100 || input.outline.heightMm > 100) {
    findings.push({
      ruleId: "DFM_SIZE_OVER_100MM",
      title: "板卡尺寸超出 100×100mm 特价打样区间",
      severity: "cost_adder",
      measured: `${input.outline.widthMm.toFixed(1)} × ${input.outline.heightMm.toFixed(1)} mm`,
      limit: "≤ 100.0 × 100.0 mm",
      estimatedSurchargeCny: 30,
      affectedItems: [],
      suggestion: "若结构允许，收紧板框至 100×100mm 以内可享嘉立创基础打样特价/券",
    });
  }

  // 2. Copper Layers & Thickness
  if (layers >= 4) {
    findings.push({
      ruleId: "DFM_MULTILAYER",
      title: "多层板工艺识别",
      severity: "cost_adder",
      measured: `${layers} 层板`,
      limit: "2 层 FR-4 成本最低（4 层起标准计价不同）",
      estimatedSurchargeCny: 50,
      affectedItems: [],
      suggestion: "确认需要多层阻抗/供电平面；4 层打样请提前确认沉金/过孔塞油选项",
    });
  }

  if (
    input.boardThicknessMm !== undefined &&
    (input.boardThicknessMm < 0.8 || input.boardThicknessMm > 2.0)
  ) {
    findings.push({
      ruleId: "DFM_THICKNESS_SPECIAL",
      title: "非常规板厚加价检查",
      severity: "cost_adder",
      measured: `${input.boardThicknessMm.toFixed(2)} mm`,
      limit: "常规免费/低价档：0.8 – 2.0 mm（默认 1.6mm）",
      estimatedSurchargeCny: 40,
      affectedItems: [],
      suggestion: "无超薄结构限制建议选用标准 1.6mm FR-4",
    });
  }

  // 3. Minimum Trace Width
  if (minTraceMil !== null) {
    if (minTraceMil < 3.5) {
      const bad = input.traces
        .filter((t) => t.widthMil < 3.5)
        .map((t) => `${t.netName || "NO_NET"}(${t.widthMil.toFixed(2)}mil)`)
        .slice(0, 6);
      findings.push({
        ruleId: "DFM_TRACE_MIN_BLOCKER",
        title: "线宽低于嘉立创工艺极限",
        severity: "blocker",
        measured: `${minTraceMil.toFixed(2)} mil`,
        limit: "≥ 3.5 mil (0.089 mm)",
        affectedItems: bad,
        suggestion: "将过细走线加粗至 ≥ 5 mil（信号线）或 ≥ 15 mil（电源路径）",
      });
    } else if (layers <= 2 && minTraceMil < 5.0) {
      const fine = input.traces
        .filter((t) => t.widthMil < 5.0)
        .map((t) => `${t.netName || "NO_NET"}(${t.widthMil.toFixed(2)}mil)`)
        .slice(0, 6);
      findings.push({
        ruleId: "DFM_TRACE_FINE_SURCHARGE",
        title: "双面板细线宽触发精密工艺加价",
        severity: "cost_adder",
        measured: `${minTraceMil.toFixed(2)} mil`,
        limit: "2 层板常规免加价 ≥ 5.0 mil (0.127 mm)",
        estimatedSurchargeCny: 30,
        affectedItems: fine,
        suggestion: "将 < 5 mil 走线调整为 ≥ 6 mil 以规避精密线路工程费",
      });
    }
  }

  // 4. Via Drill & Annular Ring
  if (minViaDrillMm !== null) {
    if (minViaDrillMm < 0.15) {
      findings.push({
        ruleId: "DFM_VIA_DRILL_BLOCKER",
        title: "过孔内径低于机械钻孔极限",
        severity: "blocker",
        measured: `${minViaDrillMm.toFixed(3)} mm`,
        limit: "≥ 0.15 mm (推荐 ≥ 0.30 mm)",
        affectedItems: [],
        suggestion: "将过孔内径增大至 0.30 mm / 外径 0.60 mm",
      });
    } else if (layers <= 2 && minViaDrillMm < 0.295) {
      findings.push({
        ruleId: "DFM_VIA_SMALL_SURCHARGE",
        title: "小过孔 (< 0.3mm) 触发加价风险",
        severity: "cost_adder",
        measured: `${minViaDrillMm.toFixed(3)} mm`,
        limit: "2 层板经济免加价内径 ≥ 0.30 mm",
        estimatedSurchargeCny: 30,
        affectedItems: [],
        suggestion: "非 BGA 密集扇出区域建议统一采用 0.3mm/0.6mm 过孔",
      });
    }
  }

  if (minAnnularRingMm !== null && minAnnularRingMm < 0.1) {
    findings.push({
      ruleId: "DFM_ANNULAR_RING_BLOCKER",
      title: "过孔焊环宽度过窄（易破孔）",
      severity: "blocker",
      measured: `${minAnnularRingMm.toFixed(3)} mm`,
      limit: "≥ 0.10 mm (4 mil)",
      affectedItems: [],
      suggestion: "增大过孔外径（至少保证外径 ≥ 内径 + 0.25mm）",
    });
  }

  // 5. Via-in-Pad Detection (Vias landing on SMD pads trigger resin plug / capped process surcharges)
  const smdPads = input.pads.filter((p) => p.holeMil === 0 && p.widthMil > 0 && p.heightMil > 0);
  const viaInPadHits: string[] = [];
  for (const via of input.vias) {
    const hitPad = smdPads.find(
      (p) =>
        Math.abs(via.xMil - p.xMil) <= p.widthMil / 2 &&
        Math.abs(via.yMil - p.yMil) <= p.heightMil / 2,
    );
    if (hitPad) {
      viaInPadHits.push(`${hitPad.designator}@(${Math.round(via.xMil)},${Math.round(via.yMil)})`);
    }
  }
  if (viaInPadHits.length > 0) {
    findings.push({
      ruleId: "DFM_VIA_IN_PAD",
      title: "盘中孔检测（SMT 漏锡风险 / 树脂塞孔加价）",
      severity: "cost_adder",
      measured: `发现 ${viaInPadHits.length} 处过孔落在 SMD 焊盘内`,
      limit: "0 处盘中孔（除非选择盘中孔树脂塞孔电镀工艺）",
      estimatedSurchargeCny: 80,
      affectedItems: viaInPadHits.slice(0, 8),
      suggestion: "将盘中孔拉出焊盘外并加短引线连接，否则 SMT 贴片易立碑/空焊或产生塞孔费",
    });
  }

  // 6. Double-sided SMT
  if (topPartsCount > 0 && bottomPartsCount > 0) {
    findings.push({
      ruleId: "DFM_DOUBLE_SIDE_SMT",
      title: "双面 SMT 贴片钢网与换线费",
      severity: "cost_adder",
      measured: `顶层 ${topPartsCount} 颗 + 底层 ${bottomPartsCount} 颗`,
      limit: "单面贴片成本最优",
      estimatedSurchargeCny: 50,
      affectedItems: input.components
        .filter((c) => c.layerId === 2)
        .map((c) => c.designator)
        .slice(0, 8),
      suggestion: "打样阶段可将底层少数阻容移至顶层，省去第二张钢网与双面上料开机费",
    });
  }

  // 7. Board-Edge Clearance
  if (input.outline) {
    const edgeBlockers: string[] = [];
    const edgeWarns: string[] = [];
    for (const c of input.components) {
      const clearanceMm =
        Math.min(
          c.xMil - input.outline.minXMil,
          input.outline.maxXMil - c.xMil,
          c.yMil - input.outline.minYMil,
          input.outline.maxYMil - c.yMil,
        ) * MIL_TO_MM;
      if (clearanceMm < EDGE_BLOCKER_MM) {
        edgeBlockers.push(`${c.designator}(${clearanceMm.toFixed(2)}mm)`);
      } else if (clearanceMm < EDGE_WARN_MM) {
        edgeWarns.push(`${c.designator}(${clearanceMm.toFixed(2)}mm)`);
      }
    }
    if (edgeBlockers.length > 0) {
      findings.push({
        ruleId: "DFM_EDGE_CLEARANCE_BLOCKER",
        title: "器件过近板边/出界风险（V-CUT 铣边损伤）",
        severity: "blocker",
        measured: `${edgeBlockers.length} 颗器件距板边 < ${EDGE_BLOCKER_MM}mm`,
        limit: `≥ ${EDGE_BLOCKER_MM} mm（贴片推荐 ≥ 1.0mm）`,
        affectedItems: edgeBlockers.slice(0, 8),
        suggestion: "将靠近板边或超出板框的器件向内移动至少 1.0mm",
      });
    } else if (edgeWarns.length > 0) {
      findings.push({
        ruleId: "DFM_EDGE_CLEARANCE_WARN",
        title: "器件距板边偏近（拼板/V-CUT 风险）",
        severity: "warning",
        measured: `${edgeWarns.length} 颗器件距板边 < ${EDGE_WARN_MM}mm`,
        limit: `贴片推荐 ≥ ${EDGE_WARN_MM} mm`,
        affectedItems: edgeWarns.slice(0, 8),
        suggestion: "建议预留 ≥ 1.0mm 板边工艺边/避让距以保障自动分板安全",
      });
    }
  }

  // 8. Component Center Overlap
  const overlaps: string[] = [];
  for (let i = 0; i < input.components.length; i++) {
    for (let j = i + 1; j < input.components.length; j++) {
      const a = input.components[i];
      const b = input.components[j];
      if (a.layerId !== b.layerId) continue;
      const dist = Math.hypot(a.xMil - b.xMil, a.yMil - b.yMil);
      if (dist < COURTYARD_PROXIMITY_MIL) {
        overlaps.push(`${a.designator}<->${b.designator}(${dist.toFixed(1)}mil)`);
      }
    }
  }
  if (overlaps.length > 0) {
    findings.push({
      ruleId: "DFM_COMPONENT_COLLISION",
      title: "同层器件中心高度重合/空间碰撞",
      severity: "blocker",
      measured: `发现 ${overlaps.length} 对中心距 < ${COURTYARD_PROXIMITY_MIL} mil`,
      limit: `同层封装间隔 ≥ ${COURTYARD_PROXIMITY_MIL} mil`,
      affectedItems: overlaps.slice(0, 8),
      suggestion: "调整重叠器件位置并复查丝印与焊盘间距",
    });
  }

  // 9. Silkscreen readability
  const tinySilkCount = input.silkHeightsMil.filter((h) => h > 0 && h < 31.5).length;
  if (tinySilkCount > 0) {
    findings.push({
      ruleId: "DFM_SILKSCREEN_SMALL",
      title: "丝印字高偏小（印刷模糊风险）",
      severity: "warning",
      measured: `${tinySilkCount} 处丝印高度 < 0.8mm (31.5mil)`,
      limit: "嘉立创推荐丝印字高 ≥ 0.8mm (31.5mil) / 线宽 ≥ 6mil",
      affectedItems: [],
      suggestion: "将位号丝印字高调整至 ≥ 32 mil 以确保装配清晰可读",
    });
  }

  // 10. Ratlines & DRC
  if ((input.ratlinesCount ?? 0) > 0) {
    findings.push({
      ruleId: "DFM_UNROUTED_RATLINES",
      title: "PCB 仍存在未布通飞线",
      severity: "blocker",
      measured: `${input.ratlinesCount} 条飞线`,
      limit: "0 条飞线",
      affectedItems: [],
      suggestion: "务必先消除全部飞线并运行 DRC 后再导出 Gerber 投产",
    });
  }

  if ((input.drcErrorsCount ?? 0) > 0) {
    findings.push({
      ruleId: "DFM_DRC_ERRORS",
      title: "PCB 设计规则检查 (DRC) 未清零",
      severity: "blocker",
      measured: `${input.drcErrorsCount} 项错误`,
      limit: "0 项错误",
      affectedItems: [],
      suggestion: "在嘉立创EDA 修复全部 DRC 报错后再下单",
    });
  }

  const blockerCount = findings.filter((f) => f.severity === "blocker").length;
  const costAdderCount = findings.filter((f) => f.severity === "cost_adder").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const estimatedExtraFeeCny = findings.reduce((sum, f) => sum + (f.estimatedSurchargeCny ?? 0), 0);

  return {
    projectPath: input.projectPath,
    pcbName: input.pcbName,
    manufacturable: blockerCount === 0,
    overallStatus: blockerCount > 0 ? "BLOCKED" : costAdderCount > 0 ? "COST_WARNING" : "PASS",
    summary: {
      copperLayerCount: layers,
      boardSizeMm: input.outline
        ? `${input.outline.widthMm.toFixed(1)}×${input.outline.heightMm.toFixed(1)}`
        : null,
      boardThicknessMm: input.boardThicknessMm ?? null,
      topPartsCount,
      bottomPartsCount,
      minTraceMil: minTraceMil !== null ? Math.round(minTraceMil * 100) / 100 : null,
      minViaDrillMm: minViaDrillMm !== null ? Math.round(minViaDrillMm * 1000) / 1000 : null,
      minAnnularRingMm: minAnnularRingMm !== null ? Math.round(minAnnularRingMm * 1000) / 1000 : null,
      viaInPadCount: viaInPadHits.length,
      blockerCount,
      costAdderCount,
      warningCount,
      estimatedExtraFeeCny,
    },
    findings,
  };
}

export function formatDfmAuditMarkdown(report: DfmAuditReport): string {
  const s = report.summary;
  const badge =
    report.overallStatus === "PASS"
      ? "✅ PASS（满足嘉立创常规经济工艺，无打回/额外加价风险）"
      : report.overallStatus === "COST_WARNING"
        ? `⚠️ COST_WARNING（可生产，但存在 ${s.costAdderCount} 项加价工艺，预计额外 ¥${s.estimatedExtraFeeCny}）`
        : `🛑 BLOCKED（存在 ${s.blockerCount} 项不可制造硬阻断，需改板后再投产）`;

  const lines: string[] = [
    `# 嘉立创生产前 DFM 工艺审板报告 (${report.pcbName})`,
    ``,
    `- **审核结论**：${badge}`,
    `- **工程路径**：\`${report.projectPath}\``,
    `- **板层与尺寸**：${s.copperLayerCount} 层 · 尺寸 ${s.boardSizeMm ?? "未识别"} mm · 板厚 ${s.boardThicknessMm !== null ? `${s.boardThicknessMm.toFixed(2)} mm` : "默认 1.6 mm"}`,
    `- **贴片分布**：Top ${s.topPartsCount} 颗 / Bottom ${s.bottomPartsCount} 颗`,
    `- **线宽与过孔**：最小线宽 ${s.minTraceMil !== null ? `${s.minTraceMil} mil` : "—"} · 最小孔径 ${s.minViaDrillMm !== null ? `${s.minViaDrillMm} mm` : "—"} · 盘中孔 ${s.viaInPadCount} 处`,
    ``,
  ];

  if (report.findings.length === 0) {
    lines.push(`全部 10 项嘉立创 DFM 工艺规则均已通过，可直接一键导出 Gerber/BOM/CPL 投产。`);
  } else {
    lines.push(`| 级别 | 工艺规则 | 实测值 | 嘉立创标准 | 建议措施 |`);
    lines.push(`|---|---|---|---|---|`);
    for (const f of report.findings) {
      const icon = f.severity === "blocker" ? "🛑 阻断" : f.severity === "cost_adder" ? "💰 加价" : "⚠️ 提示";
      const affected = f.affectedItems.length > 0 ? ` [${f.affectedItems.slice(0, 3).join(", ")}]` : "";
      lines.push(`| ${icon} | ${f.title} | ${f.measured}${affected} | ${f.limit} | ${f.suggestion} |`);
    }
  }
  return lines.join("\n");
}
