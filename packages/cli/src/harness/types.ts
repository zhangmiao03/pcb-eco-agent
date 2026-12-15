import {
  invokeVendorTurn,
  type BomDiagnosticReport,
  type GlobalModelVendorId,
  type HardwareAuditReceiptV1,
  type HarnessApprovalRequestV1,
  type HarnessEventEnvelopeV1,
  type HarnessExecutionPolicy,
  type HarnessRunStatus,
  type HarnessRunTiming,
  type HarnessToolResultV1,
  type L2CrossModelInput,
  type L2VerifiedEcoPlan,
  type ParsedHardwareIntent,
  type ReasoningEffortLevel,
  type UnifiedImageAttachment,
  type UnifiedToolDefinition,
  type UnifiedTurnUsage,
} from "@pcb-eco/core";
import { highlightLiveGuiComponents, inspectLiveGuiSession } from "@pcb-eco/eda-bridge";

export interface ConversationMessageRecord {
  message_id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  run_id?: string;
}

export interface ToolTraceRecord {
  tool_call_id: string;
  tool_name: string;
  verb_zh: string;
  arg_summary: string;
  args: Record<string, unknown>;
  status: "running" | "completed" | "blocked" | "failed";
  startedAt: number;
  finishedAt?: number;
  elapsedMs?: number;
  result?: HarnessToolResultV1;
}

export interface HarnessRunRecord {
  run_id: string;
  conversation_id: string;
  status: HarnessRunStatus;
  prompt: string;
  projectPath: string;
  specPath?: string;
  caseHint?: string;
  vendor: GlobalModelVendorId | "deterministic";
  modelUsed: string;
  effort?: ReasoningEffortLevel;
  executionMode: "llm_react_loop" | "deterministic_state_machine";
  executionPolicy: HarnessExecutionPolicy;
  parsedIntent: ParsedHardwareIntent;
  frozenMcpTools: string[];
  stages: Array<{
    id: string;
    title: string;
    detail?: string;
    status: "running" | "completed" | "failed";
  }>;
  thoughts: string[];
  /** Ephemeral live streaming buffers updated on token deltas */
  streamingReasoningText?: string;
  streamingAnswerText?: string;
  tools: ToolTraceRecord[];
  approval?: HarnessApprovalRequestV1;
  auditReceipt?: HardwareAuditReceiptV1;
  artifactIds: string[];
  finalAnswerMarkdown?: string;
  errorText?: string;
  usage?: UnifiedTurnUsage;
  harnessTelemetry?: {
    turns: number;
    prunedToolMessages: number;
    doomLoopInterventions: number;
    steeringInjections: number;
    cachedPromptTokens: number;
  };
  timing: HarnessRunTiming;
  events: HarnessEventEnvelopeV1[];
  createdAt: string;
  updatedAt: string;
  // Transient runtime datasheet attachment (never persisted as raw base64 to sessions.jsonl)
  _datasheetAttachment?: {
    image?: UnifiedImageAttachment;
    text?: string;
  };
  // Transient runtime continuation context (never persisted to disk)
  _resumeContext?: {
    startedEpoch: number;
    toolsElapsedMs: number;
    sessionApiKey?: string;
    baseUrl?: string;
    diagReport?: BomDiagnosticReport;
    l2Input?: L2CrossModelInput;
    l2Locked?: string[];
    l2Plan?: L2VerifiedEcoPlan;
  };
}

export interface ConversationRecord {
  conversation_id: string;
  title: string;
  projectPath: string;
  specPath?: string;
  caseHint?: string;
  /** Pi-style session branching lineage */
  parentConversationId?: string;
  forkedFromTitle?: string;
  /** OpenCode-style per-session granted write tool permissions */
  allowedWriteTools?: string[];
  createdAt: string;
  updatedAt: string;
  statusSummary: HarnessRunStatus | "idle";
  messages: ConversationMessageRecord[];
  runIds: string[];
}

export interface HarnessEngineOptions {
  /** Path to persist sessions JSON. Pass `null` to run purely in-memory (e.g. unit tests). */
  persistPath?: string | null;
  /** Optional custom LLM turn invoker for deterministic testing of the ReAct tool loop. */
  turnInvoker?: typeof invokeVendorTurn;
  /** Optional custom live JLCEDA GUI inspector for deterministic testing of live-eda:// flows. */
  inspectLiveGui?: typeof inspectLiveGuiSession;
  /** Optional custom live JLCEDA GUI highlighter for unit tests. */
  highlightLiveGui?: typeof highlightLiveGuiComponents;
}

export type ToolDefinitionList = UnifiedToolDefinition[];
