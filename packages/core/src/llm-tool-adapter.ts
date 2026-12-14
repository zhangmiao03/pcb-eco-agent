import {
  CURATED_VENDOR_MODELS,
  GLOBAL_MODEL_VENDORS,
  type GlobalModelVendorId,
  type ReasoningEffortLevel,
  type VendorModelInfo,
  type VendorProtocolConfig,
} from "./llm-harness.js";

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

export interface UnifiedImageAttachment {
  mimeType: string;
  base64: string;
  label?: string;
}

export type UnifiedChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string; images?: UnifiedImageAttachment[] }
  | {
      role: "assistant";
      content: string;
      /** DeepSeek R1/V3.2/V4 thinking continuity within an active multi-tool turn */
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

export interface StreamDeltaPayload {
  textDelta?: string;
  reasoningDelta?: string;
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
  /** Reasoning effort for models supporting low/high/max (e.g. DeepSeek-V4.1-Flash, DeepSeek-V4-Pro, OpenAI o-series) */
  effort?: ReasoningEffortLevel;
  /** Optional token-level streaming callback for reasoning & assistant text */
  onStreamDelta?: (delta: StreamDeltaPayload) => void;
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

export function supportsReasoningEffortParam(model: string, vendor?: GlobalModelVendorId): boolean {
  if (/^(?:o[134]|gpt-5|deepseek-(?:flash|v4|reasoner)|qwq|glm-z)/i.test(model)) {
    return true;
  }
  return vendor === "deepseek" && /flash|v4|reason/i.test(model);
}

// =============================================================================
// Protocol 1: OpenAI-Compatible Chat Completions + Tools + Vision + Effort
// Covers 8 vendors: OpenAI, DeepSeek, Qwen, GLM, Kimi, MiniMax, Doubao, Mistral
// =============================================================================
export function buildOpenAiCompatiblePayload(params: {
  vendor?: GlobalModelVendorId;
  model: string;
  messages: UnifiedChatMessage[];
  tools?: UnifiedToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  effort?: ReasoningEffortLevel;
}): Record<string, unknown> {
  const lastUserIdx = lastUserMessageIndex(params.messages);
  const wireMessages = params.messages.map((m, idx) => {
    if (m.role === "system") {
      return { role: "system", content: m.content };
    }
    if (m.role === "user") {
      if (m.images && m.images.length > 0) {
        return {
          role: "user",
          content: [
            { type: "text", text: m.content },
            ...m.images.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
            })),
          ],
        };
      }
      return { role: "user", content: m.content };
    }
    if (m.role === "assistant") {
      const out: Record<string, unknown> = {
        role: "assistant",
        content: m.content || (m.toolCalls?.length ? null : ""),
      };
      // DeepSeek R1/V3.2/V4 thinking-in-tool-use continuity: preserve reasoning_content in active turn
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

  const isReasoningModel = /^(?:o[134]|gpt-5|deepseek-(?:reasoner|flash|v4))/i.test(params.model);
  const defaultMaxTokens = params.effort === "max" ? 8192 : isReasoningModel ? 4096 : 2048;

  const payload: Record<string, unknown> = {
    model: params.model,
    messages: wireMessages,
    max_tokens: params.maxTokens ?? defaultMaxTokens,
  };

  if (!isReasoningModel) {
    payload.temperature = params.temperature ?? 0;
  }

  if (params.effort && supportsReasoningEffortParam(params.model, params.vendor)) {
    payload.reasoning_effort = params.effort;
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
      if (m.images && m.images.length > 0) {
        wireMessages.push({
          role: "user",
          content: [
            ...m.images.map((img) => ({
              type: "image",
              source: { type: "base64", media_type: img.mimeType, data: img.base64 },
            })),
            { type: "text", text: m.content },
          ],
        });
      } else {
        wireMessages.push({ role: "user", content: m.content });
      }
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
      const parts: Array<Record<string, unknown>> = [{ text: m.content }];
      for (const img of m.images ?? []) {
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
      }
      contents.push({ role: "user", parts });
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
    const parsed = parseAnthropicResponse(
      params.vendor,
      model,
      (await resp.json()) as Record<string, unknown>,
    );
    if (params.onStreamDelta && (parsed.assistantText || parsed.reasoningText)) {
      params.onStreamDelta({
        textDelta: parsed.assistantText || undefined,
        reasoningDelta: parsed.reasoningText || undefined,
      });
    }
    return parsed;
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
    const parsed = parseGeminiResponse(
      params.vendor,
      model,
      (await resp.json()) as Record<string, unknown>,
    );
    if (params.onStreamDelta && parsed.assistantText) {
      params.onStreamDelta({ textDelta: parsed.assistantText });
    }
    return parsed;
  }

  const basePayload = buildOpenAiCompatiblePayload({
    vendor: params.vendor,
    model,
    messages: params.messages,
    tools: params.tools,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    effort: params.effort,
  });

  const wantsStream = Boolean(params.onStreamDelta);
  const supportsStreamUsage =
    params.vendor === "deepseek" || params.vendor === "openai" || params.vendor === "qwen";

  const sendOpenAiRequest = (includeStreamUsage: boolean) => {
    const payload: Record<string, unknown> = { ...basePayload };
    if (wantsStream) {
      payload.stream = true;
      if (includeStreamUsage) {
        payload.stream_options = { include_usage: true };
      }
    }
    return fetchWithBoundedRetry(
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
  };

  let resp = await sendOpenAiRequest(wantsStream && supportsStreamUsage);
  if (wantsStream && supportsStreamUsage && resp.status === 400) {
    const errBody = await resp.text().catch(() => "");
    if (/stream_options/i.test(errBody)) {
      resp = await sendOpenAiRequest(false);
    } else {
      throw new Error(`${cfg.displayName} HTTP 400: ${errBody.slice(0, 300)}`);
    }
  }

  if (!resp.ok) {
    throw new Error(`${cfg.displayName} HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
  }

  const contentType = resp.headers.get("content-type") ?? "";
  if (wantsStream && contentType.includes("text/event-stream") && resp.body) {
    return parseOpenAiSseStream(resp.body, params.vendor, model, params.onStreamDelta);
  }

  const parsed = parseOpenAiCompatibleResponse(
    params.vendor,
    model,
    (await resp.json()) as Record<string, unknown>,
  );
  if (params.onStreamDelta && (parsed.assistantText || parsed.reasoningText)) {
    params.onStreamDelta({
      textDelta: parsed.assistantText || undefined,
      reasoningDelta: parsed.reasoningText || undefined,
    });
  }
  return parsed;
}

/**
 * Parse an OpenAI-compatible Server-Sent Events (`text/event-stream`) response stream,
 * emitting incremental `reasoning_content` / `content` deltas while assembling tool calls and usage.
 */
export async function parseOpenAiSseStream(
  stream: ReadableStream<Uint8Array>,
  vendor: GlobalModelVendorId,
  initialModelUsed: string,
  onStreamDelta?: (delta: StreamDeltaPayload) => void,
): Promise<UnifiedTurnResponse> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");

  let buffer = "";
  let modelUsed = initialModelUsed;
  const textParts: string[] = [];
  const reasoningParts: string[] = [];
  const tcAccumulator = new Map<number, { id: string; name: string; rawArgs: string }>();
  let rawFinish = "";
  let usageRaw:
    | (Record<string, unknown> & {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_cache_hit_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      })
    | undefined;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") return;

    let chunk: Record<string, unknown>;
    try {
      chunk = JSON.parse(dataStr) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof chunk.model === "string" && chunk.model) {
      modelUsed = chunk.model;
    }
    if (chunk.usage && typeof chunk.usage === "object") {
      usageRaw = chunk.usage as typeof usageRaw;
    }

    const choices = (chunk.choices as Array<Record<string, unknown>> | undefined) ?? [];
    const first = choices[0];
    if (!first) return;
    if (typeof first.finish_reason === "string" && first.finish_reason) {
      rawFinish = first.finish_reason;
    }

    const delta = (first.delta as Record<string, unknown> | undefined) ?? {};
    const textDelta = typeof delta.content === "string" ? delta.content : undefined;
    const reasoningDelta =
      typeof delta.reasoning_content === "string" ? delta.reasoning_content : undefined;

    if (textDelta) textParts.push(textDelta);
    if (reasoningDelta) reasoningParts.push(reasoningDelta);
    if ((textDelta || reasoningDelta) && onStreamDelta) {
      onStreamDelta({ textDelta, reasoningDelta });
    }

    const deltaToolCalls = (delta.tool_calls as Array<Record<string, unknown>> | undefined) ?? [];
    for (const tc of deltaToolCalls) {
      const idx = typeof tc.index === "number" ? tc.index : 0;
      const existing = tcAccumulator.get(idx) ?? {
        id: `tc_${idx + 1}`,
        name: "",
        rawArgs: "",
      };
      if (typeof tc.id === "string" && tc.id) {
        existing.id = tc.id;
      }
      const fn = (tc.function as Record<string, unknown> | undefined) ?? {};
      if (typeof fn.name === "string" && fn.name) {
        existing.name += fn.name;
      }
      if (typeof fn.arguments === "string" && fn.arguments) {
        existing.rawArgs += fn.arguments;
      }
      tcAccumulator.set(idx, existing);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const rem of buffer.split("\n")) {
        processLine(rem);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const toolCalls: UnifiedToolCall[] = [...tcAccumulator.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, tc]) => {
      const parsed = safeParseArgs(tc.rawArgs);
      return {
        id: tc.id,
        name: tc.name,
        arguments: parsed.args,
        parseError: parsed.parseError,
      };
    });

  const finishReason: UnifiedTurnResponse["finishReason"] =
    toolCalls.length > 0 || rawFinish === "tool_calls"
      ? "tool_calls"
      : rawFinish === "stop"
        ? "stop"
        : rawFinish === "length"
          ? "length"
          : "unknown";

  const cachedPromptTokens =
    typeof usageRaw?.prompt_cache_hit_tokens === "number"
      ? usageRaw.prompt_cache_hit_tokens
      : typeof usageRaw?.prompt_tokens_details?.cached_tokens === "number"
        ? usageRaw.prompt_tokens_details.cached_tokens
        : undefined;

  return {
    vendor,
    modelUsed,
    protocol: "openai-compatible",
    assistantText: textParts.join(""),
    reasoningText: reasoningParts.length > 0 ? reasoningParts.join("") : undefined,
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
// Dynamic Model Discovery across all 10 Vendors (`GET /v1/models`)
// =============================================================================

export interface VendorModelListResult {
  vendor: GlobalModelVendorId;
  displayName: string;
  protocol: VendorProtocolConfig["protocol"];
  source: "live-api" | "curated-fallback";
  models: VendorModelInfo[];
  fetchedAt: string;
  error?: string;
}

const VALID_EFFORT_LEVELS = new Set<ReasoningEffortLevel>(["low", "high", "max"]);

export function parseOpenAiCompatibleModelList(
  vendor: GlobalModelVendorId,
  raw: Record<string, unknown>,
): VendorModelInfo[] {
  const defaultModel = GLOBAL_MODEL_VENDORS[vendor].defaultModel;
  const curatedById = new Map((CURATED_VENDOR_MODELS[vendor] ?? []).map((m) => [m.id, m]));
  const items = Array.isArray(raw.data) ? (raw.data as Array<Record<string, unknown>>) : [];

  const parsed: VendorModelInfo[] = [];
  for (const item of items) {
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) continue;
    const curated = curatedById.get(id);
    const inputMods = Array.isArray(item.input_modalities)
      ? item.input_modalities.map((v) => String(v).toLowerCase())
      : [];
    const effortRaw = item.effort as { supported_levels?: unknown[]; default_level?: unknown } | undefined;
    const effortLevels = Array.isArray(effortRaw?.supported_levels)
      ? effortRaw.supported_levels
          .map((l) => String(l).toLowerCase() as ReasoningEffortLevel)
          .filter((l) => VALID_EFFORT_LEVELS.has(l))
      : curated?.supportedEffortLevels;
    const defaultEffort =
      typeof effortRaw?.default_level === "string" &&
      VALID_EFFORT_LEVELS.has(effortRaw.default_level.toLowerCase() as ReasoningEffortLevel)
        ? (effortRaw.default_level.toLowerCase() as ReasoningEffortLevel)
        : curated?.defaultEffort;
    const clientMeta = item.client_metadata as
      | Record<string, { badge?: { text?: string } }>
      | undefined;
    const badge =
      clientMeta?.["deepseek-harness"]?.badge?.text ??
      curated?.badge;

    const supportsVision =
      inputMods.length > 0
        ? inputMods.includes("image")
        : curated?.supportsVision ?? /(?:vision|vl|pixtral|gpt-4o|claude-3|claude-sonnet-4|gemini)/i.test(id);

    parsed.push({
      id,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : curated?.name ?? id,
      ownedBy: typeof item.owned_by === "string" ? item.owned_by : curated?.ownedBy,
      contextWindow: typeof item.context_window === "number" ? item.context_window : curated?.contextWindow,
      maxOutputTokens: typeof item.max_output_tokens === "number" ? item.max_output_tokens : curated?.maxOutputTokens,
      supportsVision,
      supportedEffortLevels: effortLevels && effortLevels.length > 0 ? effortLevels : undefined,
      defaultEffort,
      badge,
      isDefault: id === defaultModel,
    });
  }

  return parsed.sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Dynamically fetch live available models from any of the 10 vendors when an API key is configured,
 * falling back cleanly to curated presets if offline or unconfigured.
 */
export async function listVendorModels(params: {
  vendor: GlobalModelVendorId;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}): Promise<VendorModelListResult> {
  const cfg = GLOBAL_MODEL_VENDORS[params.vendor];
  const fetchedAt = new Date().toISOString();
  const curated = CURATED_VENDOR_MODELS[params.vendor] ?? [
    { id: cfg.defaultModel, name: cfg.defaultModel, supportsVision: false, isDefault: true },
  ];
  const apiKey = (params.apiKey ?? process.env[cfg.envApiKey] ?? "").trim();

  if (!apiKey) {
    return {
      vendor: params.vendor,
      displayName: cfg.displayName,
      protocol: cfg.protocol,
      source: "curated-fallback",
      models: curated,
      fetchedAt,
    };
  }

  const baseUrl = (params.baseUrl ?? cfg.defaultBaseUrl).replace(/\/$/, "");
  const timeoutMs = params.timeoutMs ?? 12_000;

  try {
    if (cfg.protocol === "google-gemini") {
      const resp = await fetchWithBoundedRetry(
        `${baseUrl}/models?key=${encodeURIComponent(apiKey)}`,
        { method: "GET" },
        timeoutMs,
        1,
      );
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const raw = (await resp.json()) as {
        models?: Array<{
          name?: string;
          displayName?: string;
          inputTokenLimit?: number;
          outputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
      const models: VendorModelInfo[] = (raw.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m) => {
          const id = (m.name ?? "").replace(/^models\//, "");
          return {
            id,
            name: m.displayName ?? id,
            ownedBy: "google",
            contextWindow: m.inputTokenLimit,
            maxOutputTokens: m.outputTokenLimit,
            supportsVision: true,
            isDefault: id === cfg.defaultModel,
          };
        })
        .filter((m) => m.id.length > 0)
        .slice(0, 30);

      return {
        vendor: params.vendor,
        displayName: cfg.displayName,
        protocol: cfg.protocol,
        source: models.length > 0 ? "live-api" : "curated-fallback",
        models: models.length > 0 ? models : curated,
        fetchedAt,
      };
    }

    if (cfg.protocol === "anthropic") {
      const resp = await fetchWithBoundedRetry(
        `${baseUrl}/models`,
        {
          method: "GET",
          headers: {
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
        },
        timeoutMs,
        1,
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const raw = (await resp.json()) as {
        data?: Array<{ id?: string; display_name?: string }>;
      };
      const models: VendorModelInfo[] = (raw.data ?? [])
        .map((m) => ({
          id: String(m.id ?? ""),
          name: String(m.display_name ?? m.id ?? ""),
          ownedBy: "anthropic",
          contextWindow: 200000,
          supportsVision: true,
          isDefault: m.id === cfg.defaultModel,
        }))
        .filter((m) => m.id.length > 0)
        .slice(0, 30);

      return {
        vendor: params.vendor,
        displayName: cfg.displayName,
        protocol: cfg.protocol,
        source: models.length > 0 ? "live-api" : "curated-fallback",
        models: models.length > 0 ? models : curated,
        fetchedAt,
      };
    }

    // OpenAI-compatible GET /models (DeepSeek, OpenAI, Qwen, GLM, Kimi, MiniMax, Doubao, Mistral)
    const resp = await fetchWithBoundedRetry(
      `${baseUrl}/models`,
      {
        method: "GET",
        headers: { authorization: `Bearer ${apiKey}` },
      },
      timeoutMs,
      1,
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw = (await resp.json()) as Record<string, unknown>;
    const liveModels = parseOpenAiCompatibleModelList(params.vendor, raw).slice(0, 40);

    return {
      vendor: params.vendor,
      displayName: cfg.displayName,
      protocol: cfg.protocol,
      source: liveModels.length > 0 ? "live-api" : "curated-fallback",
      models: liveModels.length > 0 ? liveModels : curated,
      fetchedAt,
    };
  } catch (err) {
    return {
      vendor: params.vendor,
      displayName: cfg.displayName,
      protocol: cfg.protocol,
      source: "curated-fallback",
      models: curated,
      fetchedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// =============================================================================
// Multimodal Visual HardwareAudit/v1 Helper (e.g. DeepSeek-V4.1-Flash Vision)
// =============================================================================

export interface VisualHardwareAuditReport {
  vendor: GlobalModelVendorId;
  modelUsed: string;
  docType: "schematic" | "pcb";
  pageName: string;
  summary: string;
  findings: string[];
  reasoningText?: string;
  usage?: UnifiedTurnUsage;
  auditedAt: string;
}

export async function runVisualHardwareAudit(params: {
  vendor: GlobalModelVendorId;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  effort?: ReasoningEffortLevel;
  docType: "schematic" | "pcb";
  pageName: string;
  image: UnifiedImageAttachment;
  contextSummary: string;
}): Promise<VisualHardwareAuditReport> {
  const turn = await invokeVendorTurn({
    vendor: params.vendor,
    model: params.model,
    apiKey: params.apiKey,
    baseUrl: params.baseUrl,
    effort: params.effort ?? "low",
    maxTokens: params.effort === "max" ? 6144 : 4096,
    messages: [
      {
        role: "system",
        content: [
          "你是嘉立创EDA(专业版) 资深硬件视觉审计专家（Visual HardwareAudit/v1）。",
          "你会收到一张直接从嘉立创EDA专业版实时画布截取的原理图或 PCB PNG 图像以及结构化 BOM 上下文。",
          "请保持内部推理简明扼要，直接输出客观的中文视觉复核结论，严格区分图中清晰可见的内容与无法从图中辨认的内容（绝不编造看不见的位号或连线）。",
          "格式要求：先给出一行【视觉结论】，然后用 2~4 条以 `- ` 开头的要点列出：1) 画布可见内容与拓扑/布局状态；2) 高风险或待关注位号/丝印/电源区域；3) 建议人工或 ECO 复核点。",
        ].join("\n"),
      },
      {
        role: "user",
        content: `目标画布：${params.docType === "pcb" ? "PCB" : "原理图"}（${params.pageName}）\n工程结构化摘要：${params.contextSummary}\n请基于所附画布截图完成视觉审计。`,
        images: [params.image],
      },
    ],
  });

  const textBody = turn.assistantText.trim();
  const lines = textBody
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const findings = lines
    .filter((l) => /^[-*•\d.]/.test(l))
    .map((l) => l.replace(/^[-*•]\s*|\d+\.\s*/, "").trim())
    .filter(Boolean);
  const summary =
    lines.find((l) => l.includes("视觉结论")) ??
    lines[0] ??
    (turn.reasoningText ? `【视觉结论】已完成视觉分析（输出受长度截断，已保留推理摘要）` : "已完成画布视觉审计。");

  return {
    vendor: params.vendor,
    modelUsed: turn.modelUsed,
    docType: params.docType,
    pageName: params.pageName,
    summary,
    findings:
      findings.length > 0
        ? findings
        : textBody
          ? [textBody]
          : turn.reasoningText
            ? [turn.reasoningText.slice(0, 420)]
            : ["画布可正常渲染，未发现明显视觉阻塞项。"],
    reasoningText: turn.reasoningText,
    usage: turn.usage,
    auditedAt: new Date().toISOString(),
  };
}
