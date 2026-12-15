import { randomUUID } from "node:crypto";
import type {
  BomDiagnosticReport,
  HarnessExecutionPlanV1,
  L2CrossModelInput,
  L2VerifiedEcoPlan,
} from "@pcb-eco/core";
import type { HarnessRunRecord } from "./types.js";

export function buildExecutionPlan(
  run: HarnessRunRecord,
  diagReport?: BomDiagnosticReport,
  l2Input?: L2CrossModelInput,
  lockedDesignators: string[] = [],
  l2Plan?: L2VerifiedEcoPlan,
): HarnessExecutionPlanV1 {
  if (run.parsedIntent.intent === "l2_cross_model_buck" && l2Input && l2Plan) {
    return {
      contract: "ExecutionPlan/v1",
      plan_id: `plan_${randomUUID().slice(0, 8)}`,
      title: `L2 跨型号改图计划：${l2Input.designator} (${l2Input.oldChip.partName} → ${l2Input.candidateChip.partName})`,
      intent: "l2_cross_model_buck",
      targetProfile: run.parsedIntent.targetProfile,
      projectPath: run.projectPath,
      frozenMcpTools: run.frozenMcpTools,
      steps: [
        {
          id: "s1",
          title: `替换 ${l2Input.designator} 为 ${l2Input.candidateChip.partName} (${l2Input.candidateChip.lcscId}) 并重连 6 路非 P2P 引脚`,
          toolName: "eco_plan_and_apply_l2",
          risk: "write_eda",
        },
        {
          id: "s2",
          title: `同步更新基础库分压电阻 ${l2Plan.fbTopDesignator}=${l2Plan.dividerSolution?.rTopLcscId} / ${l2Plan.fbBottomDesignator}=${l2Plan.dividerSolution?.rBottomLcscId}`,
          toolName: "eco_plan_and_apply_l2",
          risk: "write_eda",
        },
        {
          id: "s3",
          title: run.parsedIntent.simulateCollision
            ? "执行 PCB 局部围栏导入与空间干涉碰撞回滚测试 (Case 05)"
            : "执行 PCB 局部围栏同步、Top 层局部走线飞线清零与锁定区 0 漂移复验",
          toolName: "eco_verify_three_way",
          risk: "verify",
        },
      ],
      diffPreview: {
        removed: [
          `${l2Input.designator}: ${l2Input.oldChip.partName} (${l2Input.oldChip.lcscId}, ${l2Input.oldChip.footprint})`,
        ],
        added: [
          `${l2Input.designator}: ${l2Input.candidateChip.partName} (${l2Input.candidateChip.lcscId}, ${l2Input.candidateChip.footprint})`,
          `${l2Plan.fbTopDesignator}: ${(l2Plan.dividerSolution!.rTopOhm / 1000).toFixed(1)}kΩ (${l2Plan.dividerSolution!.rTopLcscId}, Basic)`,
          `${l2Plan.fbBottomDesignator}: ${(l2Plan.dividerSolution!.rBottomOhm / 1000).toFixed(1)}kΩ (${l2Plan.dividerSolution!.rBottomLcscId}, Basic)`,
        ],
        lockedSummary: `锁定保护 ${lockedDesignators.length} 颗核心器件 (${lockedDesignators.join(", ")}) 坐标容差 ≤ 1e-6 mil`,
      },
    };
  }

  if (run.parsedIntent.intent === "derive_multi_variant") {
    return {
      contract: "ExecutionPlan/v1",
      plan_id: `plan_${randomUUID().slice(0, 8)}`,
      title: "同源母版双变体自动派生计划（国产现货降本版 + 工业宽温耐压加固版）",
      intent: "derive_multi_variant",
      targetProfile: "wide-temp-margin",
      projectPath: run.projectPath,
      frozenMcpTools: run.frozenMcpTools,
      steps: [
        {
          id: "s1",
          title: "派生变体 A（variant-domestic-stock）：L1 基础库收敛 + U1 替换国产 SY8113BADC 与局部布线",
          toolName: "eco_derive_variants",
          risk: "write_eda",
        },
        {
          id: "s2",
          title: "派生变体 B（variant-wide-temp-margin）：拦截 +85℃ 降级保留 +125℃ 主控，升级 5 颗 25V/50V 基础库电容",
          toolName: "eco_derive_variants",
          risk: "write_eda",
        },
        {
          id: "s3",
          title: "独立核对两套变体 SCH=PCB=BOM 三端一致性与母版锁定区 0 mil 漂移",
          toolName: "eco_verify_three_way",
          risk: "verify",
        },
      ],
      diffPreview: {
        removed: ["母版：基础库 9/13 (69.2%)，含 10V/16V 欠耐压电容隐患"],
        added: [
          "变体 A (国产现货版)：SY8113BADC + 基础库 12/13 (92.3%) + 0 飞线",
          "变体 B (宽温加固版)：保留 +125℃ TPS54331DR + 5 颗高耐压基础库升级 (92.3%)",
        ],
        lockedSummary: `母版锁定器件 (${lockedDesignators.join(", ")}) 保持 0 mil 坐标漂移`,
      },
    };
  }

  const items = diagReport?.items ?? [];
  return {
    contract: "ExecutionPlan/v1",
    plan_id: `plan_${randomUUID().slice(0, 8)}`,
    title: `L1 事务级基础库批量收敛计划（预计省 ¥${diagReport?.summary.estimatedFeederFeeSavedCny ?? 260}）`,
    intent: "apply_l1_costdown",
    targetProfile: run.parsedIntent.targetProfile,
    projectPath: run.projectPath,
    frozenMcpTools: run.frozenMcpTools,
    steps: [
      {
        id: "s1",
        title: `原位替换 ${diagReport?.summary.l1ConvergeableParts ?? 16} 颗扩展库器件为已核验立创基础库 (Basic Part)`,
        toolName: "eco_apply_l1_costdown",
        risk: "write_eda",
      },
      {
        id: "s2",
        title: "执行 waitForPersistReady 双屏障、PCB importChanges 与锁定区坐标恢复",
        toolName: "eco_apply_l1_costdown",
        risk: "write_eda",
      },
      {
        id: "s3",
        title: "独立运行 HardwareAudit/v1（三端一致、0 mil 漂移、DRC 与 format validate）",
        toolName: "eco_verify_three_way",
        risk: "verify",
      },
    ],
    diffPreview: {
      removed: items
        .filter((i) => i.recommendedLcscId)
        .slice(0, 5)
        .map((i) => `${i.designator}: ${i.name} (${i.lcscId ?? "Ext"})`),
      added: items
        .filter((i) => i.recommendedLcscId)
        .slice(0, 5)
        .map((i) => `${i.designator}: ${i.recommendedName} (${i.recommendedLcscId} Basic)`),
      lockedSummary: `主动保护 ${items.filter((i) => i.action === "MANUAL_REVIEW").length} 颗高耐压件不降级，锁定核心器件 0 漂移`,
    },
  };
}
