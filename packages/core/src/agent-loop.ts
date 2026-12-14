import {
  DoomLoopDetector,
  pruneContextMessages,
  truncateToolOutput,
} from "./harness-guards.js";
import type {
  UnifiedChatMessage,
  UnifiedToolCall,
  UnifiedToolDefinition,
  UnifiedTurnResponse,
  UnifiedTurnUsage,
} from "./llm-tool-adapter.js";

export type AgentLoopEvent =
  | { type: "turn_start"; turn: number; messageCount: number; prunedToolMessages: number }
  | {
      type: "llm_response";
      turn: number;
      modelUsed: string;
      toolCallNames: string[];
      reasoningText?: string;
      assistantText?: string;
      usage?: UnifiedTurnUsage;
    }
  | { type: "tool_start"; turn: number; call: UnifiedToolCall }
  | { type: "tool_end"; turn: number; call: UnifiedToolCall; ok: boolean; truncated: boolean }
  | { type: "doom_loop_detected"; turn: number; signature: string; count: number }
  | { type: "steering_injected"; turn: number; count: number }
  | { type: "approval_paused"; turn: number; call: UnifiedToolCall; payload: unknown }
  | { type: "turn_end"; turn: number };

export type BeforeToolDecision =
  | { action: "allow" }
  | { action: "deny"; reason: string }
  | { action: "pause_approval"; payload: unknown };

export interface AgentLoopToolOutput {
  ok: boolean;
  content: string;
  data?: unknown;
}

export interface AgentLoopParams {
  messages: UnifiedChatMessage[];
  tools: UnifiedToolDefinition[];
  maxTurns?: number;
  maxToolOutputChars?: number;
  doomLoopThreshold?: number;
  invokeModel: (
    messages: UnifiedChatMessage[],
    tools: UnifiedToolDefinition[],
  ) => Promise<UnifiedTurnResponse>;
  executeTool: (call: UnifiedToolCall, turn: number) => Promise<AgentLoopToolOutput>;
  /** Pi-style context transformer (defaults to OpenCode tool-output pruning) */
  transformContext?: (messages: UnifiedChatMessage[]) => {
    messages: UnifiedChatMessage[];
    prunedCount: number;
  };
  /** Pi/OpenCode permission & approval middleware hook */
  beforeToolCall?: (
    call: UnifiedToolCall,
    ctx: { turn: number; messages: readonly UnifiedChatMessage[] },
  ) => Promise<BeforeToolDecision>;
  /** Pi post-tool hook for audit/self-repair notifications */
  afterToolCall?: (
    call: UnifiedToolCall,
    output: AgentLoopToolOutput,
    ctx: { turn: number },
  ) => Promise<void>;
  /** Pi live mid-run steering message queue poller */
  getSteeringMessages?: () => UnifiedChatMessage[];
  onEvent?: (event: AgentLoopEvent) => void;
}

export interface AgentLoopResult {
  status: "completed" | "paused_for_approval" | "doom_loop_stopped" | "max_turns_reached";
  finalText: string;
  modelUsed: string;
  turns: number;
  messages: UnifiedChatMessage[];
  usage: UnifiedTurnUsage;
  prunedToolMessages: number;
  doomLoopInterventions: number;
  pausedApprovalPayload?: unknown;
  pausedToolCall?: UnifiedToolCall;
}

/**
 * Pi (`pi-agent-core`) + OpenCode + DeepSeek unified composable Agent Loop Kernel.
 *
 * Key engineering invariants:
 * 1. Static system prompt + deterministically sorted tool schemas preserve KV Prefix Caching.
 * 2. Preserves `reasoningContent` on assistant turns during active multi-tool reasoning (DeepSeek R1/V3.2).
 * 3. Malformed tool-call JSON feeds a structured self-correction message back to the model.
 * 4. OpenCode Doom-Loop Detector intercepts repeated identical tool calls.
 * 5. OpenCode Tool Output Truncation + Context Pruning prevents context blowout across 10 vendors.
 * 6. Pi `beforeToolCall` / `afterToolCall` / `getSteeringMessages` hooks decouple safety, approval,
 *    and mid-run user steering cleanly from the loop core.
 */
export async function runAgentLoop(params: AgentLoopParams): Promise<AgentLoopResult> {
  const maxTurns = params.maxTurns ?? 6;
  const maxToolOutputChars = params.maxToolOutputChars ?? 6000;
  const doomDetector = new DoomLoopDetector({ threshold: params.doomLoopThreshold ?? 3 });
  const transformContext = params.transformContext ?? ((msgs) => pruneContextMessages(msgs));

  const messages: UnifiedChatMessage[] = [...params.messages];
  const aggUsage: UnifiedTurnUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    cachedPromptTokens: 0,
  };
  let lastModelUsed = "unknown";
  let totalPruned = 0;
  let doomInterventions = 0;

  for (let turn = 1; turn <= maxTurns; turn++) {
    const { messages: preparedMessages, prunedCount } = transformContext(messages);
    totalPruned += prunedCount;

    params.onEvent?.({
      type: "turn_start",
      turn,
      messageCount: preparedMessages.length,
      prunedToolMessages: prunedCount,
    });

    const resp = await params.invokeModel(preparedMessages, params.tools);
    lastModelUsed = resp.modelUsed;

    if (resp.usage) {
      aggUsage.promptTokens = (aggUsage.promptTokens ?? 0) + (resp.usage.promptTokens ?? 0);
      aggUsage.completionTokens =
        (aggUsage.completionTokens ?? 0) + (resp.usage.completionTokens ?? 0);
      aggUsage.totalTokens = (aggUsage.totalTokens ?? 0) + (resp.usage.totalTokens ?? 0);
      aggUsage.cachedPromptTokens =
        (aggUsage.cachedPromptTokens ?? 0) + (resp.usage.cachedPromptTokens ?? 0);
    }

    params.onEvent?.({
      type: "llm_response",
      turn,
      modelUsed: resp.modelUsed,
      toolCallNames: resp.toolCalls.map((c) => c.name),
      reasoningText: resp.reasoningText,
      assistantText: resp.assistantText,
      usage: resp.usage,
    });

    messages.push({
      role: "assistant",
      content: resp.assistantText,
      reasoningContent: resp.reasoningText,
      toolCalls: resp.toolCalls.length > 0 ? resp.toolCalls : undefined,
    });

    // No tool calls -> Check if user injected steering messages; otherwise finalize cleanly!
    if (resp.toolCalls.length === 0) {
      const steering = params.getSteeringMessages?.() ?? [];
      if (steering.length > 0) {
        messages.push(...steering);
        params.onEvent?.({ type: "steering_injected", turn, count: steering.length });
        params.onEvent?.({ type: "turn_end", turn });
        continue;
      }
      params.onEvent?.({ type: "turn_end", turn });
      return {
        status: "completed",
        finalText: resp.assistantText.trim(),
        modelUsed: lastModelUsed,
        turns: turn,
        messages,
        usage: aggUsage,
        prunedToolMessages: totalPruned,
        doomLoopInterventions: doomInterventions,
      };
    }

    // Execute requested tool calls sequentially through Pi middleware & OpenCode guards
    for (const call of resp.toolCalls) {
      // 1) Self-correction on malformed tool JSON arguments
      if (call.parseError) {
        messages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify({
            ok: false,
            error: call.parseError,
            instruction: "Please retry with a valid JSON object matching the tool parameter schema.",
          }),
        });
        continue;
      }

      // 2) OpenCode Doom-Loop Detection
      const doom = doomDetector.recordAndCheck(call.name, call.arguments);
      if (doom.detected) {
        doomInterventions++;
        params.onEvent?.({
          type: "doom_loop_detected",
          turn,
          signature: doom.signature,
          count: doom.count,
        });
        if (doomInterventions >= 2) {
          return {
            status: "doom_loop_stopped",
            finalText: `检测到模型连续 ${doom.count} 次重复调用同一工具 (${call.name})，Harness 死循环保护已安全中止并保留当前诊断上下文。`,
            modelUsed: lastModelUsed,
            turns: turn,
            messages,
            usage: aggUsage,
            prunedToolMessages: totalPruned,
            doomLoopInterventions: doomInterventions,
          };
        }
        messages.push({
          role: "tool",
          toolCallId: call.id,
          toolName: call.name,
          content: JSON.stringify({
            ok: false,
            doomLoopDetected: true,
            message: `你已连续 ${doom.count} 次以完全相同的参数调用 ${call.name}。请停止重复调用，直接基于已获取的工具数据总结最终结论或换用不同参数。`,
          }),
        });
        continue;
      }

      // 3) Pi / OpenCode `beforeToolCall` permission & approval interception hook
      if (params.beforeToolCall) {
        const decision = await params.beforeToolCall(call, { turn, messages });
        if (decision.action === "deny") {
          messages.push({
            role: "tool",
            toolCallId: call.id,
            toolName: call.name,
            content: JSON.stringify({
              ok: false,
              denied: true,
              reason: decision.reason,
            }),
          });
          continue;
        }
        if (decision.action === "pause_approval") {
          params.onEvent?.({
            type: "approval_paused",
            turn,
            call,
            payload: decision.payload,
          });
          return {
            status: "paused_for_approval",
            finalText: resp.assistantText,
            modelUsed: lastModelUsed,
            turns: turn,
            messages,
            usage: aggUsage,
            prunedToolMessages: totalPruned,
            doomLoopInterventions: doomInterventions,
            pausedApprovalPayload: decision.payload,
            pausedToolCall: call,
          };
        }
      }

      // 4) Execute tool & apply output truncation guard
      params.onEvent?.({ type: "tool_start", turn, call });
      let toolOut: AgentLoopToolOutput;
      try {
        toolOut = await params.executeTool(call, turn);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        toolOut = {
          ok: false,
          content: JSON.stringify({ ok: false, error: errMsg }),
        };
      }

      const trunc = truncateToolOutput(toolOut.content, maxToolOutputChars);
      params.onEvent?.({
        type: "tool_end",
        turn,
        call,
        ok: toolOut.ok,
        truncated: trunc.truncated,
      });

      await params.afterToolCall?.(call, toolOut, { turn });

      messages.push({
        role: "tool",
        toolCallId: call.id,
        toolName: call.name,
        content: trunc.content,
      });

      // 5) Pi mid-run Steering check: if user sent steering instructions while tool ran, break remaining calls & inject!
      const steering = params.getSteeringMessages?.() ?? [];
      if (steering.length > 0) {
        messages.push(...steering);
        params.onEvent?.({ type: "steering_injected", turn, count: steering.length });
        break;
      }
    }

    params.onEvent?.({ type: "turn_end", turn });
  }

  return {
    status: "max_turns_reached",
    finalText: `已达到单次 Run 最大工具循环轮次 (${maxTurns})，请查看已产出的工具诊断结果并继续追问。`,
    modelUsed: lastModelUsed,
    turns: maxTurns,
    messages,
    usage: aggUsage,
    prunedToolMessages: totalPruned,
    doomLoopInterventions: doomInterventions,
  };
}
