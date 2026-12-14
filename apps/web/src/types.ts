export type ViewMode = "maker" | "engineer";
export type MainSection = "case" | "custom" | "vendors" | "mcp";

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
  extendedFeederFeeRateCny: number;
  estimatedFeederFeeSavedCny: number;
}

export interface BomDiagnosticItem {
  designator: string;
  lcscId?: string;
  name: string;
  footprint?: string;
  partClass: "Basic Part" | "Extended Part" | "Unknown";
  action: "KEEP_BASIC" | "L1_BASIC_CONVERGE" | "L2_CROSS_MODEL_ECO" | "MARGIN_UPGRADE" | "MANUAL_REVIEW";
  severity: "info" | "warn" | "critical";
  recommendedLcscId?: string;
  recommendedName?: string;
  recommendedPartClass?: string;
  reasons: string[];
  marginViolations: string[];
}

export interface BomDiagnosticReport {
  projectPath: string;
  target: "smt-costdown" | "domestic-stock" | "wide-temp-margin";
  generatedAt: string;
  resolverMode: string;
  summary: BomDiagnosticSummary;
  items: BomDiagnosticItem[];
}

export interface ThreeWayReport {
  consistent: boolean;
  schCount: number;
  pcbCount: number;
  bomCount: number;
  missingInPcb: string[];
  extraInPcb: string[];
}

export interface LockAudit {
  lockedCount: number;
  driftedCount: number;
  maxDriftMil: number;
  driftedPrimitives: string[];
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

export interface RegulatorChip {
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

export interface L2Spec {
  designator: string;
  circuitMaxVinV: number;
  circuitTargetVoutV: number;
  circuitMaxIoutA: number;
  requiredTempMinC?: number;
  requiredTempMaxC?: number;
  fbTopDesignator: string;
  fbBottomDesignator: string;
  fbFootprint?: string;
  existingPinNets: Record<string, string>;
  oldChip: RegulatorChip;
  candidateChip: RegulatorChip;
  lockedDesignators?: string[];
}

export interface L2Plan {
  designator: string;
  approved: boolean;
  providerUsed: string;
  modelUsed: string;
  safetyViolations: string[];
  llmReasoning: string;
  newPinNetMap: Record<string, string>;
  ncPinNumbers: string[];
  dividerSolution?: FeedbackDividerSolution;
  fbTopDesignator: string;
  fbBottomDesignator: string;
}

export interface VariantCardData {
  id: string;
  name: string;
  outputPath: string;
  u1PartAfter: string;
  diagnostic?: BomDiagnosticReport;
  threeWay?: ThreeWayReport;
  lockAudit?: LockAudit;
  highlights: string[];
}

export interface CaseOverview {
  id: string;
  kind: "normal" | "exception";
  title: string;
  subtitle: string;
  projectPath: string;
  outputPath?: string;
  specPath?: string;
  target: "smt-costdown" | "domestic-stock" | "wide-temp-margin";
  status: string;
  beforeDiagnostic?: BomDiagnosticReport;
  afterDiagnostic?: BomDiagnosticReport;
  baseDiagnostic?: BomDiagnosticReport;
  baseThreeWay?: ThreeWayReport;
  threeWay?: ThreeWayReport;
  lockAudit?: LockAudit;
  l2Spec?: L2Spec;
  l2Plan?: L2Plan;
  wideTempIcGuard?: L2Plan;
  variants?: VariantCardData[];
  metrics?: Record<string, unknown>;
  reportMarkdown?: string;
}

export interface VendorInfo {
  id: string;
  displayName: string;
  protocol: string;
  defaultBaseUrl: string;
  envApiKey: string;
  defaultModel: string;
  apiKeyConfigured: boolean;
}

export interface BenchmarkScorecard {
  file: string;
  vendor: string;
  model: string;
  runAt: string;
  version?: string;
  passedCases: number;
  totalCases: number;
  dividerErrorPct?: number;
  guardrailPrecisionPct?: number;
  avgLatencyMs?: number;
  caseResults?: Array<{
    caseId: string;
    passed: boolean;
    latencyMs: number;
    note: string;
  }>;
}

export interface OverviewPayload {
  generatedAt: string;
  repoRoot: string;
  lcedaProAvailable: boolean;
  lcedaProPath: string;
  mcpServerPath: string;
  vendors: VendorInfo[];
  benchmarks: BenchmarkScorecard[];
  cases: CaseOverview[];
}
