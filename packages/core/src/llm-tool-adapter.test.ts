import { describe, expect, it } from "vitest";
import { GLOBAL_MODEL_VENDORS } from "./llm-harness.js";
import {
  buildAnthropicPayload,
  buildGeminiPayload,
  buildOpenAiCompatiblePayload,
  parseAnthropicResponse,
  parseGeminiResponse,
  parseOpenAiCompatibleResponse,
  type UnifiedChatMessage,
  type UnifiedToolDefinition,
} from "./llm-tool-adapter.js";

const SAMPLE_TOOLS: UnifiedToolDefinition[] = [
  {
    name: "eco_solve_feedback_divider",
    description: "Solve Basic Part feedback resistors",
    parameters: {
      type: "object",
      properties: {
        targetVoutV: { type: "number", description: "Target Vout" },
        vrefV: { type: "number", description: "Regulator Vref" },
      },
      required: ["targetVoutV", "vrefV"],
    },
  },
];

const SAMPLE_MESSAGES: UnifiedChatMessage[] = [
  { role: "system", content: "You are a hardware ECO agent." },
  { role: "user", content: "Compute 3.3V divider for Vref=0.6V" },
  {
    role: "assistant",
    content: "",
    toolCalls: [{ id: "call_1", name: "eco_solve_feedback_divider", arguments: { targetVoutV: 3.3, vrefV: 0.6 } }],
  },
  {
    role: "tool",
    toolCallId: "call_1",
    toolName: "eco_solve_feedback_divider",
    content: JSON.stringify({ rTopLcscId: "C25803", rBottomLcscId: "C31850", errorPct: 0.8264 }),
  },
];

describe("10-Vendor Unified Tool-Calling Protocol Adapter", () => {
  it("registers all 10 global model vendors across 3 wire protocols", () => {
    const vendors = Object.values(GLOBAL_MODEL_VENDORS);
    expect(vendors).toHaveLength(10);
    const protocols = new Set(vendors.map((v) => v.protocol));
    expect(protocols).toEqual(new Set(["openai-compatible", "anthropic", "google-gemini"]));
  });

  it("builds and parses OpenAI-compatible payloads (OpenAI/DeepSeek/Qwen/GLM/Kimi/MiniMax/Doubao/Mistral)", () => {
    const payload = buildOpenAiCompatiblePayload({
      model: "deepseek-chat",
      messages: SAMPLE_MESSAGES,
      tools: SAMPLE_TOOLS,
    });
    expect(payload.model).toBe("deepseek-chat");
    expect(payload.tool_choice).toBe("auto");
    expect((payload.tools as unknown[]).length).toBe(1);
    expect((payload.messages as Array<{ role: string }>)[3].role).toBe("tool");

    const parsed = parseOpenAiCompatibleResponse("deepseek", "deepseek-chat", {
      model: "deepseek-chat",
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: null,
            reasoning_content: "Need deterministic divider calculation",
            tool_calls: [
              {
                id: "call_ds_1",
                type: "function",
                function: {
                  name: "eco_solve_feedback_divider",
                  arguments: '{"targetVoutV":3.3,"vrefV":0.6}',
                },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
    });
    expect(parsed.protocol).toBe("openai-compatible");
    expect(parsed.finishReason).toBe("tool_calls");
    expect(parsed.reasoningText).toContain("deterministic divider");
    expect(parsed.toolCalls[0]).toEqual({
      id: "call_ds_1",
      name: "eco_solve_feedback_divider",
      arguments: { targetVoutV: 3.3, vrefV: 0.6 },
    });
    expect(parsed.usage?.totalTokens).toBe(150);
  });

  it("builds and parses Anthropic Messages tool_use / tool_result payloads", () => {
    const payload = buildAnthropicPayload({
      model: "claude-3-5-sonnet-latest",
      messages: SAMPLE_MESSAGES,
      tools: SAMPLE_TOOLS,
    });
    expect(payload.system).toBe("You are a hardware ECO agent.");
    expect((payload.tools as Array<{ input_schema: unknown }>)[0].input_schema).toBeDefined();
    const msgs = payload.messages as Array<{ role: string; content: unknown }>;
    expect(msgs[2].role).toBe("user");
    expect((msgs[2].content as Array<{ type: string }>)[0].type).toBe("tool_result");

    const parsed = parseAnthropicResponse("anthropic", "claude-3-5-sonnet-latest", {
      model: "claude-3-5-sonnet-latest",
      stop_reason: "tool_use",
      content: [
        { type: "text", text: "Let me compute the divider." },
        {
          type: "tool_use",
          id: "toolu_01",
          name: "eco_solve_feedback_divider",
          input: { targetVoutV: 5.0, vrefV: 0.6 },
        },
      ],
      usage: { input_tokens: 200, output_tokens: 45 },
    });
    expect(parsed.protocol).toBe("anthropic");
    expect(parsed.finishReason).toBe("tool_calls");
    expect(parsed.assistantText).toContain("compute the divider");
    expect(parsed.toolCalls[0].arguments).toEqual({ targetVoutV: 5.0, vrefV: 0.6 });
    expect(parsed.usage?.totalTokens).toBe(245);
  });

  it("builds and parses Google Gemini functionDeclarations / functionCall payloads", () => {
    const payload = buildGeminiPayload({
      messages: SAMPLE_MESSAGES,
      tools: SAMPLE_TOOLS,
    });
    expect(payload.systemInstruction).toBeDefined();
    const contents = payload.contents as Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    expect(contents[1].role).toBe("model");
    expect(contents[1].parts[0].functionCall).toBeDefined();
    expect(contents[2].parts[0].functionResponse).toBeDefined();

    const parsed = parseGeminiResponse("google", "gemini-2.5-flash", {
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                functionCall: {
                  name: "eco_solve_feedback_divider",
                  args: { targetVoutV: 1.8, vrefV: 0.6 },
                },
              },
            ],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 25, totalTokenCount: 175 },
    });
    expect(parsed.protocol).toBe("google-gemini");
    expect(parsed.finishReason).toBe("tool_calls");
    expect(parsed.toolCalls[0].name).toBe("eco_solve_feedback_divider");
    expect(parsed.toolCalls[0].arguments).toEqual({ targetVoutV: 1.8, vrefV: 0.6 });
    expect(parsed.usage?.totalTokens).toBe(175);
  });
});
