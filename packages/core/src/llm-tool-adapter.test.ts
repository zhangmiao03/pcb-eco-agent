import { describe, expect, it } from "vitest";
import { CURATED_VENDOR_MODELS, GLOBAL_MODEL_VENDORS } from "./llm-harness.js";
import {
  buildAnthropicPayload,
  buildGeminiPayload,
  buildOpenAiCompatiblePayload,
  parseAnthropicResponse,
  parseGeminiResponse,
  parseOpenAiCompatibleModelList,
  parseOpenAiCompatibleResponse,
  parseOpenAiSseStream,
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

  it("builds and parses Anthropic Messages tool_use / tool_result payloads with prompt cache_control", () => {
    const payload = buildAnthropicPayload({
      model: "claude-3-5-sonnet-latest",
      messages: SAMPLE_MESSAGES,
      tools: SAMPLE_TOOLS,
    });
    const sysBlocks = payload.system as Array<{ text: string; cache_control?: { type: string } }>;
    expect(sysBlocks[0].text).toBe("You are a hardware ECO agent.");
    expect(sysBlocks[0].cache_control?.type).toBe("ephemeral");
    const toolsArr = payload.tools as Array<{ input_schema: unknown; cache_control?: { type: string } }>;
    expect(toolsArr[0].input_schema).toBeDefined();
    expect(toolsArr[0].cache_control?.type).toBe("ephemeral");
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
      usage: { input_tokens: 200, output_tokens: 45, cache_read_input_tokens: 128 },
    });
    expect(parsed.protocol).toBe("anthropic");
    expect(parsed.finishReason).toBe("tool_calls");
    expect(parsed.assistantText).toContain("compute the divider");
    expect(parsed.toolCalls[0].arguments).toEqual({ targetVoutV: 5.0, vrefV: 0.6 });
    expect(parsed.usage?.totalTokens).toBe(245);
    expect(parsed.usage?.cachedPromptTokens).toBe(128);
  });

  it("preserves DeepSeek reasoning_content within active tool turn and strips it on older turns", () => {
    const payload = buildOpenAiCompatiblePayload({
      model: "deepseek-reasoner",
      messages: [
        { role: "system", content: "STATIC" },
        { role: "user", content: "turn 1" },
        { role: "assistant", content: "old ans", reasoningContent: "OLD_THOUGHT_SHOULD_STRIP" },
        { role: "user", content: "turn 2" },
        {
          role: "assistant",
          content: "",
          reasoningContent: "ACTIVE_TURN_THOUGHT_MUST_KEEP",
          toolCalls: [{ id: "tc1", name: "eco_solve_feedback_divider", arguments: { targetVoutV: 3.3, vrefV: 0.6 } }],
        },
        { role: "tool", toolCallId: "tc1", toolName: "eco_solve_feedback_divider", content: "{}" },
      ],
      tools: SAMPLE_TOOLS,
    });
    const wire = payload.messages as Array<Record<string, unknown>>;
    expect(wire[2].reasoning_content).toBeUndefined();
    expect(wire[4].reasoning_content).toBe("ACTIVE_TURN_THOUGHT_MUST_KEEP");
    expect(payload.temperature).toBeUndefined();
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

  it("supports DeepSeek-V4.1-Flash effort parameter, multimodal images across 3 protocols, and live /models parsing", () => {
    expect(GLOBAL_MODEL_VENDORS.deepseek.defaultModel).toBe("deepseek-flash");
    expect(Object.keys(CURATED_VENDOR_MODELS)).toHaveLength(10);

    const visionMsg: UnifiedChatMessage[] = [
      { role: "system", content: "Visual hardware auditor" },
      {
        role: "user",
        content: "Inspect this schematic canvas",
        images: [{ mimeType: "image/png", base64: "AAAA", label: "P1" }],
      },
    ];

    // 1. OpenAI-compatible (DeepSeek-V4.1-Flash) with effort=max + image_url
    const dsPayload = buildOpenAiCompatiblePayload({
      vendor: "deepseek",
      model: "deepseek-flash",
      messages: visionMsg,
      effort: "max",
    });
    expect(dsPayload.reasoning_effort).toBe("max");
    expect(dsPayload.temperature).toBeUndefined();
    expect(dsPayload.max_tokens).toBe(8192);
    const dsUserContent = (dsPayload.messages as Array<{ content: unknown }>)[1].content as Array<Record<string, unknown>>;
    expect(dsUserContent[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/png;base64,AAAA" },
    });

    // Non-reasoning OpenAI model must NOT receive reasoning_effort
    const gptPayload = buildOpenAiCompatiblePayload({
      vendor: "openai",
      model: "gpt-4o-mini",
      messages: visionMsg,
      effort: "high",
    });
    expect(gptPayload.reasoning_effort).toBeUndefined();
    expect(gptPayload.temperature).toBe(0);

    // 2. Anthropic image block
    const antPayload = buildAnthropicPayload({
      model: "claude-3-5-sonnet-latest",
      messages: visionMsg,
    });
    const antUserContent = (antPayload.messages as Array<{ content: unknown }>)[0].content as Array<Record<string, unknown>>;
    expect(antUserContent[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAAA" },
    });

    // 3. Gemini inlineData block
    const gemPayload = buildGeminiPayload({ messages: visionMsg });
    const gemParts = (gemPayload.contents as Array<{ parts: Array<Record<string, unknown>> }>)[0].parts;
    expect(gemParts[1]).toEqual({ inlineData: { mimeType: "image/png", data: "AAAA" } });

    // 4. Parse live DeepSeek /v1/models schema
    const models = parseOpenAiCompatibleModelList("deepseek", {
      data: [
        {
          id: "deepseek-v4-pro",
          owned_by: "deepseek",
          name: "DeepSeek-V4-Pro",
          context_window: 1048576,
          max_output_tokens: 393216,
          input_modalities: ["text"],
          effort: { supported_levels: ["low", "high", "max"], default_level: "high" },
        },
        {
          id: "deepseek-flash",
          owned_by: "deepseek",
          name: "DeepSeek-V4.1-Flash",
          context_window: 1048576,
          max_output_tokens: 393216,
          input_modalities: ["text", "image"],
          effort: { supported_levels: ["low", "high", "max"], default_level: "high" },
          client_metadata: { "deepseek-harness": { badge: { text: "1214" } } },
        },
      ],
    });
    expect(models[0].id).toBe("deepseek-flash");
    expect(models[0].isDefault).toBe(true);
    expect(models[0].supportsVision).toBe(true);
    expect(models[0].badge).toBe("1214");
    expect(models[0].supportedEffortLevels).toEqual(["low", "high", "max"]);
    expect(models[1].id).toBe("deepseek-v4-pro");
    expect(models[1].supportsVision).toBe(false);
  });

  it("parses chunked OpenAI/DeepSeek SSE stream with reasoning, content, fragmented tool_calls, and KV cache usage", async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'data: {"id":"1","model":"deepseek-flash","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"Thinking "}}]}\n\n',
      'data: {"id":"1","model":"deepseek-flash","choices":[{"index":0,"delta":{"reasoning_content":"step 1","content":"准备调用"}}]}\n',
      'data: {"id":"1","model":"deepseek-flash","choices":[{"index":0,"delta":{"content":"分压求解器","tool_calls":[{"index":0,"id":"call_sse_1","type":"function","function":{"name":"eco_solve_","arguments":"{\\"targetVoutV\\":"}}]}}]}\n\n',
      'data: {"id":"1","model":"deepseek-flash","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"feedback_divider","arguments":"3.3,\\"vrefV\\":0.6}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":500,"completion_tokens":40,"total_tokens":540,"prompt_cache_hit_tokens":320}}\n\n',
      "data: [DONE]\n\n",
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    });

    const deltas: Array<{ textDelta?: string; reasoningDelta?: string }> = [];
    const res = await parseOpenAiSseStream(stream, "deepseek", "deepseek-flash", (d) => deltas.push(d));

    expect(deltas.length).toBeGreaterThanOrEqual(3);
    expect(res.reasoningText).toBe("Thinking step 1");
    expect(res.assistantText).toBe("准备调用分压求解器");
    expect(res.finishReason).toBe("tool_calls");
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0]).toEqual({
      id: "call_sse_1",
      name: "eco_solve_feedback_divider",
      arguments: { targetVoutV: 3.3, vrefV: 0.6 },
    });
    expect(res.usage?.cachedPromptTokens).toBe(320);
    expect(res.usage?.totalTokens).toBe(540);
  });
});
