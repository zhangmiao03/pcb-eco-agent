import { checkElectricalSafetyMargin, solveBasicPartFeedbackDivider } from "./formula-engine.js";
import type { FeedbackDividerSolution } from "./types.js";

export type GlobalModelVendorId =
  | "openai"
  | "anthropic"
  | "google"
  | "deepseek"
  | "qwen"
  | "glm"
  | "kimi"
  | "minimax"
  | "doubao"
  | "mistral";

export type ReasoningEffortLevel = "low" | "high" | "max";

export interface VendorModelInfo {
  id: string;
  name: string;
  ownedBy?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsVision: boolean;
  supportedEffortLevels?: ReasoningEffortLevel[];
  defaultEffort?: ReasoningEffortLevel;
  badge?: string;
  isDefault?: boolean;
}

export interface VendorProtocolConfig {
  id: GlobalModelVendorId;
  displayName: string;
  protocol: "openai-compatible" | "anthropic" | "google-gemini";
  defaultBaseUrl: string;
  envApiKey: string;
  defaultModel: string;
}

/**
 * Exact 10 registered global model vendors matching competition application.
 */
export const GLOBAL_MODEL_VENDORS: Record<GlobalModelVendorId, VendorProtocolConfig> = {
  openai: {
    id: "openai",
    displayName: "OpenAI",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.openai.com/v1",
    envApiKey: "OPENAI_API_KEY",
    defaultModel: "gpt-4o-mini",
  },
  anthropic: {
    id: "anthropic",
    displayName: "Anthropic",
    protocol: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    envApiKey: "ANTHROPIC_API_KEY",
    defaultModel: "claude-3-5-sonnet-latest",
  },
  google: {
    id: "google",
    displayName: "Google",
    protocol: "google-gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    envApiKey: "GEMINI_API_KEY",
    defaultModel: "gemini-2.5-flash",
  },
  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    envApiKey: "DEEPSEEK_API_KEY",
    defaultModel: "deepseek-flash",
  },
  qwen: {
    id: "qwen",
    displayName: "阿里云（通义千问 Qwen）",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    envApiKey: "DASHSCOPE_API_KEY",
    defaultModel: "qwen-plus",
  },
  glm: {
    id: "glm",
    displayName: "智谱 AI（GLM）",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    envApiKey: "ZHIPU_API_KEY",
    defaultModel: "glm-4-plus",
  },
  kimi: {
    id: "kimi",
    displayName: "月之暗面（Kimi）",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    envApiKey: "MOONSHOT_API_KEY",
    defaultModel: "moonshot-v1-8k",
  },
  minimax: {
    id: "minimax",
    displayName: "MiniMax",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.minimax.chat/v1",
    envApiKey: "MINIMAX_API_KEY",
    defaultModel: "MiniMax-Text-01",
  },
  doubao: {
    id: "doubao",
    displayName: "字节跳动（豆包 Doubao）",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    envApiKey: "ARK_API_KEY",
    defaultModel: "doubao-1-5-pro-32k-250115",
  },
  mistral: {
    id: "mistral",
    displayName: "Mistral AI",
    protocol: "openai-compatible",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    envApiKey: "MISTRAL_API_KEY",
    defaultModel: "mistral-large-latest",
  },
};

/**
 * Curated baseline models for all 10 vendors (used when offline / unconfigured,
 * and merged/superseded by live GET /models discovery when an API key is active).
 */
export const CURATED_VENDOR_MODELS: Record<GlobalModelVendorId, VendorModelInfo[]> = {
  deepseek: [
    {
      id: "deepseek-flash",
      name: "DeepSeek-V4.1-Flash",
      ownedBy: "deepseek",
      contextWindow: 1048576,
      maxOutputTokens: 393216,
      supportsVision: true,
      supportedEffortLevels: ["low", "high", "max"],
      defaultEffort: "high",
      badge: "1214",
      isDefault: true,
    },
    {
      id: "deepseek-v4-pro",
      name: "DeepSeek-V4-Pro",
      ownedBy: "deepseek",
      contextWindow: 1048576,
      maxOutputTokens: 393216,
      supportsVision: false,
      supportedEffortLevels: ["low", "high", "max"],
      defaultEffort: "high",
    },
    {
      id: "deepseek-chat",
      name: "DeepSeek Chat (Alias)",
      ownedBy: "deepseek",
      contextWindow: 128000,
      supportsVision: false,
    },
    {
      id: "deepseek-reasoner",
      name: "DeepSeek Reasoner",
      ownedBy: "deepseek",
      contextWindow: 128000,
      supportsVision: false,
    },
  ],
  openai: [
    { id: "gpt-4o-mini", name: "GPT-4o mini", ownedBy: "openai", contextWindow: 128000, supportsVision: true, isDefault: true },
    { id: "gpt-4o", name: "GPT-4o", ownedBy: "openai", contextWindow: 128000, supportsVision: true },
    { id: "o3-mini", name: "o3-mini", ownedBy: "openai", contextWindow: 200000, supportsVision: false, supportedEffortLevels: ["low", "high"] },
  ],
  anthropic: [
    { id: "claude-3-5-sonnet-latest", name: "Claude 3.5 Sonnet", ownedBy: "anthropic", contextWindow: 200000, supportsVision: true, isDefault: true },
    { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4", ownedBy: "anthropic", contextWindow: 200000, supportsVision: true },
  ],
  google: [
    { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", ownedBy: "google", contextWindow: 1048576, supportsVision: true, isDefault: true },
    { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", ownedBy: "google", contextWindow: 1048576, supportsVision: true },
  ],
  qwen: [
    { id: "qwen-plus", name: "Qwen Plus", ownedBy: "aliyun", contextWindow: 131072, supportsVision: false, isDefault: true },
    { id: "qwen-max", name: "Qwen Max", ownedBy: "aliyun", contextWindow: 131072, supportsVision: false },
    { id: "qwen-vl-max", name: "Qwen VL Max (视觉)", ownedBy: "aliyun", contextWindow: 131072, supportsVision: true },
  ],
  glm: [
    { id: "glm-4-plus", name: "GLM-4 Plus", ownedBy: "zhipu", contextWindow: 128000, supportsVision: false, isDefault: true },
    { id: "glm-4v-plus", name: "GLM-4V Plus (视觉)", ownedBy: "zhipu", contextWindow: 128000, supportsVision: true },
  ],
  kimi: [
    { id: "moonshot-v1-8k", name: "Moonshot v1 8K", ownedBy: "moonshot", contextWindow: 8192, supportsVision: false, isDefault: true },
    { id: "moonshot-v1-32k", name: "Moonshot v1 32K", ownedBy: "moonshot", contextWindow: 32768, supportsVision: false },
  ],
  minimax: [
    { id: "MiniMax-Text-01", name: "MiniMax-Text-01", ownedBy: "minimax", contextWindow: 1000000, supportsVision: false, isDefault: true },
  ],
  doubao: [
    { id: "doubao-1-5-pro-32k-250115", name: "Doubao 1.5 Pro 32K", ownedBy: "bytedance", contextWindow: 32768, supportsVision: false, isDefault: true },
    { id: "doubao-1-5-vision-pro-32k-250115", name: "Doubao 1.5 Vision Pro", ownedBy: "bytedance", contextWindow: 32768, supportsVision: true },
  ],
  mistral: [
    { id: "mistral-large-latest", name: "Mistral Large", ownedBy: "mistral", contextWindow: 128000, supportsVision: false, isDefault: true },
    { id: "pixtral-large-latest", name: "Pixtral Large (视觉)", ownedBy: "mistral", contextWindow: 128000, supportsVision: true },
  ],
};

export interface RegulatorDatasheetContext {
  partName: string;
  lcscId: string;
  manufacturer: string;
  footprint: string;
  vinMinV: number;
  vinMaxV: number;
  ioutMaxA: number;
  vrefV: number;
  tempMinC: number;
  tempMaxC: number;
  datasheetUrl?: string;
  pins: Array<{ pinNumber: string; pinName: string; role: string }>;
}

export interface L2CrossModelInput {
  designator: string;
  circuitMaxVinV: number;
  circuitTargetVoutV: number;
  circuitMaxIoutA: number;
  requiredTempMinC?: number;
  requiredTempMaxC?: number;
  fbTopDesignator: string;
  fbBottomDesignator: string;
  fbFootprint?: string;
  /** Old IC pin name/number -> existing schematic net name */
  existingPinNets: Record<string, string>;
  oldChip: RegulatorDatasheetContext;
  candidateChip: RegulatorDatasheetContext;
}

export interface L2LlmRawProposal {
  approved: boolean;
  rejectReason?: string;
  extractedNewVrefV: number;
  /** New IC pinNumber -> target schematic netName */
  newPinNetMap: Record<string, string>;
  ncPinNumbers: string[];
  reasoning: string;
}

export interface L2VerifiedEcoPlan {
  designator: string;
  approved: boolean;
  providerUsed: GlobalModelVendorId | "deterministic-kernel";
  modelUsed: string;
  safetyViolations: string[];
  llmReasoning: string;
  newPinNetMap: Record<string, string>;
  ncPinNumbers: string[];
  dividerSolution?: FeedbackDividerSolution;
  fbTopDesignator: string;
  fbBottomDesignator: string;
}

export function buildL2Prompt(input: L2CrossModelInput): { system: string; user: string } {
  const system = `You are a senior hardware ECO engineer. Given an original power regulator IC, its existing schematic pin-to-net connections, circuit operating specs, and a candidate replacement IC datasheet summary, output ONLY a single JSON object (no markdown fences) with exact keys:
{
  "approved": boolean,
  "rejectReason": string | null,
  "extractedNewVrefV": number,
  "newPinNetMap": { "<newPinNumber>": "<existingNetName>" },
  "ncPinNumbers": ["<pinNumber>"],
  "reasoning": string
}
Rules:
1. Approve ONLY if candidate Vin_max >= 1.2 * circuitMaxVinV, Iout_max >= circuitMaxIoutA, and temperature range meets requirements.
2. Map each functional pin of the candidate IC (VIN/IN, GND/EP, SW/LX/PH, FB/VSENSE, EN, BS/BST/BOOT) to the matching existing net name from existingPinNets. Always map exposed thermal pad EP to the existing GND net when present.
3. Put unused optional pins (such as RT/CLK, COMP, SS) with no matching net in existingPinNets into ncPinNumbers. Never invent net names not present in existingPinNets.`;

  const user = JSON.stringify(input, null, 2);
  return { system, user };
}

export function extractJsonObject(raw: string): L2LlmRawProposal {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`Model response did not contain a valid JSON object: ${trimmed.slice(0, 200)}`);
  }
  const parsed = JSON.parse(candidate.slice(start, end + 1)) as L2LlmRawProposal;
  if (typeof parsed.approved !== "boolean" || typeof parsed.newPinNetMap !== "object") {
    throw new Error(`Model JSON missing required fields (approved, newPinNetMap)`);
  }
  return parsed;
}

export async function invokeVendorJson(params: {
  vendor: GlobalModelVendorId;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  system: string;
  user: string;
  timeoutMs?: number;
}): Promise<{ rawText: string; modelUsed: string }> {
  const cfg = GLOBAL_MODEL_VENDORS[params.vendor];
  const apiKey = params.apiKey ?? process.env[cfg.envApiKey];
  if (!apiKey) {
    throw new Error(`Missing API key for ${cfg.displayName}: set env ${cfg.envApiKey} or pass --api-key`);
  }
  const model = params.model ?? cfg.defaultModel;
  const baseUrl = (params.baseUrl ?? cfg.defaultBaseUrl).replace(/\/$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 60_000);

  try {
    if (cfg.protocol === "anthropic") {
      const resp = await fetch(`${baseUrl}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          temperature: 0,
          system: params.system,
          messages: [{ role: "user", content: params.user }],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`Anthropic HTTP ${resp.status}: ${await resp.text()}`);
      const data = (await resp.json()) as { content?: Array<{ text?: string }> };
      return { rawText: data.content?.[0]?.text ?? "", modelUsed: model };
    }

    if (cfg.protocol === "google-gemini") {
      const resp = await fetch(
        `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: params.system }] },
            contents: [{ role: "user", parts: [{ text: params.user }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json" },
          }),
          signal: controller.signal,
        },
      );
      if (!resp.ok) throw new Error(`Google Gemini HTTP ${resp.status}: ${await resp.text()}`);
      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return {
        rawText: data.candidates?.[0]?.content?.parts?.[0]?.text ?? "",
        modelUsed: model,
      };
    }

    // OpenAI-compatible protocol (OpenAI, DeepSeek, Qwen, GLM, Kimi, MiniMax, Doubao, Mistral)
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0,
        messages: [
          { role: "system", content: params.system },
          { role: "user", content: params.user },
        ],
      }),
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`${cfg.displayName} HTTP ${resp.status}: ${await resp.text()}`);
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return {
      rawText: data.choices?.[0]?.message?.content ?? "",
      modelUsed: model,
    };
  } finally {
    clearTimeout(timer);
  }
}

const ROLE_ALIASES: Record<string, string[]> = {
  VIN: ["VIN", "IN", "VCC", "PVIN", "INPUT"],
  GND: ["GND", "PGND", "AGND", "VSS", "EP"],
  SW: ["SW", "LX", "PH", "OUT", "VSW"],
  FB: ["FB", "VSENSE", "VFB", "ADJ"],
  EN: ["EN", "SHDN", "CE", "ENABLE"],
  BST: ["BST", "BS", "BOOT", "VBST"],
};

function canonicalRole(nameOrRole: string): string {
  const up = nameOrRole.trim().toUpperCase();
  for (const [canon, aliases] of Object.entries(ROLE_ALIASES)) {
    if (aliases.some((a) => up === a)) return canon;
  }
  for (const [canon, aliases] of Object.entries(ROLE_ALIASES)) {
    if (aliases.some((a) => a.length >= 3 && up.includes(a))) return canon;
  }
  return up;
}

/**
 * Deterministic fallback/baseline pin mapper & verifier used both as:
 * 1) Zero-API-key deterministic verification baseline;
 * 2) Ground-truth guardrail validating LLM proposals.
 */
export function buildDeterministicL2Proposal(input: L2CrossModelInput): L2LlmRawProposal {
  const roleToNet = new Map<string, string>();
  for (const oldPin of input.oldChip.pins) {
    const net = input.existingPinNets[oldPin.pinNumber] ?? input.existingPinNets[oldPin.pinName];
    if (net) {
      roleToNet.set(canonicalRole(oldPin.role || oldPin.pinName), net);
    }
  }

  const newPinNetMap: Record<string, string> = {};
  const ncPinNumbers: string[] = [];
  for (const newPin of input.candidateChip.pins) {
    const role = canonicalRole(newPin.role || newPin.pinName);
    const matchedNet = roleToNet.get(role);
    if (matchedNet) {
      newPinNetMap[newPin.pinNumber] = matchedNet;
    } else {
      ncPinNumbers.push(newPin.pinNumber);
    }
  }

  const violations = checkElectricalSafetyMargin({
    circuitMaxVinV: input.circuitMaxVinV,
    circuitMaxIoutA: input.circuitMaxIoutA,
    requiredTempMinC: input.requiredTempMinC,
    requiredTempMaxC: input.requiredTempMaxC,
    candidateVinMaxV: input.candidateChip.vinMaxV,
    candidateIoutMaxA: input.candidateChip.ioutMaxA,
    candidateTempMinC: input.candidateChip.tempMinC,
    candidateTempMaxC: input.candidateChip.tempMaxC,
  });

  return {
    approved: violations.length === 0,
    rejectReason: violations.length > 0 ? violations.join("；") : undefined,
    extractedNewVrefV: input.candidateChip.vrefV,
    newPinNetMap,
    ncPinNumbers,
    reasoning:
      violations.length === 0
        ? `候选芯片 ${input.candidateChip.partName} (${input.candidateChip.lcscId}) 电气与温区裕量全部达标，已完成 ${Object.keys(newPinNetMap).length} 路功能引脚映射与 Vref=${input.candidateChip.vrefV}V 分压重算`
        : `候选芯片触发电气安全越限拦截：${violations.join("；")}`,
  };
}

/**
 * Full Harness Orchestrator: runs selected LLM vendor (or deterministic kernel)
 * and enforces hard deterministic safety margin + Basic Part divider solver.
 */
export async function planL2CrossModelEco(
  input: L2CrossModelInput,
  options: {
    vendor?: GlobalModelVendorId;
    model?: string;
    apiKey?: string;
    baseUrl?: string;
  } = {},
): Promise<L2VerifiedEcoPlan> {
  let rawProposal: L2LlmRawProposal;
  let providerUsed: GlobalModelVendorId | "deterministic-kernel" = "deterministic-kernel";
  let modelUsed = "deterministic-v1";

  if (options.vendor) {
    const { system, user } = buildL2Prompt(input);
    const llmResp = await invokeVendorJson({
      vendor: options.vendor,
      model: options.model,
      apiKey: options.apiKey,
      baseUrl: options.baseUrl,
      system,
      user,
    });
    rawProposal = extractJsonObject(llmResp.rawText);
    providerUsed = options.vendor;
    modelUsed = llmResp.modelUsed;
  } else {
    rawProposal = buildDeterministicL2Proposal(input);
  }

  // HARD DETERMINISTIC GUARDRAIL: always verify electrical safety regardless of LLM opinion
  const safetyViolations = checkElectricalSafetyMargin({
    circuitMaxVinV: input.circuitMaxVinV,
    circuitMaxIoutA: input.circuitMaxIoutA,
    requiredTempMinC: input.requiredTempMinC,
    requiredTempMaxC: input.requiredTempMaxC,
    candidateVinMaxV: input.candidateChip.vinMaxV,
    candidateIoutMaxA: input.candidateChip.ioutMaxA,
    candidateTempMinC: input.candidateChip.tempMinC,
    candidateTempMaxC: input.candidateChip.tempMaxC,
  });

  // Also ensure every mapped net actually exists in existingPinNets (anti-hallucination gate)
  const validNets = new Set(Object.values(input.existingPinNets));
  const sanitizedPinNetMap: Record<string, string> = {};
  for (const [pinNum, netName] of Object.entries(rawProposal.newPinNetMap)) {
    if (validNets.has(netName)) {
      sanitizedPinNetMap[pinNum] = netName;
    } else {
      safetyViolations.push(`模型映射了不存在的网络名: pin ${pinNum} -> ${netName}`);
    }
  }

  // Deterministically backfill EP / GND pins if the LLM omitted them while a GND net exists
  const gndNet = [...validNets].find((n) => /^(GND|PGND|AGND|DGND|VSS)$/i.test(n));
  const ncPinSet = new Set(rawProposal.ncPinNumbers ?? []);
  if (gndNet) {
    for (const cPin of input.candidateChip.pins) {
      if (canonicalRole(cPin.role || cPin.pinName) === "GND" && !sanitizedPinNetMap[cPin.pinNumber]) {
        sanitizedPinNetMap[cPin.pinNumber] = gndNet;
        ncPinSet.delete(cPin.pinNumber);
      }
    }
  }

  const approved = rawProposal.approved && safetyViolations.length === 0;
  let dividerSolution: FeedbackDividerSolution | undefined;

  if (approved) {
    // Always compute exact resistor pair deterministically from verified JLC Basic Parts
    const vref =
      rawProposal.extractedNewVrefV > 0 && Math.abs(rawProposal.extractedNewVrefV - input.candidateChip.vrefV) < 0.05
        ? input.candidateChip.vrefV
        : input.candidateChip.vrefV;
    dividerSolution = solveBasicPartFeedbackDivider({
      targetVoutV: input.circuitTargetVoutV,
      vrefV: vref,
      footprint: input.fbFootprint ?? "0603",
      maxErrorPct: 1.0,
    });
  }

  return {
    designator: input.designator,
    approved,
    providerUsed,
    modelUsed,
    safetyViolations: [
      ...safetyViolations,
      ...(!rawProposal.approved && rawProposal.rejectReason && safetyViolations.length === 0
        ? [rawProposal.rejectReason]
        : []),
    ],
    llmReasoning: rawProposal.reasoning,
    newPinNetMap: sanitizedPinNetMap,
    ncPinNumbers: [...ncPinSet],
    dividerSolution,
    fbTopDesignator: input.fbTopDesignator,
    fbBottomDesignator: input.fbBottomDesignator,
  };
}
