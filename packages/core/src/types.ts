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

export interface PassiveSpec {
  kind: "resistor" | "capacitor" | "inductor";
  valueBase: number;
  displayValue: string;
  tolerancePct?: number;
  voltageRatingV?: number;
  powerRatingW?: number;
}

export interface BomPartRecord {
  designator: string;
  primitiveId: string;
  schematicName?: string;
  pageName?: string;
  name: string;
  manufacturer?: string;
  manufacturerPart?: string;
  lcscId?: string;
  footprint?: string;
  partClass: JlcPartClass;
  datasheetUrl?: string;
  valueText?: string;
  passive?: PassiveSpec;
  discontinued?: boolean;
  specs: ElectricalSpecs;
  inStock?: boolean;
  unitPriceCny?: number;
  addIntoBom?: boolean;
  rawProperties?: Record<string, string>;
}

export interface DeviceSnapshotEntry {
  lcscId: string;
  name: string;
  libraryUuid: string;
  partClass: JlcPartClass;
  footprint?: string;
  manufacturer?: string;
  manufacturerPart?: string;
  datasheetUrl?: string;
  description?: string;
  otherProperty?: Record<string, string | number | boolean | undefined>;
}

export interface BomDiagnosticItem {
  designator: string;
  lcscId?: string;
  name: string;
  footprint?: string;
  partClass: JlcPartClass;
  action: "KEEP_BASIC" | "L1_BASIC_CONVERGE" | "L2_CROSS_MODEL_ECO" | "MARGIN_UPGRADE" | "MANUAL_REVIEW";
  severity: "info" | "warn" | "critical";
  recommendedLcscId?: string;
  recommendedName?: string;
  recommendedPartClass?: JlcPartClass;
  reasons: string[];
  marginViolations: string[];
}

export interface BomDiagnosticSummary {
  totalBomParts: number;
  uniqueSkus: number;
  basicPartCount: number;
  extendedPartCount: number;
  unknownClassCount: number;
  uniqueExtendedSkus: number;
  l1ConvergeableParts: number;
  l1ConvergeableUniqueSkus: number;
  l2CrossModelParts: number;
  discontinuedParts: number;
  marginRiskParts: number;
  currentBasicRatePct: number;
  projectedBasicRatePct: number;
  /** Reference JLC SMT extended feeder fee rate (CNY per unique extended SKU) */
  extendedFeederFeeRateCny: number;
  estimatedFeederFeeSavedCny: number;
}

export interface BomDiagnosticReport {
  projectPath: string;
  target: EcoVariantTarget;
  generatedAt: string;
  resolverMode: "live-eda" | "offline-snapshot" | "hybrid";
  summary: BomDiagnosticSummary;
  items: BomDiagnosticItem[];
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

export interface EcoAppliedChange {
  designator: string;
  fromLcscId?: string;
  fromName: string;
  toLcscId: string;
  toName: string;
  method: "source-replace" | "source-replace-fallback";
  pcbPositionRestored: boolean;
  driftMil: number;
  rationale: string;
}

export interface EcoVerificationSummary {
  schDrcBeforeCount: number;
  schDrcAfterCount: number;
  schDrcDelta: number;
  schDrcPassed: boolean;
  pcbDrcBeforeCount: number;
  pcbDrcAfterCount: number;
  pcbDrcDelta: number;
  pcbDrcPassed: boolean;
  pcbDrcIncomplete: boolean;
  formatValidatePassed: boolean;
  formatValidateErrors: number;
  ratlinesBefore: number;
  ratlinesAfter: number;
  unroutedRatlinesDelta: number;
  lockAudit: EcoLockAudit;
}

export interface EcoTransactionReport {
  runId: string;
  projectPath: string;
  outputProjectPath?: string;
  target: EcoVariantTarget;
  committed: boolean;
  rolledBack: boolean;
  rollbackReason?: string;
  beforeSummary: BomDiagnosticSummary;
  afterSummary?: BomDiagnosticSummary;
  appliedChanges: EcoAppliedChange[];
  guardedItems: BomDiagnosticItem[];
  verification?: EcoVerificationSummary;
  createdAt: string;
}
