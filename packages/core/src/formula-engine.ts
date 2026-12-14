import { VERIFIED_BASIC_CATALOG } from "./basic-catalog.js";
import type { FeedbackDividerSolution } from "./types.js";

const E24_BASE = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1,
] as const;

const E96_BASE = [
  1.00, 1.02, 1.05, 1.07, 1.10, 1.13, 1.15, 1.18, 1.21, 1.24, 1.27, 1.30,
  1.33, 1.37, 1.40, 1.43, 1.47, 1.50, 1.54, 1.58, 1.62, 1.65, 1.69, 1.74,
  1.78, 1.82, 1.87, 1.91, 1.96, 2.00, 2.05, 2.10, 2.15, 2.21, 2.26, 2.32,
  2.37, 2.43, 2.49, 2.55, 2.61, 2.67, 2.74, 2.80, 2.87, 2.94, 3.01, 3.09,
  3.16, 3.24, 3.32, 3.40, 3.48, 3.57, 3.65, 3.74, 3.83, 3.92, 4.02, 4.12,
  4.22, 4.32, 4.42, 4.53, 4.64, 4.75, 4.87, 4.99, 5.11, 5.23, 5.36, 5.49,
  5.62, 5.76, 5.90, 6.04, 6.19, 6.34, 6.49, 6.65, 6.81, 6.98, 7.15, 7.32,
  7.50, 7.68, 7.87, 8.06, 8.25, 8.45, 8.66, 8.87, 9.09, 9.31, 9.53, 9.76,
] as const;

function expandSeries(base: readonly number[], minOhm: number, maxOhm: number): number[] {
  const values: number[] = [];
  for (let exp = 0; exp <= 6; exp++) {
    const scale = 10 ** exp;
    for (const b of base) {
      const val = Math.round(b * scale * 100) / 100;
      if (val >= minOhm && val <= maxOhm) {
        values.push(val);
      }
    }
  }
  return values;
}

/**
 * Deterministic solver for standard Buck/LDO feedback voltage divider:
 *   Vout = Vref * (1 + R_top / R_bottom)
 * Guarantees repeatable resistor selection independent of LLM arithmetic.
 */
export function solveFeedbackDivider(params: {
  targetVoutV: number;
  vrefV: number;
  series?: "E24" | "E96";
  minOhm?: number;
  maxOhm?: number;
  maxErrorPct?: number;
}): FeedbackDividerSolution {
  const {
    targetVoutV,
    vrefV,
    series = "E96",
    minOhm = 1_000,
    maxOhm = 200_000,
    maxErrorPct = 1.0,
  } = params;

  if (!(vrefV > 0) || !(targetVoutV > vrefV)) {
    throw new Error(`Invalid feedback divider targets: targetVoutV=${targetVoutV}, vrefV=${vrefV}`);
  }

  const candidates = expandSeries(series === "E24" ? E24_BASE : E96_BASE, minOhm, maxOhm);
  let best: FeedbackDividerSolution | null = null;

  for (const rBottomOhm of candidates) {
    const idealTop = rBottomOhm * (targetVoutV / vrefV - 1);
    for (const rTopOhm of candidates) {
      if (Math.abs(rTopOhm - idealTop) / idealTop > 0.15) continue;
      const actualVoutV = vrefV * (1 + rTopOhm / rBottomOhm);
      const relativeErrorPct = (Math.abs(actualVoutV - targetVoutV) / targetVoutV) * 100;
      if (!best || relativeErrorPct < best.relativeErrorPct) {
        best = {
          targetVoutV,
          vrefV,
          rTopOhm,
          rBottomOhm,
          actualVoutV: Math.round(actualVoutV * 10000) / 10000,
          relativeErrorPct: Math.round(relativeErrorPct * 10000) / 10000,
          series,
        };
      }
    }
  }

  if (!best || best.relativeErrorPct > maxErrorPct) {
    throw new Error(
      `No ${series} resistor pair satisfies error <= ${maxErrorPct}% for Vout=${targetVoutV}V, Vref=${vrefV}V`,
    );
  }
  return best;
}

/**
 * Solves a Buck/LDO feedback divider strictly using verified JLC Basic Part
 * resistors of a given footprint (e.g. 0603), preferring practical divider
 * impedance (10kΩ–150kΩ) and minimal output voltage error (< maxErrorPct).
 */
export function solveBasicPartFeedbackDivider(params: {
  targetVoutV: number;
  vrefV: number;
  footprint?: string;
  minBottomOhm?: number;
  maxTopOhm?: number;
  maxErrorPct?: number;
}): FeedbackDividerSolution {
  const {
    targetVoutV,
    vrefV,
    footprint = "0603",
    minBottomOhm = 5_000,
    maxTopOhm = 200_000,
    maxErrorPct = 1.0,
  } = params;

  if (!(vrefV > 0) || !(targetVoutV > vrefV)) {
    throw new Error(`Invalid divider targets: targetVoutV=${targetVoutV}, vrefV=${vrefV}`);
  }

  const resistors = VERIFIED_BASIC_CATALOG.filter(
    (e) =>
      e.kind === "resistor" &&
      e.footprint === footprint &&
      e.valueBase !== undefined &&
      e.valueBase > 0 &&
      e.valueBase <= maxTopOhm,
  );

  let best: (FeedbackDividerSolution & { score: number }) | null = null;
  for (const rBot of resistors) {
    if ((rBot.valueBase ?? 0) < minBottomOhm) continue;
    for (const rTop of resistors) {
      const actualVoutV = vrefV * (1 + rTop.valueBase! / rBot.valueBase!);
      const relativeErrorPct = (Math.abs(actualVoutV - targetVoutV) / targetVoutV) * 100;
      if (relativeErrorPct > maxErrorPct) continue;
      // Tie-break slightly toward ~10k-50k bottom divider for balanced noise immunity & quiescent current
      const score = relativeErrorPct + Math.abs(Math.log10(rBot.valueBase! / 22_000)) * 0.02;
      if (!best || score < best.score) {
        best = {
          targetVoutV,
          vrefV,
          rTopOhm: rTop.valueBase!,
          rBottomOhm: rBot.valueBase!,
          actualVoutV: Math.round(actualVoutV * 10000) / 10000,
          relativeErrorPct: Math.round(relativeErrorPct * 10000) / 10000,
          series: "E24",
          rTopLcscId: rTop.lcscId,
          rBottomLcscId: rBot.lcscId,
          score,
        };
      }
    }
  }

  if (!best) {
    throw new Error(
      `No verified JLC Basic Part (${footprint}) resistor pair satisfies error <= ${maxErrorPct}% for Vout=${targetVoutV}V, Vref=${vrefV}V`,
    );
  }
  const { score: _s, ...solution } = best;
  return solution;
}

/**
 * Deterministic safety margin gate for candidate IC / passive replacements.
 * Returns violation reasons; non-empty array means replacement MUST be rejected.
 */
export function checkElectricalSafetyMargin(params: {
  circuitMaxVinV: number;
  circuitMaxIoutA: number;
  requiredTempMinC?: number;
  requiredTempMaxC?: number;
  candidateVinMaxV?: number;
  candidateIoutMaxA?: number;
  candidateTempMinC?: number;
  candidateTempMaxC?: number;
  vinDeratingFactor?: number;
}): string[] {
  const violations: string[] = [];
  const derate = params.vinDeratingFactor ?? 1.2;

  if (params.candidateVinMaxV !== undefined && params.candidateVinMaxV < params.circuitMaxVinV * derate) {
    violations.push(
      `输入耐压裕量不足: 候选器件最大耐压 ${params.candidateVinMaxV}V < 工况要求 ${params.circuitMaxVinV}V × ${derate} (${(params.circuitMaxVinV * derate).toFixed(2)}V)`,
    );
  }
  if (params.candidateIoutMaxA !== undefined && params.candidateIoutMaxA < params.circuitMaxIoutA) {
    violations.push(
      `输出电流能力不足: 候选器件 ${params.candidateIoutMaxA}A < 电路需求 ${params.circuitMaxIoutA}A`,
    );
  }
  if (
    params.requiredTempMinC !== undefined &&
    params.candidateTempMinC !== undefined &&
    params.candidateTempMinC > params.requiredTempMinC
  ) {
    violations.push(
      `低温工作下限不达标: 候选器件 ${params.candidateTempMinC}℃ > 目标 ${params.requiredTempMinC}℃`,
    );
  }
  if (
    params.requiredTempMaxC !== undefined &&
    params.candidateTempMaxC !== undefined &&
    params.candidateTempMaxC < params.requiredTempMaxC
  ) {
    violations.push(
      `高温工作上限不达标: 候选器件 ${params.candidateTempMaxC}℃ < 目标 ${params.requiredTempMaxC}℃`,
    );
  }
  return violations;
}
