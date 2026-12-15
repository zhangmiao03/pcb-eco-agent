import { normalizeFootprintCode, parseCapacitanceFarad, parseResistanceOhm } from "./spec-parser.js";
import type { PassiveSpec } from "./types.js";

export interface BasicCatalogEntry {
  lcscId: string;
  name: string;
  kind:
    | "resistor"
    | "capacitor"
    | "led"
    | "ldo"
    | "mosfet"
    | "diode"
    | "transistor"
    | "inductor"
    | "interface";
  footprint: string;
  displayValue: string;
  valueBase?: number;
  voltageRatingV?: number;
  tempMinC?: number;
  tempMaxC?: number;
  manufacturer: string;
}

/**
 * Verified JLC Basic Part catalog entries directly harvested from LCEDA-Pro v4.1.128
 * via LIB_Device.getByLcscIds(). Serves as deterministic Tier-1/offline matching index.
 */
export const VERIFIED_BASIC_CATALOG: BasicCatalogEntry[] = [
  // 0603 Resistors (UNI-ROYAL Basic Parts)
  { lcscId: "C21189", name: "0603WAF0000T5E", kind: "resistor", footprint: "0603", displayValue: "0Ω", valueBase: 0, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22859", name: "0603WAF100JT5E", kind: "resistor", footprint: "0603", displayValue: "10Ω", valueBase: 10, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23140", name: "0603WAF330JT5E", kind: "resistor", footprint: "0603", displayValue: "33Ω", valueBase: 33, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23182", name: "0603WAF470JT5E", kind: "resistor", footprint: "0603", displayValue: "47Ω", valueBase: 47, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22775", name: "0603WAF1000T5E", kind: "resistor", footprint: "0603", displayValue: "100Ω", valueBase: 100, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22808", name: "0603WAF1500T5E", kind: "resistor", footprint: "0603", displayValue: "150Ω", valueBase: 150, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22962", name: "0603WAF2200T5E", kind: "resistor", footprint: "0603", displayValue: "220Ω", valueBase: 220, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C21190", name: "0603WAF1001T5E", kind: "resistor", footprint: "0603", displayValue: "1kΩ", valueBase: 1_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22843", name: "0603WAF1501T5E", kind: "resistor", footprint: "0603", displayValue: "1.5kΩ", valueBase: 1_500, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22975", name: "0603WAF2001T5E", kind: "resistor", footprint: "0603", displayValue: "2kΩ", valueBase: 2_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22978", name: "0603WAF3301T5E", kind: "resistor", footprint: "0603", displayValue: "3.3kΩ", valueBase: 3_300, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23162", name: "0603WAF4701T5E", kind: "resistor", footprint: "0603", displayValue: "4.7kΩ", valueBase: 4_700, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23186", name: "0603WAF5101T5E", kind: "resistor", footprint: "0603", displayValue: "5.1kΩ", valueBase: 5_100, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23212", name: "0603WAF6801T5E", kind: "resistor", footprint: "0603", displayValue: "6.8kΩ", valueBase: 6_800, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23234", name: "0603WAF7501T5E", kind: "resistor", footprint: "0603", displayValue: "7.5kΩ", valueBase: 7_500, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25804", name: "0603WAF1002T5E", kind: "resistor", footprint: "0603", displayValue: "10kΩ", valueBase: 10_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22790", name: "0603WAF1202T5E", kind: "resistor", footprint: "0603", displayValue: "12kΩ", valueBase: 12_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22809", name: "0603WAF1502T5E", kind: "resistor", footprint: "0603", displayValue: "15kΩ", valueBase: 15_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C4184", name: "0603WAF2002T5E", kind: "resistor", footprint: "0603", displayValue: "20kΩ", valueBase: 20_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C31850", name: "0603WAF2202T5E", kind: "resistor", footprint: "0603", displayValue: "22kΩ", valueBase: 22_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22984", name: "0603WAF3002T5E", kind: "resistor", footprint: "0603", displayValue: "30kΩ", valueBase: 30_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C4216", name: "0603WAF3302T5E", kind: "resistor", footprint: "0603", displayValue: "33kΩ", valueBase: 33_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23153", name: "0603WAF3902T5E", kind: "resistor", footprint: "0603", displayValue: "39kΩ", valueBase: 39_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25819", name: "0603WAF4702T5E", kind: "resistor", footprint: "0603", displayValue: "47kΩ", valueBase: 47_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C23184", name: "0603WAF4992T5E", kind: "resistor", footprint: "0603", displayValue: "49.9kΩ", valueBase: 49_900, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25803", name: "0603WAF1003T5E", kind: "resistor", footprint: "0603", displayValue: "100kΩ", valueBase: 100_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22807", name: "0603WAF1503T5E", kind: "resistor", footprint: "0603", displayValue: "150kΩ", valueBase: 150_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22961", name: "0603WAF2203T5E", kind: "resistor", footprint: "0603", displayValue: "220kΩ", valueBase: 220_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C22935", name: "0603WAF1004T5E", kind: "resistor", footprint: "0603", displayValue: "1MΩ", valueBase: 1_000_000, voltageRatingV: 75, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },

  // 0402 Resistors (UNI-ROYAL Basic Parts)
  { lcscId: "C11702", name: "0402WGF1001TCE", kind: "resistor", footprint: "0402", displayValue: "1kΩ", valueBase: 1_000, voltageRatingV: 50, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25879", name: "0402WGF2201TCE", kind: "resistor", footprint: "0402", displayValue: "2.2kΩ", valueBase: 2_200, voltageRatingV: 50, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25890", name: "0402WGF3301TCE", kind: "resistor", footprint: "0402", displayValue: "3.3kΩ", valueBase: 3_300, voltageRatingV: 50, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25905", name: "0402WGF5101TCE", kind: "resistor", footprint: "0402", displayValue: "5.1kΩ", valueBase: 5_100, voltageRatingV: 50, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25744", name: "0402WGF1002TCE", kind: "resistor", footprint: "0402", displayValue: "10kΩ", valueBase: 10_000, voltageRatingV: 50, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C25794", name: "0402WGF5102TCE", kind: "resistor", footprint: "0402", displayValue: "51kΩ", valueBase: 51_000, voltageRatingV: 50, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },

  // 0805 Resistors (UNI-ROYAL Basic Parts harvested from LCEDA-Pro v4.1.128)
  { lcscId: "C17415", name: "0805W8F100JT5E", kind: "resistor", footprint: "0805", displayValue: "10Ω", valueBase: 10, voltageRatingV: 150, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C17710", name: "0805W8F4700T5E", kind: "resistor", footprint: "0805", displayValue: "470Ω", valueBase: 470, voltageRatingV: 150, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C17513", name: "0805W8F1001T5E", kind: "resistor", footprint: "0805", displayValue: "1kΩ", valueBase: 1_000, voltageRatingV: 150, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C17673", name: "0805W8F4701T5E", kind: "resistor", footprint: "0805", displayValue: "4.7kΩ", valueBase: 4_700, voltageRatingV: 150, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C17414", name: "0805W8F1002T5E_C17414", kind: "resistor", footprint: "0805", displayValue: "10kΩ", valueBase: 10_000, voltageRatingV: 150, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },
  { lcscId: "C17514", name: "0805W8F1004T5E", kind: "resistor", footprint: "0805", displayValue: "1MΩ", valueBase: 1_000_000, voltageRatingV: 150, tempMinC: -55, tempMaxC: 155, manufacturer: "UNI-ROYAL(厚声)" },

  // Capacitors (YAGEO / Samsung Basic Parts)
  { lcscId: "C1525", name: "CL05B104KO5NNNC", kind: "capacitor", footprint: "0402", displayValue: "100nF", valueBase: 1e-7, voltageRatingV: 16, tempMinC: -55, tempMaxC: 125, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C307331", name: "CL05B104KB5NNNC", kind: "capacitor", footprint: "0402", displayValue: "100nF", valueBase: 1e-7, voltageRatingV: 50, tempMinC: -55, tempMaxC: 125, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C14663", name: "CC0603KRX7R9BB104", kind: "capacitor", footprint: "0603", displayValue: "100nF", valueBase: 1e-7, voltageRatingV: 50, tempMinC: -55, tempMaxC: 125, manufacturer: "YAGEO(国巨)" },
  { lcscId: "C49678", name: "CC0805KRX7R9BB104", kind: "capacitor", footprint: "0805", displayValue: "100nF", valueBase: 1e-7, voltageRatingV: 50, tempMinC: -55, tempMaxC: 125, manufacturer: "YAGEO(国巨)" },
  { lcscId: "C15849", name: "CL10A105KB8NNNC", kind: "capacitor", footprint: "0603", displayValue: "1uF", valueBase: 1e-6, voltageRatingV: 50, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C28323", name: "CL21B105KBFNNNE", kind: "capacitor", footprint: "0805", displayValue: "1uF", valueBase: 1e-6, voltageRatingV: 50, tempMinC: -55, tempMaxC: 125, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C19702", name: "CL10A106KP8NNNC", kind: "capacitor", footprint: "0603", displayValue: "10uF", valueBase: 1e-5, voltageRatingV: 10, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C96446", name: "CL10A106MA8NRNC", kind: "capacitor", footprint: "0603", displayValue: "10uF", valueBase: 1e-5, voltageRatingV: 25, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C15850", name: "CL21A106KAYNNNE_C15850", kind: "capacitor", footprint: "0805", displayValue: "10uF", valueBase: 1e-5, voltageRatingV: 25, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C440198", name: "CL21A106KBYQNNE", kind: "capacitor", footprint: "0805", displayValue: "10uF", valueBase: 1e-5, voltageRatingV: 50, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C45783", name: "CL21A226MAQNNNE", kind: "capacitor", footprint: "0805", displayValue: "22uF", valueBase: 2.2e-5, voltageRatingV: 25, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },
  { lcscId: "C12891", name: "CL31A226KAHNNNE", kind: "capacitor", footprint: "1206", displayValue: "22uF", valueBase: 2.2e-5, voltageRatingV: 25, tempMinC: -55, tempMaxC: 85, manufacturer: "SAMSUNG(三星)" },

  // LEDs, LDOs & Discrete Semiconductors (Basic Parts harvested from LCEDA-Pro v4.1.128)
  { lcscId: "C2286", name: "KT-0603R", kind: "led", footprint: "0603", displayValue: "RED", manufacturer: "KENTO(肯特)" },
  { lcscId: "C2290", name: "KT-0603W", kind: "led", footprint: "0603", displayValue: "WHITE", manufacturer: "KENTO(肯特)" },
  { lcscId: "C2297", name: "KT-0805G", kind: "led", footprint: "0805", displayValue: "GREEN", manufacturer: "KENTO(肯特)" },
  { lcscId: "C6186", name: "AMS1117-3.3_C6186", kind: "ldo", footprint: "SOT-223", displayValue: "3.3V 1A", voltageRatingV: 15, tempMinC: -40, tempMaxC: 125, manufacturer: "Advanced Monolithic Systems" },
  { lcscId: "C20917", name: "AO3400A_C20917", kind: "mosfet", footprint: "SOT-23", displayValue: "N-CH 30V 5.7A", voltageRatingV: 30, tempMinC: -55, tempMaxC: 150, manufacturer: "AOS" },
  { lcscId: "C8545", name: "2N7002_C8545", kind: "mosfet", footprint: "SOT-23", displayValue: "N-CH 60V 115mA", voltageRatingV: 60, tempMinC: -55, tempMaxC: 150, manufacturer: "CJ(江苏长电/长晶)" },
  { lcscId: "C22452", name: "SS54_C22452", kind: "diode", footprint: "SMA", displayValue: "40V 5A Schottky", voltageRatingV: 40, tempMinC: -55, tempMaxC: 150, manufacturer: "MDD(辰达半导体)" },
  { lcscId: "C81598", name: "1N4148W_C81598", kind: "diode", footprint: "SOD-123", displayValue: "75V 150mA", voltageRatingV: 75, tempMinC: -55, tempMaxC: 150, manufacturer: "ST(先科)" },
  { lcscId: "C20526", name: "MMBT3904", kind: "transistor", footprint: "SOT-23", displayValue: "NPN 40V 200mA", voltageRatingV: 40, tempMinC: -55, tempMaxC: 150, manufacturer: "CJ(江苏长电/长晶)" },
  { lcscId: "C2146", name: "S8050", kind: "transistor", footprint: "SOT-23", displayValue: "NPN 25V 500mA", voltageRatingV: 25, tempMinC: -55, tempMaxC: 150, manufacturer: "CJ(江苏长电/长晶)" },
];

export function findBasicPassiveMatch(
  passive: PassiveSpec,
  footprint?: string,
  minVoltageRatingV?: number,
): BasicCatalogEntry | undefined {
  const fp = normalizeFootprintCode(footprint);
  if (!fp) return undefined;

  const matches = VERIFIED_BASIC_CATALOG.filter((entry) => {
    if (entry.kind !== passive.kind) return false;
    if (entry.footprint !== fp) return false;
    if (entry.valueBase === undefined) return false;
    const relDiff =
      entry.valueBase === 0
        ? Math.abs(passive.valueBase)
        : Math.abs(entry.valueBase - passive.valueBase) / entry.valueBase;
    if (relDiff > 1e-3) return false;
    if (
      minVoltageRatingV !== undefined &&
      entry.voltageRatingV !== undefined &&
      entry.voltageRatingV < minVoltageRatingV
    ) {
      return false;
    }
    return true;
  });
  if (matches.length === 0) return undefined;
  // Prefer highest voltage rating & widest temp when multiple Basic Parts match
  matches.sort((a, b) => (b.voltageRatingV ?? 0) - (a.voltageRatingV ?? 0));
  return matches[0];
}

export function findBasicByValueText(
  kind: "resistor" | "capacitor",
  valueText: string,
  footprint: string,
): BasicCatalogEntry | undefined {
  const valueBase = kind === "resistor" ? parseResistanceOhm(valueText) : parseCapacitanceFarad(valueText);
  if (valueBase === undefined) return undefined;
  return findBasicPassiveMatch({ kind, valueBase, displayValue: valueText }, footprint);
}

/**
 * Search the built-in verified JLCPCB Basic Part index by free-text tokens,
 * optional footprint, and optional component kind.
 */
export function searchStaticBasicCatalog(options: {
  query: string;
  footprint?: string;
  kind?: BasicCatalogEntry["kind"];
  limit?: number;
}): BasicCatalogEntry[] {
  const tokens = options.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const wantFp = options.footprint ? normalizeFootprintCode(options.footprint) : undefined;
  const limit = Math.max(1, Math.min(options.limit ?? 15, 100));

  const scored = VERIFIED_BASIC_CATALOG.map((entry) => {
    if (options.kind && entry.kind !== options.kind) return null;
    if (wantFp && entry.footprint !== wantFp) return null;

    const hay = `${entry.lcscId} ${entry.name} ${entry.kind} ${entry.footprint} ${entry.displayValue} ${entry.manufacturer}`.toLowerCase();
    let hits = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) hits++;
    }
    if (tokens.length > 0 && hits === 0) return null;
    return { entry, hits };
  }).filter((item): item is { entry: BasicCatalogEntry; hits: number } => item !== null);

  scored.sort(
    (a, b) =>
      b.hits - a.hits ||
      (b.entry.voltageRatingV ?? 0) - (a.entry.voltageRatingV ?? 0) ||
      a.entry.lcscId.localeCompare(b.entry.lcscId),
  );
  return scored.slice(0, limit).map((s) => s.entry);
}
