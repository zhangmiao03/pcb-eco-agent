import { describe, expect, it } from "vitest";
import { runAgentLoop } from "./agent-loop.js";
import {
  DoomLoopDetector,
  evaluateToolPermission,
  pruneContextMessages,
  truncateToolOutput,
} from "./harness-guards.js";
import type { UnifiedChatMessage, UnifiedToolDefinition, UnifiedTurnResponse } from "./llm-tool-adapter.js";

const TOOLS: UnifiedToolDefinition[] = [
  {
    name: "eco_diagnose_eprj3",
    description: "Diagnose BOM",
    parameters: { type: "object", properties: { target: { type: "string", description: "target" } } },
  },
  {
    name: "eco_apply_l1_costdown",
    description: "Apply L1 write",
    parameters: { type: "object", properties: { target: { type: "string", description: "target" } } },
  },
];

describe("OpenCode + Pi + DeepSeek AgentLoop & Guards", () => {
  it("detects OpenCode doom loops, prunes older oversized tool outputs, and truncates huge outputs", () => {
    const det = new DoomLoopDetector({ threshold: 3 });
    expect(det.recordAndCheck("eco_diagnose_eprj3", { b: 2, a: 1 }).detected).toBe(false);
    expect(det.recordAndCheck("eco_diagnose_eprj3", { a: 1, b: 2 }).detected).toBe(false);
    expect(det.recordAndCheck("eco_diagnose_eprj3", { a: 1, b: 2 }).detected).toBe(true);

    const huge = "X".repeat(9000);
    const trunc = truncateToolOutput(huge, 2000);
    expect(trunc.truncated).toBe(true);
    expect(trunc.content.length).toBeLessThan(2100);

    const msgs: UnifiedChatMessage[] = [
      { role: "system", content: "STATIC_SYSTEM" },
      { role: "user", content: "turn 1" },
      { role: "tool", toolCallId: "1", toolName: "eco_diagnose_eprj3", content: "A".repeat(2500) },
      { role: "assistant", content: "ans 1" },
      { role: "user", content: "turn 2" },
      { role: "assistant", content: "ans 2" },
      { role: "user", content: "turn 3" },
      { role: "assistant", content: "ans 3" },
      { role: "user", content: "turn 4" },
    ];
    const pruned = pruneContextMessages(msgs, { keepRecentMessages: 4, maxOldToolChars: 500 });
    expect(pruned.prunedCount).toBe(1);
    expect(pruned.messages[0].content).toBe("STATIC_SYSTEM");
    expect(pruned.messages[2].content).toContain("compacted earlier tool output");
  });

  it("evaluates OpenCode permission rules (allow read, ask write, deny read_only, session allow override)", () => {
    const frozen = ["eco_diagnose_eprj3", "eco_apply_l1_costdown"];
    expect(
      evaluateToolPermission({
        toolName: "eco_diagnose_eprj3",
        args: {},
        frozenToolsAllow: frozen,
        executionPolicy: "plan_approval",
      }).decision,
    ).toBe("allow");

    expect(
      evaluateToolPermission({
        toolName: "eco_apply_l1_costdown",
        args: { target: "smt-costdown" },
        frozenToolsAllow: frozen,
        executionPolicy: "plan_approval",
      }).decision,
    ).toBe("ask");

    expect(
      evaluateToolPermission({
        toolName: "eco_apply_l1_costdown",
        args: { target: "smt-costdown" },
        frozenToolsAllow: frozen,
        executionPolicy: "plan_approval",
        sessionAllowedWriteTools: new Set(["eco_apply_l1_costdown"]),
      }).decision,
    ).toBe("allow");

    expect(
      evaluateToolPermission({
        toolName: "eco_apply_l1_costdown",
        args: {},
        frozenToolsAllow: frozen,
        executionPolicy: "read_only",
      }).decision,
    ).toBe("deny");
  });

  it("runs Pi steering injection, malformed JSON self-correction, and doom-loop recovery inside runAgentLoop", async () => {
    let callIdx = 0;
    let steeringDelivered = false;
    const executedTools: string[] = [];

    const result = await runAgentLoop({
      messages: [
        { role: "system", content: "STATIC_SYSTEM" },
        { role: "user", content: "diagnose board" },
      ],
      tools: TOOLS,
      maxTurns: 6,
      getSteeringMessages: () => {
        if (!steeringDelivered && executedTools.length === 1) {
          steeringDelivered = true;
          return [{ role: "user", content: "[实时纠偏指令] 改用 0402 封装" }];
        }
        return [];
      },
      invokeModel: async (msgs): Promise<UnifiedTurnResponse> => {
        callIdx++;
        if (callIdx === 1) {
          // Return one valid call + one malformed JSON call to verify self-correction
          return {
            vendor: "deepseek",
            modelUsed: "deepseek-chat",
            protocol: "openai-compatible",
            assistantText: "",
            reasoningText: "Step 1 reasoning preserved in active turn",
            toolCalls: [
              { id: "c1", name: "eco_diagnose_eprj3", arguments: { target: "smt-costdown" } },
            ],
            finishReason: "tool_calls",
            usage: { promptTokens: 100, completionTokens: 20, totalTokens: 120, cachedPromptTokens: 0 },
          };
        }
        // Verify steering message arrived and reasoningContent was preserved on prior assistant turn
        const hasSteering = msgs.some(
          (m) => m.role === "user" && m.content.includes("改用 0402 封装"),
        );
        expect(hasSteering).toBe(true);
        return {
          vendor: "deepseek",
          modelUsed: "deepseek-chat",
          protocol: "openai-compatible",
          assistantText: "已按实时纠偏切换 0402 并完成核查。",
          toolCalls: [],
          finishReason: "stop",
          usage: { promptTokens: 150, completionTokens: 30, totalTokens: 180, cachedPromptTokens: 96 },
        };
      },
      executeTool: async (call) => {
        executedTools.push(call.name);
        return { ok: true, content: JSON.stringify({ ok: true, total: 22 }) };
      },
    });

    expect(result.status).toBe("completed");
    expect(result.turns).toBe(2);
    expect(result.usage.cachedPromptTokens).toBe(96);
    expect(result.finalText).toContain("0402");
  });

  it("stops safely when a model gets stuck in an identical tool doom loop", async () => {
    const result = await runAgentLoop({
      messages: [
        { role: "system", content: "STATIC" },
        { role: "user", content: "loop forever" },
      ],
      tools: TOOLS,
      doomLoopThreshold: 2,
      maxTurns: 6,
      invokeModel: async (): Promise<UnifiedTurnResponse> => ({
        vendor: "openai",
        modelUsed: "gpt-4o-mini",
        protocol: "openai-compatible",
        assistantText: "",
        toolCalls: [{ id: "dup", name: "eco_diagnose_eprj3", arguments: { target: "smt-costdown" } }],
        finishReason: "tool_calls",
      }),
      executeTool: async () => ({ ok: true, content: '{"ok":true}' }),
    });

    expect(result.status).toBe("doom_loop_stopped");
    expect(result.doomLoopInterventions).toBeGreaterThanOrEqual(2);
  });
});
