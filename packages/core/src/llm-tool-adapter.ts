import { GLOBAL_MODEL_VENDORS, type GlobalModelVendorId, type VendorProtocolConfig } from "./llm-harness.js";

export interface UnifiedToolParameterSchema {
  type: "object";
  properties: Record<
    string,
    {
      type: "string" | "number" | "boolean" | "array" | "object";
      description: string;
      enum?: string[];
      items?: { type: string };
    }
  >;
  required?: string[];
}

export interface UnifiedToolDefinition {
  name: string;
  description: string;
  parameters: UnifiedToolParameterSchema;
}

export interface UnifiedToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Populated if the model emitted malformed JSON so AgentLoop can feed a self-correction error back */
  parseError?: string;
}

export type UnifiedChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string;
      /** DeepSeek R1/V3.2 thinking continuity within an active multi-tool turn */
      reasoningContent?: string;
      toolCalls?: UnifiedToolCall[];
    }
  | { role: "tool"; toolCallId: string; toolName: string; content: string };

export interface UnifiedTurnUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /** Unified KV Prefix Cache hit telemetry across DeepSeek, OpenAI, Anthropic, and Gemini */
  cachedPromptTokens?: number;
}

export interface UnifiedTurnResponse {
  vendor: GlobalModelVendorId;
  modelUsed: string;
  protocol: VendorProtocolConfig["protocol"];
  assistantText: string;
  reasoningText?: string;
  toolCalls: UnifiedToolCall[];
  finishReason: "stop" | "tool_calls" | "length" | "unknown";
  usage?: UnifiedTurnUsage;
}

export interface InvokeVendorTurnParams {
  vendor: GlobalModelVendorId;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  messages: UnifiedChatMessage[];
  tools?: UnifiedToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Max bounded retries on transient HTTP 429/5xx/network errors (default: 2) */
  maxRetries?: number;
}

function safeParseArgs(raw: unknown): { args: Record<string, unknown>; parseError?: string } {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { args: raw as Record<string, unknown> };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { args: {} };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { args: parsed as Record<string, unknown> };
      }
      return {
        args: { raw: parsed },
        parseError: `Tool arguments JSON must be an object, received ${typeof parsed}`,
      };
    } catch (err) {
      return {
        args: {},
        parseError: `Malformed JSON arguments: ${err instanceof Error ? err.message : String(err)} (raw=${trimmed.slice(0, 120)})`,
      };
    }
  }
  return { args: {} };
}

function safeJsonObjectForGemini(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { text: raw };
  }
}

/**
 * Deterministically sort tool definitions by name to maximize KV Prefix Cache hit rates
 * across DeepSeek, OpenAI, Anthropic, and Gemini.
 */
function sortToolsDeterministically(tools?: UnifiedToolDefinition[]): UnifiedToolDefinition[] {
  if (!tools || tools.length === 0) return [];
  return [...tools].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Find the index of the latest `user` message. Per DeepSeek Thinking-in-Tool-Use best practice,
 * `reasoning_content` MUST be preserved on assistant messages AFTER the latest user turn (within
 * the active tool-calling loop), and stripped on assistant messages from earlier turns.
 */
function lastUserMessageIndex(messages: UnifiedChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return i;
  }
  return -1;
}

// =============================================================================
// Protocol 1: OpenAI-Compatible Chat Completions + Tools
// Covers 8 vendors: OpenAI, DeepSeek, Qwen, GLM, Kimi, MiniMax, Doubao, Mistral
// =============================================================================
export function buildOpenAiCompatiblePayload(params: {
  model: string;
  messages: UnifiedChatMessage[];
  tools?: UnifiedToolDefinition[];
  temperature?: number;
  maxTokens?: number;
}): Record<string, unknown> {
  const lastUserIdx = lastUserMessageIndex(params.messages);
  const wireMessages = params.messages.map((m, idx) => {
    if (m.role === "system" || m.role === "user") {
      return { role: m.role, content: m.content };
    }
    if (m.role === "assistant") {
      const out: Record<string, unknown> = {
        role: "assistant",
        content: m.content || (m.toolCalls?.length ? null : ""),
      };
      // DeepSeek R1/V3.2 thinking-in-tool-use continuity: preserve reasoning_content in active turn
      if (m.reasoningContent && idx > lastUserIdx) {
        out.reasoning_content = m.reasoningContent;
      }
      if (m.toolCalls && m.toolCalls.length > 0) {
        out.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        }));
      }
      return out;
    }
    return {
      role: "tool",
      tool_call_id: m.toolCallId,
      content: m.content,
    };
  });

  const payload: Record<string, unknown> = {
    model: params.model,
    messages: wireMessages,
    max_tokens: params.maxTokens ?? 2048,
  };

  if (!/^(?:o[134]|deepseek-reasoner)/i.test(params.model)) {
    payload.temperature = params.temperature ?? 0;
  }

  const sortedTools = sortToolsDeterministically(params.tools);
  if (sortedTools.length > 0) {
    payload.tools = sortedTools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    payload.tool_choice = "auto";
  }

  return payload;
}

export function parseOpenAiCompatibleResponse(
  vendor: GlobalModelVendorId,
  modelUsed: string,
  raw: Record<string, unknown>,
): UnifiedTurnResponse {
  const choices = (raw.choices as Array<Record<string, unknown>> | undefined) ?? [];
  const first = choices[0] ?? {};
  const msg = (first.message as Record<string, unknown> | undefined) ?? {};
  const rawToolCalls = (msg.tool_calls as Array<Record<string, unknown>> | undefined) ?? [];

  const toolCalls: UnifiedToolCall[] = rawToolCalls.map((tc, idx) => {
    const fn = (tc.function as Record<string, unknown> | undefined) ?? {};
    const parsed = safeParseArgs(fn.arguments);
    return {
      id: typeof tc.id === "string" && tc.id ? tc.id : `tc_${idx + 1}`,
      name: String(fn.name ?? ""),
      arguments: parsed.args,
      parseError: parsed.parseError,
    };
  });

  const rawFinish = String(first.finish_reason ?? "");
  const finishReason: UnifiedTurnResponse["finishReason"] =
    toolCalls.length > 0 || rawFinish === "tool_calls"
      ? "tool_calls"
      : rawFinish === "stop"
        ? "stop"
        : rawFinish === "length"
          ? "length"
          : "unknown";

  const usageRaw = raw.usage as
    | (Record<string, unknown> & {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_cache_hit_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      })
    | undefined;

  const cachedPromptTokens =
    typeof usageRaw?.prompt_cache_hit_tokens === "number"
      ? usageRaw.prompt_cache_hit_tokens
      : typeof usageRaw?.prompt_tokens_details?.cached_tokens === "number"
        ? usageRaw.prompt_tokens_details.cached_tokens
        : undefined;

  return {
    vendor,
    modelUsed: typeof raw.model === "string" && raw.model ? raw.model : modelUsed,
    protocol: "openai-compatible",
    assistantText: typeof msg.content === "string" ? msg.content : "",
    reasoningText: typeof msg.reasoning_content === "string" ? msg.reasoning_content : undefined,
    toolCalls,
    finishReason,
    usage: usageRaw
      ? {
          promptTokens: usageRaw.prompt_tokens,
          completionTokens: usageRaw.completion_tokens,
          totalTokens: usageRaw.total_tokens,
          cachedPromptTokens,
        }
      : undefined,
  };
}

// =============================================================================
// Protocol 2: Anthropic Messages API + Tool Use + Ephemeral Prompt Cache Control
// =============================================================================
export function buildAnthropicPayload(params: {
  model: string;
  messages: UnifiedChatMessage[];
  tools?: UnifiedToolDefinition[];
  temperature?: number;
  maxTokens?: number;
}): Record<string, unknown> {
  const systemParts: string[] = [];
  const wireMessages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

  for (let i = 0; i < params.messages.length; i++) {
    const m = params.messages[i];
    if (m.role === "system") {
      systemParts.push(m.content);
      continue;
    }
    if (m.role === "user") {
      wireMessages.push({ role: "user", content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      if (m.content) {
        blocks.push({ type: "text", text: m.content });
      }
      for (const tc of m.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments ?? {},
        });
      }
      wireMessages.push({
        role: "assistant",
        content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }],
      });
      continue;
    }
    // Group adjacent tool results into one Anthropic user message
    const toolResultBlocks: Array<Record<string, unknown>> = [];
    while (i < params.messages.length && params.messages[i].role === "tool") {
      const tm = params.messages[i] as Extract<UnifiedChatMessage, { role: "tool" }>;
      toolResultBlocks.push({
        type: "tool_result",
        tool_use_id: tm.toolCallId,
        content: tm.content,
      });
      i++;
    }
    i--;
    wireMessages.push({ role: "user", content: toolResultBlocks });
  }

  const payload: Record<string, unknown> = {
    model: params.model,
    max_tokens: params.maxTokens ?? 2048,
    temperature: params.temperature ?? 0,
    messages: wireMessages,
  };
  if (systemParts.length > 0) {
    // Enable Anthropic KV Prefix Caching on the static system prompt
    payload.system = [
      {
        type: "text",
        text: systemParts.join("\n\n"),
        cache_control: { type: "ephemeral" },
      },
    ];
  }
  const sortedTools = sortToolsDeterministically(params.tools);
  if (sortedTools.length > 0) {
    payload.tools = sortedTools.map((t, idx) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
      ...(idx === sortedTools.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
    }));
  }
  return payload;
}

export function parseAnthropicResponse(
  vendor: GlobalModelVendorId,
  modelUsed: string,
  raw: Record<string, unknown>,
): UnifiedTurnResponse {
  const blocks = (raw.content as Array<Record<string, unknown>> | undefined) ?? [];
  const textParts: string[] = [];
  const reasoningParts: string[] = [];
  const toolCalls: UnifiedToolCall[] = [];

  for (const b of blocks) {
    if (b.type === "text" && typeof b.text === "string") {
      textParts.push(b.text);
    } else if (b.type === "thinking" && typeof b.thinking === "string") {
      reasoningParts.push(b.thinking);
    } else if (b.type === "tool_use") {
      const parsed = safeParseArgs(b.input);
      toolCalls.push({
        id: String(b.id ?? `ant_tc_${toolCalls.length + 1}`),
        name: String(b.name ?? ""),
        arguments: parsed.args,
        parseError: parsed.parseError,
      });
    }
  }

  const stopReason = String(raw.stop_reason ?? "");
  const finishReason: UnifiedTurnResponse["finishReason"] =
    toolCalls.length > 0 || stopReason === "tool_use"
      ? "tool_calls"
      : stopReason === "end_turn"
        ? "stop"
        : stopReason === "max_tokens"
          ? "length"
          : "unknown";

  const usageRaw = raw.usage as Record<string, number> | undefined;
  return {
    vendor,
    modelUsed: typeof raw.model === "string" && raw.model ? raw.model : modelUsed,
    protocol: "anthropic",
    assistantText: textParts.join("\n"),
    reasoningText: reasoningParts.length > 0 ? reasoningParts.join("\n") : undefined,
    toolCalls,
    finishReason,
    usage: usageRaw
      ? {
          promptTokens: usageRaw.input_tokens,
          completionTokens: usageRaw.output_tokens,
          totalTokens: (usageRaw.input_tokens ?? 0) + (usageRaw.output_tokens ?? 0) || undefined,
          cachedPromptTokens: usageRaw.cache_read_input_tokens,
        }
      : undefined,
  };
}

// =============================================================================
// Protocol 3: Google Gemini generateContent + Function Calling
// =============================================================================
export function buildGeminiPayload(params: {
  messages: UnifiedChatMessage[];
  tools?: UnifiedToolDefinition[];
  temperature?: number;
  maxTokens?: number;
}): Record<string, unknown> {
  const systemParts: string[] = [];
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

  for (let i = 0; i < params.messages.length; i++) {
    const m = params.messages[i];
    if (m.role === "system") {
      systemParts.push(m.content);
      continue;
    }
    if (m.role === "user") {
      contents.push({ role: "user", parts: [{ text: m.content }] });
      continue;
    }
    if (m.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments ?? {},
          },
        });
      }
      contents.push({ role: "model", parts: parts.length > 0 ? parts : [{ text: "" }] });
      continue;
    }
    const fnParts: Array<Record<string, unknown>> = [];
    while (i < params.messages.length && params.messages[i].role === "tool") {
      const tm = params.messages[i] as Extract<UnifiedChatMessage, { role: "tool" }>;
      fnParts.push({
        functionResponse: {
          name: tm.toolName,
          response: safeJsonObjectForGemini(tm.content),
        },
      });
      i++;
    }
    i--;
    contents.push({ role: "user", parts: fnParts });
  }

  const payload: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: params.temperature ?? 0,
      maxOutputTokens: params.maxTokens ?? 2048,
    },
  };
  if (systemParts.length > 0) {
    payload.systemInstruction = { parts: [{ text: systemParts.join("\n\n") }] };
  }
  const sortedTools = sortToolsDeterministically(params.tools);
  if (sortedTools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: sortedTools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }
  return payload;
}

export function parseGeminiResponse(
  vendor: GlobalModelVendorId,
  modelUsed: string,
  raw: Record<string, unknown>,
): UnifiedTurnResponse {
  const candidates = (raw.candidates as Array<Record<string, unknown>> | undefined) ?? [];
  const first = candidates[0] ?? {};
  const content = (first.content as Record<string, unknown> | undefined) ?? {};
  const parts = (content.parts as Array<Record<string, unknown>> | undefined) ?? [];

  const textParts: string[] = [];
  const toolCalls: UnifiedToolCall[] = [];
  for (const p of parts) {
    if (typeof p.text === "string") {
      textParts.push(p.text);
    } else if (p.functionCall && typeof p.functionCall === "object") {
      const fc = p.functionCall as Record<string, unknown>;
      const parsed = safeParseArgs(fc.args);
      toolCalls.push({
        id: `gemini_tc_${toolCalls.length + 1}`,
        name: String(fc.name ?? ""),
        arguments: parsed.args,
        parseError: parsed.parseError,
      });
    }
  }

  const rawFinish = String(first.finishReason ?? "");
  const finishReason: UnifiedTurnResponse["finishReason"] =
    toolCalls.length > 0
      ? "tool_calls"
      : rawFinish === "STOP"
        ? "stop"
        : rawFinish === "MAX_TOKENS"
          ? "length"
          : "unknown";

  const usageRaw = raw.usageMetadata as Record<string, number> | undefined;
  return {
    vendor,
    modelUsed,
    protocol: "google-gemini",
    assistantText: textParts.join("\n"),
    toolCalls,
    finishReason,
    usage: usageRaw
      ? {
          promptTokens: usageRaw.promptTokenCount,
          completionTokens: usageRaw.candidatesTokenCount,
          totalTokens: usageRaw.totalTokenCount,
          cachedPromptTokens: usageRaw.cachedContentTokenCount,
        }
      : undefined,
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function fetchWithBoundedRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxRetries: number,
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      if (resp.ok || !isRetryableStatus(resp.status) || attempt === maxRetries) {
        return resp;
      }
      // Consume body to free socket before backoff
      await resp.text().catch(() => {});
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt === maxRetries) throw err;
    }
    const backoffMs = 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
    await new Promise((r) => setTimeout(r, backoffMs));
  }
  throw lastErr ?? new Error("Exhausted bounded transient retries");
}

/**
 * Unified 10-Vendor Multi-Turn Tool-Calling Invocation Gateway.
 * Supports OpenAI-compatible (8 vendors), Anthropic Messages (with cache_control), and Google Gemini,
 * with bounded transient retry (stateless LLM calls only), DeepSeek reasoning_content continuity,
 * and KV prefix cache telemetry.
 */
export async function invokeVendorTurn(
  params: InvokeVendorTurnParams,
): Promise<UnifiedTurnResponse> {
  const cfg = GLOBAL_MODEL_VENDORS[params.vendor];
  if (!cfg) {
    throw new Error(`Unsupported global model vendor: ${String(params.vendor)}`);
  }
  const apiKey = params.apiKey ?? process.env[cfg.envApiKey];
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      `Missing API key for ${cfg.displayName}: configure env ${cfg.envApiKey} or provide a session API key.`,
    );
  }

  const model = params.model ?? cfg.defaultModel;
  const baseUrl = (params.baseUrl ?? cfg.defaultBaseUrl).replace(/\/$/, "");
  const timeoutMs = params.timeoutMs ?? 60_000;
  const maxRetries = params.maxRetries ?? 2;

  if (cfg.protocol === "anthropic") {
    const payload = buildAnthropicPayload({
      model,
      messages: params.messages,
      tools: params.tools,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
    });
    const resp = await fetchWithBoundedRetry(
      `${baseUrl}/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey.trim(),
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(payload),
      },
      timeoutMs,
      maxRetries,
    );
    if (!resp.ok) {
      throw new Error(`Anthropic HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
    }
    return parseAnthropicResponse(params.vendor, model, (await resp.json()) as Record<string, unknown>);
  }

  if (cfg.protocol === "google-gemini") {
    const payload = buildGeminiPayload({
      messages: params.messages,
      tools: params.tools,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
    });
    const resp = await fetchWithBoundedRetry(
      `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      },
      timeoutMs,
      maxRetries,
    );
    if (!resp.ok) {
      throw new Error(`Google Gemini HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
    }
    return parseGeminiResponse(params.vendor, model, (await resp.json()) as Record<string, unknown>);
  }

  const payload = buildOpenAiCompatiblePayload({
    model,
    messages: params.messages,
    tools: params.tools,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
  });
  const resp = await fetchWithBoundedRetry(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify(payload),
    },
    timeoutMs,
    maxRetries,
  );
  if (!resp.ok) {
    throw new Error(`${cfg.displayName} HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  }
  return parseOpenAiCompatibleResponse(
    params.vendor,
    model,
    (await resp.json()) as Record<string, unknown>,
  );
}
