export type EcoVariantTarget = "smt-costdown" | "domestic-stock" | "wide-temp-margin";

export type JlcPartClass = "Basic Part" | "Extended Part" | "Unknown";

export type ReplacementTier = "L1_PIN_COMPATIBLE" | "L2_CROSS_MODEL_ECO" | "REJECTED";

export interface ElectricalSpecs {
  vinMaxV?: number;
  vinMinV?: number;
  voutV?: number;
  vrefV?: number;
  ioutMaxA?: number;
  dropoutV?: number;
  tempMinC?: number;
  tempMaxC?: number;
  voltageRatingV?: number;
}

export interface BomPartRecord {
  designator: string;
  primitiveId: string;
  name: string;
  manufacturer?: string;
  manufacturerPart?: string;
  lcscId?: string;
  footprint?: string;
  partClass: JlcPartClass;
  datasheetUrl?: string;
  specs: ElectricalSpecs;
  inStock?: boolean;
  unitPriceCny?: number;
}

export interface FeedbackDividerSolution {
  targetVoutV: number;
  vrefV: number;
  rTopOhm: number;
  rBottomOhm: number;
  actualVoutV: number;
  relativeErrorPct: number;
  series: "E24" | "E96";
  rTopLcscId?: string;
  rBottomLcscId?: string;
}

export interface PeripheralRecalculation {
  designator: string;
  reason: string;
  oldValue: string;
  newValue: string;
  newLcscId?: string;
  formulaNote: string;
}

export interface EcoReplacementItem {
  designator: string;
  tier: ReplacementTier;
  fromLcscId?: string;
  toLcscId?: string;
  toDeviceName?: string;
  toLibraryUuid?: string;
  pinMapping?: Record<string, string>;
  peripheralUpdates: PeripheralRecalculation[];
  estimatedFeeSavedCny: number;
  rationale: string;
  rejectionReason?: string;
}

export interface EcoFenceBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  unit: "mil" | "mm";
}

export interface EcoLockAudit {
  lockedCount: number;
  driftedCount: number;
  maxDriftMil: number;
  driftedPrimitives: string[];
}

export interface EcoVerificationSummary {
  schDrcPassed: boolean;
  pcbDrcPassed: boolean;
  pcbDrcIncomplete: boolean;
  formatValidatePassed: boolean;
  unroutedRatlines: number;
  lockAudit: EcoLockAudit;
}

export interface EcoTransactionReport {
  runId: string;
  projectPath: string;
  target: EcoVariantTarget;
  committed: boolean;
  rolledBack: boolean;
  rollbackReason?: string;
  replacements: EcoReplacementItem[];
  verification?: EcoVerificationSummary;
  createdAt: string;
}
