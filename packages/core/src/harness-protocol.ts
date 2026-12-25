import { createHash } from "node:crypto";
import type { EcoVariantTarget, GlobalModelVendorId } from "./index.js";

export type HarnessRunStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "reviewing"
  | "completed"
  | "blocked"
  | "rolled_back"
  | "failed"
  | "cancelled";

export type HarnessExecutionPolicy = "plan_approval" | "auto_execute" | "read_only";
export type HarnessReviewPolicy = "required" | "auto";

export type HarnessIntentKind =
  | "diagnose_bom"
  | "apply_l1_costdown"
  | "l2_cross_model_buck"
  | "derive_multi_variant"
  | "solve_divider"
  | "export_smt_pack";

export interface HarnessToolDiff {
  path?: string;
  oldLines: string[];
  newLines: string[];
}

export interface HarnessToolResultV1<T = unknown> {
  ok: boolean;
  status: "success" | "blocked" | "error";
  data: T;
  message: string;
  error: string | null;
  elapsedMs: number;
  diff?: HarnessToolDiff;
  meta: {
    tool_name: string;
    verb_zh: string;
    arg_summary: string;
  };
}

export type HarnessEventType =
  | "run.queued"
  | "run.started"
  | "route.selected"
  | "skill.loaded"
  | "stage.updated"
  | "thought.delta"
  | "tool.started"
  | "tool.completed"
  | "tool.failed"
  | "plan.created"
  | "approval.required"
  | "approval.resolved"
  | "review.completed"
  | "artifact.created"
  | "message.delta"
  | "message.completed"
  | "run.completed"
  | "run.failed";

export interface HarnessEventEnvelopeV1 {
  version: 1;
  event_id: string;
  run_id: string;
  conversation_id: string;
  step_id: string;
  sequence: number;
  timestamp: string;
  type: HarnessEventType;
  data: Record<string, unknown>;
}

export interface HarnessExecutionPlanV1 {
  contract: "ExecutionPlan/v1";
  plan_id: string;
  title: string;
  intent: HarnessIntentKind;
  targetProfile: EcoVariantTarget;
  projectPath: string;
  outputProjectPath?: string;
  frozenMcpTools: string[];
  steps: Array<{
    id: string;
    title: string;
    toolName: string;
    risk: "read" | "write_eda" | "verify";
  }>;
  diffPreview: {
    removed: string[];
    added: string[];
    lockedSummary: string;
  };
}

export type ApprovalResolutionDecision =
  | "approve_verified_artifact"
  | "approve_live_eda"
  | "keep_plan_only";

export interface HarnessApprovalRequestV1 {
  approval_id: string;
  run_id: string;
  status: "pending" | "resolved";
  decision?: ApprovalResolutionDecision;
  title: string;
  summary: string;
  plan: HarnessExecutionPlanV1;
  options: Array<{
    id: ApprovalResolutionDecision;
    label: string;
    description: string;
    recommended?: boolean;
    requiresLiveEda?: boolean;
  }>;
}

export interface HardwareAuditCheckItem {
  id: string;
  title: string;
  status: "passed" | "failed" | "not_verified";
  scope: string[];
  findings: string[];
  notes?: string[];
}

export interface HardwareAuditReceiptV1 {
  contract: "HardwareAudit/v1";
  status: "passed" | "blocked" | "rolled_back";
  summaryTitle: string;
  boundProjectSha256: string;
  repairedOrRolledBackNote?: string;
  checks: HardwareAuditCheckItem[];
}

export interface HarnessArtifactV1 {
  artifact_id: string;
  run_id: string;
  conversation_id: string;
  title: string;
  filename: string;
  kind: "overview" | "bom_diff" | "dfm_audit" | "l2_circuit" | "multi_variant" | "markdown_report" | "visual_audit" | "smt_pack";
  media_type: string;
  sha256: string;
  createdAt: string;
  summary: string;
  payload: unknown;
}

export interface HarnessRunTiming {
  prepareMs: number;
  toolsMs: number;
  reviewMs: number;
  totalMs: number;
}

export interface ParsedHardwareIntent {
  intent: HarnessIntentKind;
  targetProfile: EcoVariantTarget;
  candidateLcscId?: string;
  targetDesignator?: string;
  overrideVinV?: number;
  overrideVoutV?: number;
  overrideTempMaxC?: number;
  simulateCollision: boolean;
  readOnlyRequested: boolean;
  extractedSummary: string;
}

export const FROZEN_HARNESS_MCP_TOOLS = [
  "eco_diagnose_eprj3",
  "eco_solve_feedback_divider",
  "eco_plan_and_apply_l2",
  "eco_apply_l1_costdown",
  "eco_derive_variants",
  "eco_verify_three_way",
  "eco_inspect_live_eda",
  "eco_highlight_live_canvas",
  "eco_export_smt_pack",
  "eco_extract_datasheet_spec",
  "eco_audit_dfm",
  "eco_search_catalog",
  "eco_plan_topology_replace",
  "eco_quote_live_pricing_stock",
  "eco_place_live_part",
] as const;

export function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Deterministic natural-language hardware request router & constraint extractor.
 * Respects explicit user constraints ("只诊断/不改图", "24V输入", "5V输出", "+125℃宽温", "双变体派生", "空间干涉")
 * without extra classification LLM latency or silent constraint rewriting.
 */
export function parseHardwarePromptIntent(
  prompt: string,
  context: {
    caseHint?: string;
    hasL2Spec?: boolean;
    defaultTarget?: EcoVariantTarget;
  } = {},
): ParsedHardwareIntent {
  const text = prompt.trim();
  const lower = text.toLowerCase();

  const explicitWriteRequested =
    /执行改图|批量替换|跨型号重构|跨型号替换|派生|derive|apply/i.test(text);
  const readOnlyRequested =
    /只诊断|仅诊断|不要改图|不改图|只看|只分析|只读|read[- ]?only|只计划/i.test(text) ||
    (!explicitWriteRequested && /dfm|审板|工艺体检|盘中孔|焊环|双面贴片/i.test(text));

  const simulateCollision =
    /碰撞|干涉|重叠|禁区|回滚测试|collision|case\s*0?5/i.test(text) ||
    context.caseHint === "case-05";

  // Extract explicit Vin (e.g. "24V输入", "母线24V", "Vin=24V", "改成24V", "输入电压 24V")
  let overrideVinV: number | undefined;
  const vinPatterns = [
    /(?:vin|输入电压|输入|供电|母线)\s*(?:改成|升到|提高到|设为|=|为|:|：)?\s*(\d+(?:\.\d+)?)\s*v/i,
    /(\d+(?:\.\d+)?)\s*v\s*(?:工业|直流|dc|高压|电源)?\s*(?:输入|供电|母线|工况)/i,
  ];
  for (const re of vinPatterns) {
    const m = text.match(re);
    if (m) {
      const val = Number(m[1]);
      if (val > 0 && val <= 200) {
        overrideVinV = val;
        break;
      }
    }
  }
  if (overrideVinV === undefined && context.caseHint === "case-04") {
    overrideVinV = 24;
  }

  // Extract explicit Vout (e.g. "输出5V", "Vout=5.0V", "调成 5.0V", "输出电压改成 1.8V")
  let overrideVoutV: number | undefined;
  const voutPatterns = [
    /(?:vout|输出电压|输出|分压到|调成|调到)\s*(?:改成|设为|=|为|:|：)?\s*(\d+(?:\.\d+)?)\s*v/i,
    /(\d+(?:\.\d+)?)\s*v\s*(?:输出|分压)/i,
  ];
  for (const re of voutPatterns) {
    const m = text.match(re);
    if (m) {
      const val = Number(m[1]);
      if (val > 0 && val <= 48 && val !== overrideVinV) {
        overrideVoutV = val;
        break;
      }
    }
  }

  // Extract optional target IC designator (e.g. "U1", "U3") & candidate LCSC C-ID (e.g. "C509397")
  const desMatch = text.match(/\b(U\d+)\b/i);
  const targetDesignator = desMatch ? desMatch[1].toUpperCase() : undefined;

  let candidateLcscId: string | undefined;
  const lcscMatch = text.match(/\b(C\d{4,10})\b/i);
  if (
    lcscMatch &&
    /换|替|改用|候选|sct|tps|sy8|mp1|jw5|xl1|芯片|主控|buck|candidate|\bU\d+\b/i.test(text)
  ) {
    candidateLcscId = lcscMatch[1].toUpperCase();
  }

  // Extract explicit max operating temperature (e.g. "+125℃", "125度", "125C", "85℃")
  let overrideTempMaxC: number | undefined;
  const tempMatch = text.match(/\+?\s*(85|105|125|150)\s*(?:℃|°c|度|c\b)/i);
  if (tempMatch) {
    overrideTempMaxC = Number(tempMatch[1]);
  } else if (/宽温|工业级|车规/i.test(text) && !/双变体|两套|多变体|派生/i.test(text)) {
    overrideTempMaxC = 125;
  }

  // Target profile selection
  let targetProfile: EcoVariantTarget = context.defaultTarget ?? "smt-costdown";
  if (/宽温|耐压加固|工业级|wide[- ]?temp/i.test(text)) {
    targetProfile = "wide-temp-margin";
  } else if (/国产|现货|平替|缺货|sy8113|sct2430|tps54331|domestic/i.test(text)) {
    targetProfile = "domestic-stock";
  } else if (/基础库|降本|换料费|smt|costdown/i.test(text)) {
    targetProfile = "smt-costdown";
  }

  // Primary intent classification
  let intent: HarnessIntentKind;
  if (
    /双变体|多变体|两套|两个版本|同时派生|母版派生|derive|case\s*0?3/i.test(text) ||
    (context.caseHint === "case-03" && !overrideVinV && !overrideVoutV && !overrideTempMaxC)
  ) {
    intent = "derive_multi_variant";
  } else if (/导出下单|生产包|投产包|制造文件|gerber|坐标文件|pick\s*and\s*place|\bcpl\b|smt\s*下单|一键下单|配单链接/i.test(text)) {
    intent = "export_smt_pack";
  } else if (/只算分压|单算分压|求解分压|分压计算器/i.test(text) && !context.hasL2Spec && !candidateLcscId) {
    intent = "solve_divider";
  } else if (
    simulateCollision ||
    overrideVinV !== undefined ||
    overrideVoutV !== undefined ||
    overrideTempMaxC !== undefined ||
    Boolean(candidateLcscId) ||
    /tps54331|tps54302|sy8113|sy8205|sct2430|sct2432|mp1584|跨型号|非\s*pin|非\s*p2p|电源芯片|buck|降压芯片|外围重算|分压电阻|case\s*0?[245]/i.test(
      lower,
    ) ||
    (context.hasL2Spec && /换芯片|替换主控|改图|重算|还能用/i.test(text))
  ) {
    intent = "l2_cross_model_buck";
  } else if (
    !readOnlyRequested &&
    (/执行改图|批量替换|收敛到基础库|一键降本|替换扩展库|apply|改版|优化工程|case\s*0?1/i.test(
      text,
    ) ||
      context.caseHint === "case-01")
  ) {
    intent = "apply_l1_costdown";
  } else {
    intent = "diagnose_bom";
  }

  const parts: string[] = [`意图=${intent}`, `目标=${targetProfile}`];
  if (targetDesignator) parts.push(`位号=${targetDesignator}`);
  if (candidateLcscId) parts.push(`候选料号=${candidateLcscId}`);
  if (overrideVinV !== undefined) parts.push(`Vin=${overrideVinV}V`);
  if (overrideVoutV !== undefined) parts.push(`Vout=${overrideVoutV}V`);
  if (overrideTempMaxC !== undefined) parts.push(`Tmax=+${overrideTempMaxC}℃`);
  if (simulateCollision) parts.push(`模拟空间干涉=true`);
  if (readOnlyRequested) parts.push(`只读约束=true`);

  return {
    intent,
    targetProfile,
    candidateLcscId,
    targetDesignator,
    overrideVinV,
    overrideVoutV,
    overrideTempMaxC,
    simulateCollision,
    readOnlyRequested,
    extractedSummary: parts.join(" · "),
  };
}

export interface VendorReadinessCheck {
  ready: boolean;
  providerId: GlobalModelVendorId | "deterministic";
  blockReason?: string;
}

/**
 * MiiMiao Provider Boundary Rule:
 * Product entry visibility, credential readiness, and execution blocking are strictly separated.
 * If a user selects an external LLM vendor without an API key configured/provided,
 * fail-closed with an explicit reason — NEVER silently fallback to another vendor.
 */
export function checkVendorReadiness(
  vendor: GlobalModelVendorId | "deterministic",
  envKeyConfigured: boolean,
  sessionApiKey?: string,
): VendorReadinessCheck {
  if (vendor === "deterministic") {
    return { ready: true, providerId: "deterministic" };
  }
  if (envKeyConfigured || (sessionApiKey && sessionApiKey.trim().length > 0)) {
    return { ready: true, providerId: vendor };
  }
  return {
    ready: false,
    providerId: vendor,
    blockReason: `所选模型供应商 (${vendor}) 未配置 API 密钥。遵循 Harness 边界契约：已阻断本次模型调用，不静默回退至其他供应商；请在模型菜单填入密钥或切换至「确定性工程内核」。`,
  };
}
