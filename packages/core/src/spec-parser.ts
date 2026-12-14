import type { ElectricalSpecs, JlcPartClass, PassiveSpec } from "./types.js";

const OHM_UNITS: Record<string, number> = {
  m: 1e-3,
  "": 1,
  r: 1,
  k: 1e3,
  m_upper: 1e6,
  g: 1e9,
};

const FARAD_UNITS: Record<string, number> = {
  p: 1e-12,
  n: 1e-9,
  u: 1e-6,
  "µ": 1e-6,
  "μ": 1e-6,
  m: 1e-3,
};

export function normalizePartClass(raw?: string | number | boolean): JlcPartClass {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "basic part" || s === "basic" || s === "standard" || s.includes("基础库")) {
    return "Basic Part";
  }
  if (s === "extended part" || s === "extended" || s === "extend" || s.includes("扩展库")) {
    return "Extended Part";
  }
  return "Unknown";
}

export function normalizeFootprintCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toUpperCase();
  const smdMatch = s.match(/(?:^|[^0-9])(0201|0402|0603|0805|1206|1210|2512)(?:[^0-9]|$)/);
  if (smdMatch) return smdMatch[1];
  return s;
}

export function parseResistanceOhm(text?: string): number | undefined {
  if (!text) return undefined;
  const s = text.trim();
  // Match forms like 10kΩ, 4.7k, 220Ω, 0Ω, 1MΩ, 2R2, 100R
  const rNotation = s.match(/^(\d+)[Rr](\d+)$/);
  if (rNotation) {
    return Number(`${rNotation[1]}.${rNotation[2]}`);
  }
  const m = s.match(/^(\d+(?:\.\d+)?)\s*([kKmMgGrR]?)\s*(?:Ω|ohm|OHM|R)?$/);
  if (!m) return undefined;
  const num = Number(m[1]);
  const unit = m[2];
  if (unit === "M") return num * OHM_UNITS.m_upper;
  if (unit === "m") return num * OHM_UNITS.m;
  const scale = OHM_UNITS[unit.toLowerCase()];
  if (scale === undefined) return undefined;
  return Math.round(num * scale * 1e6) / 1e6;
}

export function parseCapacitanceFarad(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.trim().match(/^(\d+(?:\.\d+)?)\s*([pnuµμm])\s*[Ff]$/);
  if (!m) return undefined;
  const scale = FARAD_UNITS[m[2]];
  if (!scale) return undefined;
  return Number((Number(m[1]) * scale).toExponential(6));
}

export function parseVoltageV(text?: string): number | undefined {
  if (!text) return undefined;
  // Take highest voltage if range like "4.5V~30V"
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*[Vv]/g)].map((m) => Number(m[1]));
  if (matches.length === 0) return undefined;
  return Math.max(...matches);
}

export function parseVoltageRangeV(text?: string): { min?: number; max?: number } {
  if (!text) return {};
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*[Vv]/g)].map((m) => Number(m[1]));
  if (matches.length === 0) return {};
  if (matches.length === 1) return { max: matches[0] };
  return { min: Math.min(...matches), max: Math.max(...matches) };
}

export function parseCurrentA(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.match(/(\d+(?:\.\d+)?)\s*(mA|A)\b/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  return m[2].toLowerCase() === "ma" ? val / 1000 : val;
}

export function parseTempRangeC(text?: string): { min?: number; max?: number } {
  if (!text) return {};
  const m = text.match(/(-?\d+)\s*℃?\s*[~～-]\s*\+?(-?\d+)\s*℃?/);
  if (!m) return {};
  return { min: Number(m[1]), max: Number(m[2]) };
}

export function parseTolerancePct(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.match(/±?\s*(\d+(?:\.\d+)?)\s*%/);
  return m ? Number(m[1]) : undefined;
}

export function parsePowerW(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.match(/(\d+(?:\.\d+)?)\s*(mW|W)\b/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  return m[2].toLowerCase() === "mw" ? val / 1000 : val;
}

export function parsePassiveSpec(
  designator: string,
  props: Record<string, string | number | boolean | undefined>,
): PassiveSpec | undefined {
  const valRaw = String(props["Value"] ?? props["Capacitance"] ?? props["Resistance"] ?? "").trim();
  const typeRaw = String(props["Type"] ?? props["LCSC Part Name"] ?? props["Description"] ?? "");
  const isRes = designator.toUpperCase().startsWith("R") || typeRaw.includes("电阻");
  const isCap = designator.toUpperCase().startsWith("C") || typeRaw.includes("电容");

  if (isRes) {
    const ohms = parseResistanceOhm(valRaw);
    if (ohms !== undefined) {
      return {
        kind: "resistor",
        valueBase: ohms,
        displayValue: valRaw,
        tolerancePct: parseTolerancePct(String(props["Tolerance"] ?? "")),
        voltageRatingV: parseVoltageV(String(props["Voltage-Supply(Max)"] ?? props["Voltage Rated"] ?? "")),
        powerRatingW: parsePowerW(String(props["Power(Watts)"] ?? "")),
      };
    }
  }
  if (isCap) {
    const farads = parseCapacitanceFarad(valRaw);
    if (farads !== undefined) {
      return {
        kind: "capacitor",
        valueBase: farads,
        displayValue: valRaw,
        tolerancePct: parseTolerancePct(String(props["Tolerance"] ?? "")),
        voltageRatingV: parseVoltageV(
          String(props["Voltage Rated"] ?? props["Voltage-Supply(Max)"] ?? props["Description"] ?? ""),
        ),
      };
    }
  }
  return undefined;
}

export function parseElectricalSpecs(
  props: Record<string, string | number | boolean | undefined>,
): ElectricalSpecs {
  const vinRange = parseVoltageRangeV(String(props["Voltage - Supply"] ?? props["Voltage-Supply(Max)"] ?? ""));
  const vout = parseVoltageV(String(props["Output Voltage"] ?? ""));
  const iout = parseCurrentA(String(props["Output Current"] ?? ""));
  const dropout = parseVoltageV(String(props["Voltage Dropout"] ?? ""));
  const voltageRating = parseVoltageV(String(props["Voltage Rated"] ?? props["Voltage-Supply(Max)"] ?? props["Description"] ?? ""));
  let tempRange = parseTempRangeC(String(props["Operating Temperature"] ?? ""));
  if (tempRange.max === undefined) {
    const desc = String(props["Description"] ?? props["Temperature Coefficient"] ?? "");
    if (/\b(X7R|C0G|NP0)\b/i.test(desc)) tempRange = { min: -55, max: 125 };
    else if (/\bX5R\b/i.test(desc)) tempRange = { min: -55, max: 85 };
    else if (/\bX6S\b/i.test(desc)) tempRange = { min: -55, max: 105 };
  }

  return {
    vinMinV: vinRange.min,
    vinMaxV: vinRange.max,
    voutV: vout,
    ioutMaxA: iout,
    dropoutV: dropout,
    voltageRatingV: voltageRating,
    tempMinC: tempRange.min,
    tempMaxC: tempRange.max,
  };
}

export function detectDiscontinued(
  props: Record<string, string | number | boolean | undefined>,
  description?: string,
): boolean {
  const joined = [
    props["LCSC Part Name"],
    props["Description"],
    props["Manufacturer Part"],
    description,
  ]
    .filter(Boolean)
    .join(" ");
  return /停产|EOL|Obsolete|NRND|已下架/i.test(joined);
}
