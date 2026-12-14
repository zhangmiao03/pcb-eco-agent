import type { HarnessExecutionPolicy } from "./harness-protocol.js";
import type { UnifiedChatMessage } from "./llm-tool-adapter.js";

/**
 * Deterministic canonical JSON stringify (recursively sorted keys)
 * used for OpenCode-style Doom-Loop detection.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * OpenCode-inspired Doom-Loop Detector:
 * Tracks identical (toolName + canonicalArgs) invocations over a sliding window
 * to catch models stuck repeating the exact same failing or redundant tool call.
 */
export class DoomLoopDetector {
  private readonly history: string[] = [];
  private readonly threshold: number;
  private readonly windowSize: number;

  constructor(options: { threshold?: number; windowSize?: number } = {}) {
    this.threshold = options.threshold ?? 3;
    this.windowSize = options.windowSize ?? 8;
  }

  public recordAndCheck(
    toolName: string,
    args: Record<string, unknown>,
  ): { detected: boolean; count: number; signature: string } {
    const signature = `${toolName}:${canonicalJson(args)}`;
    this.history.push(signature);
    if (this.history.length > this.windowSize) {
      this.history.shift();
    }
    const count = this.history.filter((s) => s === signature).length;
    return {
      detected: count >= this.threshold,
      count,
      signature,
    };
  }
}

/**
 * OpenCode / Pi Tool Output Truncator:
 * Preserves head + tail of oversized tool outputs while bounding token usage
 * for small-context models (e.g. 8k-context moonshot-v1-8k).
 */
export function truncateToolOutput(text: string, maxChars = 6000): {
  content: string;
  truncated: boolean;
  omittedChars: number;
} {
  if (text.length <= maxChars) {
    return { content: text, truncated: false, omittedChars: 0 };
  }
  const headLen = Math.floor(maxChars * 0.72);
  const tailLen = Math.max(200, maxChars - headLen - 120);
  const omittedChars = text.length - headLen - tailLen;
  const content =
    text.slice(0, headLen) +
    `\n... [truncated ${omittedChars} chars by Harness output guard; full structured artifact saved in DocPanel] ...\n` +
    text.slice(text.length - tailLen);
  return { content, truncated: true, omittedChars };
}

/**
 * OpenCode-inspired Context Compactor / Pruner:
 * Keeps the static system prompt untouched (preserving KV Prefix Cache) and keeps
 * recent messages full-fidelity, while compacting older oversized tool results.
 */
export function pruneContextMessages(
  messages: UnifiedChatMessage[],
  options: {
    keepRecentMessages?: number;
    maxOldToolChars?: number;
  } = {},
): { messages: UnifiedChatMessage[]; prunedCount: number } {
  const keepRecent = options.keepRecentMessages ?? 6;
  const maxOldToolChars = options.maxOldToolChars ?? 900;
  const cutoffIndex = Math.max(1, messages.length - keepRecent);

  let prunedCount = 0;
  const out = messages.map((msg, idx) => {
    if (idx >= cutoffIndex || msg.role !== "tool") return msg;
    if (msg.content.length <= maxOldToolChars) return msg;
    prunedCount++;
    const head = msg.content.slice(0, Math.floor(maxOldToolChars * 0.65));
    return {
      ...msg,
      content: `${head}\n... [compacted earlier tool output (${msg.toolName}, ${msg.content.length} chars) to preserve context budget]`,
    };
  });

  return { messages: out, prunedCount };
}

export type ToolPermissionDecision = "allow" | "ask" | "deny";

export interface ToolPermissionCheck {
  decision: ToolPermissionDecision;
  reason: string;
  isWriteOperation: boolean;
}

const ALWAYS_WRITE_TOOLS = new Set(["eco_apply_l1_costdown", "eco_derive_variants"]);

/**
 * OpenCode-inspired Permission Rules Evaluator:
 * Separates read-only analytical tools from high-risk `.eprj3` write operations,
 * honoring frozen `tools_allow`, executionPolicy, and optional session-granted permissions.
 */
export function evaluateToolPermission(params: {
  toolName: string;
  args: Record<string, unknown>;
  frozenToolsAllow: readonly string[];
  executionPolicy: HarnessExecutionPolicy;
  sessionAllowedWriteTools?: ReadonlySet<string>;
}): ToolPermissionCheck {
  const { toolName, args, frozenToolsAllow, executionPolicy, sessionAllowedWriteTools } = params;

  if (!frozenToolsAllow.includes(toolName)) {
    return {
      decision: "deny",
      reason: `工具 '${toolName}' 不在当前 Run 冻结的 MCP 工具合同 (tools_allow) 中，已 Fail-Closed 拒绝。`,
      isWriteOperation: true,
    };
  }

  const isWriteOperation =
    ALWAYS_WRITE_TOOLS.has(toolName) ||
    (toolName === "eco_plan_and_apply_l2" && args.dryRun === false);

  if (!isWriteOperation) {
    return {
      decision: "allow",
      reason: "只读分析/确定性公式工具，自动放行",
      isWriteOperation: false,
    };
  }

  if (executionPolicy === "read_only") {
    return {
      decision: "deny",
      reason: "当前会话处于「仅只读诊断」策略，已禁止调用 .eprj3 写入工具。",
      isWriteOperation: true,
    };
  }

  if (executionPolicy === "auto_execute" || sessionAllowedWriteTools?.has(toolName)) {
    return {
      decision: "allow",
      reason: sessionAllowedWriteTools?.has(toolName)
        ? `用户已在本会话授权放行工具 '${toolName}'`
        : "当前会话处于自动执行策略",
      isWriteOperation: true,
    };
  }

  return {
    decision: "ask",
    reason: `工具 '${toolName}' 将修改 .eprj3 工程，触发 ExecutionPlan/v1 审批挂起。`,
    isWriteOperation: true,
  };
}
