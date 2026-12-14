import { parseTempRangeC } from "./spec-parser.js";
import type { GlobalModelVendorId, ReasoningEffortLevel, RegulatorDatasheetContext } from "./llm-harness.js";
import {
  invokeVendorTurn,
  type UnifiedChatMessage,
  type UnifiedImageAttachment,
} from "./llm-tool-adapter.js";

/**
 * Known regulator family feedback reference voltages (Vref) verified against official datasheets.
 */
export const KNOWN_REGULATOR_VREF_TABLE: ReadonlyArray<{ prefix: string; vrefV: number }> = [
  { prefix: "TPS54331", vrefV: 0.8 },
  { prefix: "TPS54332", vrefV: 0.8 },
  { prefix: "TPS54340", vrefV: 0.8 },
  { prefix: "TPS54302", vrefV: 0.596 },
  { prefix: "TPS54202", vrefV: 0.596 },
  { prefix: "TPS5430", vrefV: 1.221 },
  { prefix: "TPS5450", vrefV: 1.221 },
  { prefix: "SY8113", vrefV: 0.6 },
  { prefix: "SY8120", vrefV: 0.6 },
  { prefix: "SY8205", vrefV: 0.6 },
  { prefix: "SY8303", vrefV: 0.6 },
  { prefix: "SCT2430", vrefV: 0.8 },
  { prefix: "SCT2432", vrefV: 0.8 },
  { prefix: "SCT2450", vrefV: 0.8 },
  { prefix: "SCT2420", vrefV: 0.8 },
  { prefix: "MP1584", vrefV: 0.8 },
  { prefix: "MP2315", vrefV: 0.8 },
  { prefix: "MP2359", vrefV: 0.81 },
  { prefix: "JW5026", vrefV: 0.6 },
  { prefix: "XL1509", vrefV: 1.23 },
  { prefix: "LM2596", vrefV: 1.23 },
];

export function inferPinRole(pinName: string): string {
  const clean = pinName.trim().toUpperCase().replace(/\s+/g, "");
  if (!clean) return "UNKNOWN";
  if (/^(VIN\d*|IN\d*|PVIN\d*|AVIN|VCC\d*|VDD|VBAT|VSUP)$/.test(clean)) return "VIN";
  if (/^(GND\d*|PGND\d*|AGND\d*|DGND|VSS|EP|EPAD|PAD|THERMAL|GND\(EP\))$/.test(clean) || clean.includes("PGND") || clean.includes("AGND") || clean.startsWith("EP")) {
    return "GND";
  }
  if (/^(SW\d*|LX\d*|PH\d*|VSW|PHASE)$/.test(clean)) return "SW";
  if (/^(FB|VSENSE|VFB|ADJ|SENSE)$/.test(clean) || clean.includes("VSENSE") || clean === "FEEDBACK") return "FB";
  if (/^(EN|SHDN|CE|ENABLE|ON\/OFF)$/.test(clean) || clean.startsWith("EN")) return "EN";
  if (/^(BST|BS|BOOT|VBST|CB|CBST)$/.test(clean) || clean.includes("BOOT")) return "BST";
  if (/^(COMP|VC)$/.test(clean)) return "COMP";
  if (/^(SS|TRK|SS\/TR|TRK\/SS)$/.test(clean)) return "SS";
  if (/^(RT|CLK|RT\/CLK|FREQ|FSW)$/.test(clean) || clean.includes("RT/CLK")) return "RT";
  if (/^(NC|N\/C)$/.test(clean)) return "NC";
  if (/^(PG|PGOOD|PWRGD)$/.test(clean)) return "PG";
  return clean;
}

export function parseVoltageRangeAttr(raw?: string): { minV?: number; maxV?: number } {
  if (!raw) return {};
  const values: number[] = [];
  for (const m of raw.matchAll(/(\d+(?:\.\d+)?)\s*(mV|V)\b/gi)) {
    const num = Number(m[1]);
    if (!Number.isFinite(num)) continue;
    values.push(m[2].toLowerCase() === "mv" ? num * 0.001 : num);
  }
  if (values.length === 0) return {};
  if (values.length === 1) return { minV: values[0], maxV: values[0] };
  return { minV: Math.min(...values), maxV: Math.max(...values) };
}

export function parseCurrentAttrA(raw?: string): number | undefined {
  if (!raw) return undefined;
  const values: number[] = [];
  for (const m of raw.matchAll(/(\d+(?:\.\d+)?)\s*(mA|A)\b/gi)) {
    const num = Number(m[1]);
    if (!Number.isFinite(num)) continue;
    values.push(m[2].toLowerCase() === "ma" ? num * 0.001 : num);
  }
  return values.length > 0 ? Math.max(...values) : undefined;
}

export function inferVrefFromJlcAttributes(
  partName: string,
  otherProperty?: Record<string, unknown>,
): { vrefV: number; source: "known-family" | "jlc-output-min" | "default-fallback" } {
  const mpn = String(otherProperty?.["Manufacturer Part"] ?? partName ?? "")
    .trim()
    .toUpperCase();
  for (const row of KNOWN_REGULATOR_VREF_TABLE) {
    if (mpn.includes(row.prefix)) {
      return { vrefV: row.vrefV, source: "known-family" };
    }
  }

  const outV = parseVoltageRangeAttr(
    otherProperty?.["Output Voltage"] !== undefined
      ? String(otherProperty["Output Voltage"])
      : undefined,
  );
  if (outV.minV !== undefined && outV.minV >= 0.4 && outV.minV <= 1.5) {
    return {
      vrefV: Math.round(outV.minV * 10000) / 10000,
      source: "jlc-output-min",
    };
  }

  return { vrefV: 0.8, source: "default-fallback" };
}

export function buildRegulatorContextFromJlcDevice(raw: {
  lcscId: string;
  name: string;
  footprint?: string;
  otherProperty?: Record<string, unknown>;
  symbolPins: Array<{ pinNumber: string; pinName: string }>;
}): RegulatorDatasheetContext & { vrefSource: "known-family" | "jlc-output-min" | "default-fallback" } {
  const props = raw.otherProperty ?? {};
  const partName = String(props["Manufacturer Part"] || raw.name || raw.lcscId).trim();
  const lcscId = String(props["Supplier Part"] || raw.lcscId).trim().toUpperCase();
  const manufacturer = String(props["Manufacturer"] || "LCSC").trim();
  const footprint = String(
    raw.footprint || props["Supplier Footprint"] || props["Package"] || "UNKNOWN",
  ).trim();

  const vinParsed = parseVoltageRangeAttr(
    props["Voltage - Supply"] !== undefined
      ? String(props["Voltage - Supply"])
      : props["Voltage - Input"] !== undefined
        ? String(props["Voltage - Input"])
        : props["LCSC Part Name"] !== undefined
          ? String(props["LCSC Part Name"])
          : undefined,
  );
  const ioutMaxA =
    parseCurrentAttrA(
      props["Output Current"] !== undefined
        ? String(props["Output Current"])
        : props["Current - Output"] !== undefined
          ? String(props["Current - Output"])
          : props["LCSC Part Name"] !== undefined
            ? String(props["LCSC Part Name"])
            : undefined,
    ) ?? 2.0;

  const tempParsed = parseTempRangeC(
    props["Operating Temperature"] !== undefined
      ? String(props["Operating Temperature"])
      : undefined,
  );

  const vrefInfo = inferVrefFromJlcAttributes(partName, props);

  const pins = raw.symbolPins.map((p) => {
    const pNum = String(p.pinNumber).trim();
    const pName = String(p.pinName || pNum).trim();
    return {
      pinNumber: pNum,
      pinName: pName,
      role: inferPinRole(pName),
    };
  });

  return {
    partName,
    lcscId,
    manufacturer,
    footprint,
    vinMinV: vinParsed.minV ?? 4.5,
    vinMaxV: vinParsed.maxV ?? 18,
    ioutMaxA,
    vrefV: vrefInfo.vrefV,
    tempMinC: tempParsed.min ?? -40,
    tempMaxC: tempParsed.max ?? 85,
    datasheetUrl:
      typeof props["Datasheet"] === "string" ? props["Datasheet"] : undefined,
    pins,
    vrefSource: vrefInfo.source,
  };
}

function deterministicParseDatasheetText(
  text: string,
): Partial<RegulatorDatasheetContext> {
  const out: Partial<RegulatorDatasheetContext> = {};

  const vrefMv = text.match(/(?:vref|feedback\s*(?:reference|voltage)|基准电压)[^0-9]{0,20}(\d{3,4})\s*mV/i);
  const vrefV = text.match(/(?:vref|feedback\s*(?:reference|voltage)|基准电压)[^0-9]{0,20}(0\.\d{1,3}|1\.\d{1,3})\s*V/i);
  if (vrefMv) {
    out.vrefV = Number(vrefMv[1]) * 0.001;
  } else if (vrefV) {
    out.vrefV = Number(vrefV[1]);
  }

  const vinRange = text.match(/(\d+(?:\.\d+)?)\s*V?\s*(?:to|~|–|-)\s*(\d+(?:\.\d+)?)\s*V\s*(?:input|vin|supply)?/i);
  if (vinRange) {
    const a = Number(vinRange[1]);
    const b = Number(vinRange[2]);
    if (b >= a && b <= 100) {
      out.vinMinV = a;
      out.vinMaxV = b;
    }
  }

  const ioutM = text.match(/(\d+(?:\.\d+)?)\s*A\s*(?:continuous|output|输出)?/i);
  if (ioutM) {
    out.ioutMaxA = Number(ioutM[1]);
  }

  const tempRange = parseTempRangeC(text);
  if (tempRange.min !== undefined) out.tempMinC = tempRange.min;
  if (tempRange.max !== undefined) out.tempMaxC = tempRange.max;

  const lcscM = text.match(/\b(C\d{4,10})\b/i);
  if (lcscM) out.lcscId = lcscM[1].toUpperCase();

  return out;
}

function parseJsonStrict(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`Datasheet extractor response did not contain JSON: ${trimmed.slice(0, 200)}`);
  }
  return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

/**
 * Extract or enrich a RegulatorDatasheetContext from a Datasheet screenshot and/or
 * text excerpt via multimodal LLM (e.g. DeepSeek-V4.1-Flash) or deterministic parser.
 * Preserves authoritative LIB_Symbol.getGeometry pin numbers when baseContext is supplied.
 */
export async function extractRegulatorContextFromDatasheet(params: {
  vendor?: GlobalModelVendorId;
  model?: string;
  apiKey?: string;
  baseUrl?: string;
  effort?: ReasoningEffortLevel;
  datasheetText?: string;
  datasheetImage?: UnifiedImageAttachment;
  baseContext?: RegulatorDatasheetContext;
  turnInvoker?: typeof invokeVendorTurn;
}): Promise<{
  context: RegulatorDatasheetContext;
  modelUsed: string;
  extractedFields: string[];
  reasoningText?: string;
}> {
  const base: RegulatorDatasheetContext = params.baseContext ?? {
    partName: "UNKNOWN",
    lcscId: "C0000",
    manufacturer: "Unknown",
    footprint: "UNKNOWN",
    vinMinV: 4.5,
    vinMaxV: 18,
    ioutMaxA: 2.0,
    vrefV: 0.8,
    tempMinC: -40,
    tempMaxC: 85,
    pins: [],
  };

  if (!params.vendor || (!params.datasheetText?.trim() && !params.datasheetImage)) {
    const parsed = params.datasheetText ? deterministicParseDatasheetText(params.datasheetText) : {};
    const merged: RegulatorDatasheetContext = {
      ...base,
      ...parsed,
      pins: base.pins,
    };
    return {
      context: merged,
      modelUsed: "deterministic-datasheet-parser-v1",
      extractedFields: Object.keys(parsed),
    };
  }

  const invoker = params.turnInvoker ?? invokeVendorTurn;
  const systemPrompt = [
    `You are a senior hardware reliability engineer extracting exact electrical parameters from a Buck/LDO regulator datasheet (image and/or text).`,
    `Output ONLY a single valid JSON object (no markdown fences) with keys:`,
    `{"partName":string,"lcscId":string|null,"manufacturer":string|null,"footprint":string|null,"vinMinV":number|null,"vinMaxV":number|null,"ioutMaxA":number|null,"vrefV":number|null,"tempMinC":number|null,"tempMaxC":number|null,"pins":[{"pinNumber":string,"pinName":string,"role":string}]}`,
    `Pin roles should be canonical when applicable: VIN, GND, SW, FB, EN, BST, COMP, SS, RT, NC. Never guess a parameter if unreadable — set null.`,
  ].join("\n");

  const userLines = [
    base.partName !== "UNKNOWN"
      ? `Baseline JLCEDA Device Context:\n${JSON.stringify({
          partName: base.partName,
          lcscId: base.lcscId,
          footprint: base.footprint,
          vinMinV: base.vinMinV,
          vinMaxV: base.vinMaxV,
          ioutMaxA: base.ioutMaxA,
          vrefV: base.vrefV,
          tempMinC: base.tempMinC,
          tempMaxC: base.tempMaxC,
          symbolPins: base.pins,
        })}`
      : "",
    params.datasheetText?.trim() ? `Datasheet Text Excerpt:\n${params.datasheetText.trim()}` : "",
    params.datasheetImage
      ? `Extract Vref, Vin range, Iout max, TJ temperature range, and pin table from the attached datasheet image.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages: UnifiedChatMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: userLines,
      ...(params.datasheetImage ? { images: [params.datasheetImage] } : {}),
    },
  ];

  const resp = await invoker({
    vendor: params.vendor,
    model: params.model,
    apiKey: params.apiKey,
    baseUrl: params.baseUrl,
    effort: params.effort ?? "low",
    messages,
    temperature: 0,
    maxTokens: 2048,
  });

  const parsed = parseJsonStrict(resp.assistantText);
  const extractedFields: string[] = [];

  const pickNum = (key: keyof RegulatorDatasheetContext, current: number): number => {
    const val = parsed[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      extractedFields.push(String(key));
      return val;
    }
    return current;
  };
  const pickStr = (key: keyof RegulatorDatasheetContext, current: string): string => {
    const val = parsed[key];
    if (typeof val === "string" && val.trim().length > 0 && current === "UNKNOWN") {
      extractedFields.push(String(key));
      return val.trim();
    }
    return current;
  };

  let pins = base.pins;
  if (Array.isArray(parsed.pins) && parsed.pins.length > 0) {
    const llmPins = (parsed.pins as Array<Record<string, unknown>>).map((p) => ({
      pinNumber: String(p.pinNumber ?? "").trim(),
      pinName: String(p.pinName ?? "").trim(),
      role: inferPinRole(String(p.role || p.pinName || "")),
    }));
    if (base.pins.length === 0) {
      pins = llmPins.filter((p) => p.pinNumber.length > 0);
      extractedFields.push("pins");
    } else {
      // Preserve authoritative LIB_Symbol.getGeometry pin numbers and names; enrich role if needed
      const byNum = new Map(llmPins.map((p) => [p.pinNumber, p]));
      pins = base.pins.map((bp) => {
        const lp = byNum.get(bp.pinNumber);
        const role =
          bp.role && bp.role !== bp.pinName.toUpperCase()
            ? bp.role
            : lp?.role || inferPinRole(bp.pinName);
        return { ...bp, role };
      });
    }
  }

  const context: RegulatorDatasheetContext = {
    partName: pickStr("partName", base.partName),
    lcscId: pickStr("lcscId", base.lcscId),
    manufacturer: pickStr("manufacturer", base.manufacturer),
    footprint: pickStr("footprint", base.footprint),
    vinMinV: pickNum("vinMinV", base.vinMinV),
    vinMaxV: pickNum("vinMaxV", base.vinMaxV),
    ioutMaxA: pickNum("ioutMaxA", base.ioutMaxA),
    vrefV: pickNum("vrefV", base.vrefV),
    tempMinC: pickNum("tempMinC", base.tempMinC),
    tempMaxC: pickNum("tempMaxC", base.tempMaxC),
    datasheetUrl: base.datasheetUrl,
    pins,
  };

  return {
    context,
    modelUsed: resp.modelUsed,
    extractedFields,
    reasoningText: resp.reasoningText,
  };
}
