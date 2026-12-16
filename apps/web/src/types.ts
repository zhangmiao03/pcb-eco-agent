export type ViewMode = "maker" | "engineer";
export type WorkspaceNav = "chat" | "ecosystem";
export type ReasoningEffortLevel = "low" | "high" | "max";
export type HarnessExecutionPolicy = "plan_approval" | "auto_execute" | "read_only";
export type ApprovalResolutionDecision =
  | "approve_verified_artifact"
  | "approve_live_eda"
  | "keep_plan_only";

export type HarnessRunStatus =
  | "queued"
  | "running"
  | "waiting_approval"
  | "reviewing"
  | "completed"
  | "blocked"
  | "rolled_back"
  | "failed"
  | "cancelled";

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
  action:
    | "KEEP_BASIC"
    | "L1_BASIC_CONVERGE"
    | "L2_CROSS_MODEL_ECO"
    | "MARGIN_UPGRADE"
    | "MANUAL_REVIEW";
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

export interface VendorModelListPayload {
  vendor: string;
  displayName: string;
  protocol: string;
  source: "live-api" | "curated-fallback";
  models: VendorModelInfo[];
  fetchedAt: string;
  error?: string;
}

export interface VendorInfo {
  id: string;
  displayName: string;
  protocol: string;
  defaultBaseUrl: string;
  envApiKey: string;
  defaultModel: string;
  apiKeyConfigured: boolean;
  curatedModels?: VendorModelInfo[];
}

export interface LiveEdaSessionSummary {
  sessionId: string;
  origin: string;
  status: string;
  headless: boolean;
  title: string | null;
  path: string | null;
}

export interface LiveEdaConnectionStatus {
  connected: boolean;
  bridgeVersion: string | null;
  mode?: string;
  sessions: LiveEdaSessionSummary[];
  preferredUserSessionId: string | null;
  error?: string;
}

export interface VisualAuditArtifactPayload {
  sessionId: string;
  friendlyName: string;
  docType: "schematic" | "pcb";
  pageName: string;
  dataUrl: string;
  byteLength: number;
  capturedAt: string;
  visualAudit?: {
    vendor: string;
    modelUsed: string;
    docType: "schematic" | "pcb";
    pageName: string;
    summary: string;
    findings: string[];
    reasoningText?: string;
    usage?: {
      promptTokens?: number;
      completionTokens?: number;
      totalTokens?: number;
      cachedPromptTokens?: number;
    };
    auditedAt: string;
  };
  visualAuditError?: string;
}

export interface BenchmarkScorecard {
  file: string;
  vendor: string;
  model: string;
  runAt: string;
  version?: string;
  gitCommit?: string;
  passedCases: number;
  totalCases: number;
  dividerErrorPct?: number;
  guardrailPrecisionPct?: number;
  avgLatencyMs?: number;
}

export interface StarterScenario {
  id: string;
  tag: string;
  title: string;
  prompt: string;
  projectPath: string;
  specPath?: string;
  badge: string;
}

export interface ConversationMessage {
  message_id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  run_id?: string;
}

export interface HarnessToolDiff {
  path?: string;
  oldLines: string[];
  newLines: string[];
}

export interface ToolTrace {
  tool_call_id: string;
  tool_name: string;
  verb_zh: string;
  arg_summary: string;
  args: Record<string, unknown>;
  status: "running" | "completed" | "blocked" | "failed";
  startedAt: number;
  finishedAt?: number;
  elapsedMs?: number;
  result?: {
    ok: boolean;
    status: "success" | "blocked" | "error";
    data: unknown;
    message: string;
    error: string | null;
    elapsedMs: number;
    diff?: HarnessToolDiff;
  };
}

export interface HarnessExecutionPlan {
  contract: "ExecutionPlan/v1";
  plan_id: string;
  title: string;
  intent: string;
  targetProfile: string;
  projectPath: string;
  frozenMcpTools: string[];
  steps: Array<{
    id: string;
    title: string;
    toolName: string;
    risk: "read" | "write_eda" | "verify";
  }>;
  diffPreview: {
    removed: string[];
    added: string[];
    lockedSummary: string;
  };
}

export interface HarnessApprovalRequest {
  approval_id: string;
  run_id: string;
  status: "pending" | "resolved";
  decision?: ApprovalResolutionDecision;
  title: string;
  summary: string;
  plan: HarnessExecutionPlan;
  options: Array<{
    id: ApprovalResolutionDecision;
    label: string;
    description: string;
    recommended?: boolean;
    requiresLiveEda?: boolean;
  }>;
}

export interface HardwareAuditReceipt {
  contract: "HardwareAudit/v1";
  status: "passed" | "blocked" | "rolled_back";
  summaryTitle: string;
  boundProjectSha256: string;
  repairedOrRolledBackNote?: string;
  checks: Array<{
    id: string;
    title: string;
    status: "passed" | "failed" | "not_verified";
    scope: string[];
    findings: string[];
    notes?: string[];
  }>;
}

export interface SmtPackArtifactPayload {
  packId: string;
  projectName: string;
  sourcePath: string;
  outputDir: string;
  exportedAt: string;
  orderUrls: {
    pcbOrderUrl?: string | null;
    smtOrderUrl?: string | null;
    lcscBomUrl?: string | null;
  };
  guide: {
    recommendedPcbParams: Array<{ label: string; value: string; tip: string }>;
    recommendedSmtParams: Array<{ label: string; value: string; tip: string }>;
    costSummary: {
      totalBomParts: number;
      basicPartCount: number;
      extendedPartCount: number;
      basicRatePct: number;
      estimatedExtendedFeederFeeCny: number;
      estimatedSavedFeederFeeCny: number;
    };
    checklistSteps: string[];
  };
  bomPreviewRows: string[][];
  cplPreviewRows: string[][];
  files: Array<{
    filename: string;
    role: "bom" | "cpl" | "gerber" | "guide";
    byteLength: number;
    sha256: string;
    mimeType: string;
    downloadUrl: string;
  }>;
}

export interface JlcPriceTier {
  minQty: number;
  maxQty: number;
  unitPriceUsd: number;
  unitPriceCny: number;
}

export interface JlcPartPriceQuote {
  lcscId: string;
  model?: string;
  brand?: string;
  footprint?: string;
  libraryType: "Basic Part" | "Preferred Extended" | "Extended Part" | "Unknown";
  preferredExtended: boolean;
  stockCount?: number;
  priceTiers: JlcPriceTier[];
  unitPrice1Usd?: number;
  unitPrice1Cny?: number;
  lcscUrl?: string;
  source: "live-jlcpcb" | "disk-cache";
  fetchedAtMs: number;
}

export interface BomReplacementDiffRow {
  designator: string;
  fromLcscId?: string;
  toLcscId?: string;
  fromName: string;
  toName?: string;
  footprint?: string;
  action: string;
  oldQuote?: JlcPartPriceQuote;
  newQuote?: JlcPartPriceQuote;
  unitDeltaCny?: number;
  unitDeltaPct?: number;
  feederFeeDeltaCny: number;
  stockSummary: string;
  diffBadges: string[];
}

export interface BoardCostBucket {
  oldPartsCny: number;
  newPartsCny: number;
  oldFeederCny: number;
  newFeederCny: number;
  totalSavedCny: number;
}

export interface BomPriceDeltaReport {
  fxRateUsdToCny: number;
  pricedSkuCount: number;
  requestedSkuCount: number;
  liveQueried: boolean;
  cacheHits: number;
  totals: {
    qty1: BoardCostBucket;
    qty5: BoardCostBucket;
    qty50: BoardCostBucket;
  };
  rows: BomReplacementDiffRow[];
}

export interface DfmAuditFinding {
  ruleId: string;
  title: string;
  severity: "blocker" | "cost_adder" | "warning";
  measured: string;
  limit: string;
  estimatedSurchargeCny?: number;
  affectedItems: string[];
  suggestion: string;
}

export interface DfmAuditReport {
  projectPath: string;
  pcbName: string;
  manufacturable: boolean;
  overallStatus: "PASS" | "COST_WARNING" | "BLOCKED";
  summary: {
    copperLayerCount: number;
    boardSizeMm: string | null;
    boardThicknessMm?: number;
    topPartsCount: number;
    bottomPartsCount: number;
    minTraceMil: number | null;
    minViaDrillMm: number | null;
    minAnnularRingMm: number | null;
    viaInPadCount: number;
    blockerCount: number;
    costAdderCount: number;
    warningCount: number;
    estimatedExtraFeeCny: number;
  };
  findings: DfmAuditFinding[];
}

export interface HarnessArtifact {
  artifact_id: string;
  run_id: string;
  conversation_id: string;
  title: string;
  filename: string;
  kind:
    | "overview"
    | "bom_diff"
    | "dfm_audit"
    | "l2_circuit"
    | "multi_variant"
    | "markdown_report"
    | "visual_audit"
    | "smt_pack";
  media_type: string;
  sha256: string;
  createdAt: string;
  summary: string;
  payload: unknown;
}

export interface HarnessRun {
  run_id: string;
  conversation_id: string;
  status: HarnessRunStatus;
  prompt: string;
  projectPath: string;
  specPath?: string;
  caseHint?: string;
  vendor: string;
  modelUsed: string;
  effort?: ReasoningEffortLevel;
  executionMode?: "llm_react_loop" | "deterministic_state_machine";
  executionPolicy: HarnessExecutionPolicy;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    cachedPromptTokens?: number;
  };
  harnessTelemetry?: {
    turns: number;
    prunedToolMessages: number;
    doomLoopInterventions: number;
    steeringInjections: number;
    cachedPromptTokens: number;
  };
  parsedIntent: {
    intent: string;
    targetProfile: string;
    extractedSummary: string;
  };
  frozenMcpTools: string[];
  stages: Array<{
    id: string;
    title: string;
    detail?: string;
    status: "running" | "completed" | "failed";
  }>;
  thoughts: string[];
  streamingReasoningText?: string;
  streamingAnswerText?: string;
  tools: ToolTrace[];
  approval?: HarnessApprovalRequest;
  auditReceipt?: HardwareAuditReceipt;
  artifactIds: string[];
  finalAnswerMarkdown?: string;
  errorText?: string;
  timing: {
    prepareMs: number;
    toolsMs: number;
    reviewMs: number;
    totalMs: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ConversationSummary {
  conversation_id: string;
  title: string;
  projectPath: string;
  specPath?: string;
  caseHint?: string;
  parentConversationId?: string;
  forkedFromTitle?: string;
  createdAt: string;
  updatedAt: string;
  statusSummary: HarnessRunStatus | "idle";
  messages: ConversationMessage[];
  runIds: string[];
}

export interface DatasheetImagePayload {
  mimeType: string;
  base64: string;
  label: string;
  dataUrl: string;
}

export interface BootstrapPayload {
  workspace: {
    id: string;
    name: string;
    repoRoot: string;
  };
  lcedaProAvailable: boolean;
  lcedaProPath: string;
  edaExtensionAvailable?: boolean;
  edaExtensionFilename?: string;
  edaExtensionDownloadUrl?: string;
  skillPath?: string;
  cliEntryPath?: string;
  frozenMcpTools: string[];
  vendors: VendorInfo[];
  benchmarks: BenchmarkScorecard[];
  conversations: ConversationSummary[];
  starters: StarterScenario[];
}
