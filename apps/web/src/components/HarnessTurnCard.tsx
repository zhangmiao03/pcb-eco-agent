import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FileText,
  ListChecks,
  Loader2,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import type {
  ApprovalResolutionDecision,
  HarnessArtifact,
  HarnessRun,
  HarnessToolDiff,
  ToolTrace,
  ViewMode,
} from "../types";

interface Props {
  run: HarnessRun;
  artifacts: HarnessArtifact[];
  selectedArtifactId?: string;
  viewMode?: ViewMode;
  docOpen?: boolean;
  onSelectArtifact: (artifact: HarnessArtifact) => void;
  onResolveApproval: (runId: string, approvalId: string, decision: ApprovalResolutionDecision) => void;
  resolvingApproval?: boolean;
  onSteerRun?: (
    runId: string,
    instruction: string,
  ) => Promise<{ queued: boolean; queueDepth: number } | null>;
}

function parsePipeCells(line: string): string[] {
  const stripped = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return stripped.split("|").map((c) => c.trim());
}

function isMarkdownTableSep(line: string): boolean {
  return /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line.trim());
}

function SimpleMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      blocks.push(<div key={`sp-${i}`} style={{ height: 6 }} />);
      i++;
      continue;
    }

    // GFM pipe table block
    if (trimmed.includes("|") && i + 1 < lines.length && isMarkdownTableSep(lines[i + 1])) {
      const headers = parsePipeCells(trimmed);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes("|") && !lines[j].trim().startsWith("#")) {
        rows.push(parsePipeCells(lines[j]));
        j++;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          style={{
            overflowX: "auto",
            margin: "8px 0",
            border: "1px solid var(--border-light)",
            borderRadius: 8,
            background: "#ffffff",
          }}
        >
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 11.5,
              lineHeight: 1.45,
            }}
          >
            <thead>
              <tr style={{ background: "#f4f4f5" }}>
                {headers.map((h, hi) => (
                  <th
                    key={hi}
                    style={{
                      padding: "6px 8px",
                      textAlign: "left",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      borderBottom: "1px solid var(--border)",
                      color: "var(--ink-1)",
                    }}
                  >
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} style={{ borderBottom: "1px solid var(--border-light)" }}>
                  {headers.map((_, ci) => (
                    <td
                      key={ci}
                      style={{
                        padding: "5px 8px",
                        verticalAlign: "top",
                        whiteSpace: ci <= 1 ? "nowrap" : "normal",
                        color: "var(--ink-2)",
                      }}
                    >
                      {renderInline(r[ci] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      i = j;
      continue;
    }

    if (trimmed.startsWith("#### ")) {
      blocks.push(
        <h4 key={i} style={{ fontSize: 14, fontWeight: 600, margin: "8px 0 4px" }}>
          {renderInline(trimmed.slice(5))}
        </h4>,
      );
    } else if (trimmed.startsWith("### ")) {
      blocks.push(
        <h3 key={i} style={{ fontSize: 15.5, margin: "4px 0 6px" }}>
          {renderInline(trimmed.slice(4))}
        </h3>,
      );
    } else if (trimmed.startsWith("## ")) {
      blocks.push(
        <h4 key={i} style={{ fontSize: 14.5, fontWeight: 600, margin: "10px 0 5px" }}>
          {renderInline(trimmed.slice(3))}
        </h4>,
      );
    } else if (trimmed.startsWith("# ")) {
      blocks.push(
        <h3 key={i} style={{ fontSize: 16, fontWeight: 700, margin: "4px 0 8px" }}>
          {renderInline(trimmed.slice(2))}
        </h3>,
      );
    } else if (trimmed.startsWith("> ")) {
      blocks.push(
        <blockquote
          key={i}
          style={{
            margin: "6px 0",
            padding: "6px 10px",
            borderLeft: "3px solid var(--border)",
            background: "#fafafa",
            color: "var(--ink-2)",
            fontSize: 12.5,
            borderRadius: "0 8px 8px 0",
          }}
        >
          {renderInline(trimmed.slice(2))}
        </blockquote>,
      );
    } else if (trimmed.startsWith("- ") || /^\d+\.\s/.test(trimmed)) {
      const body = trimmed.replace(/^(?:-\s+|\d+\.\s+)/, "");
      blocks.push(
        <div key={i} style={{ display: "flex", gap: 8, marginBottom: 4 }}>
          <span style={{ color: "var(--ink-3)" }}>•</span>
          <div style={{ flex: 1 }}>{renderInline(body)}</div>
        </div>,
      );
    } else {
      blocks.push(<p key={i}>{renderInline(trimmed)}</p>);
    }
    i++;
  }

  return <div className="ai-answer">{blocks}</div>;
}

function renderInline(raw: string) {
  const cleaned = raw.replace(/\$V_\{ref\}=([^$\\]+)(?:\\text\{V\})?\$/g, "Vref=$1V");
  const tokens = cleaned.split(/(\*\*`[^`]+`\*\*|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("**`") && tok.endsWith("`**")) {
      return (
        <strong key={i}>
          <code>{tok.slice(3, -3)}</code>
        </strong>
      );
    }
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={i}>{tok.slice(2, -2).replace(/`/g, "")}</strong>;
    }
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return <code key={i}>{tok.slice(1, -1)}</code>;
    }
    if (tok.startsWith("*") && tok.endsWith("*")) {
      return <em key={i}>{tok.slice(1, -1)}</em>;
    }
    return <span key={i}>{tok}</span>;
  });
}

function DiffBlock({ diff }: { diff: HarnessToolDiff }) {
  return (
    <div className="harness-diff">
      {diff.path && <div className="harness-diff-path">{diff.path}</div>}
      <div>
        {diff.oldLines.map((l, i) => (
          <div key={`o-${i}`} className="diff-line del">
            <span>-</span>
            <span>{l}</span>
          </div>
        ))}
        {diff.newLines.map((l, i) => {
          const isBlocked = l.startsWith("[BLOCKED]");
          return (
            <div key={`n-${i}`} className={`diff-line ${isBlocked ? "del" : "add"}`}>
              <span>{isBlocked ? "!" : "+"}</span>
              <span>{l}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ToolCard({ tool }: { tool: ToolTrace }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className={`tool-block ${tool.status}`}>
      <div className="tool-block-head" onClick={() => setExpanded((v) => !v)}>
        <Wrench size={13} color="var(--ink-3)" />
        <span className="tool-block-verb">{tool.verb_zh}</span>
        <span className="tool-block-args mono">{tool.arg_summary}</span>
        <span className="tool-block-right">
          {tool.status === "running" && <Loader2 size={13} className="spin" />}
          {tool.status === "completed" && <span style={{ color: "var(--ok)", fontWeight: 700 }}>✓</span>}
          {(tool.status === "blocked" || tool.status === "failed") && (
            <span style={{ color: "var(--danger)", fontWeight: 700 }}>✕</span>
          )}
          {tool.elapsedMs !== undefined && (
            <span className="mono">in {(tool.elapsedMs / 1000).toFixed(2)}s</span>
          )}
          <span>{expanded ? "∨" : "›"}</span>
        </span>
      </div>
      {expanded && (
        <div className="tool-block-detail">
          <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>
            工具：<code className="mono">{tool.tool_name}</code>
          </div>
          {tool.result?.message && (
            <div style={{ fontSize: 12.5, color: "var(--ink-1)" }}>{tool.result.message}</div>
          )}
          {tool.result?.diff && <DiffBlock diff={tool.result.diff} />}
          <pre className="tool-pre">{JSON.stringify(tool.args, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

export function HarnessTurnCard({
  run,
  artifacts,
  selectedArtifactId,
  viewMode = "maker",
  docOpen = false,
  onSelectArtifact,
  onResolveApproval,
  resolvingApproval,
  onSteerRun,
}: Props) {
  const isLive = run.status === "queued" || run.status === "running" || run.status === "reviewing";
  const [processOpen, setProcessOpen] = useState(isLive || viewMode === "engineer");
  const [steerInput, setSteerInput] = useState("");
  const [steeringCount, setSteeringCount] = useState(0);
  const [sendingSteer, setSendingSteer] = useState(false);
  const runArtifacts = artifacts.filter((a) => run.artifactIds.includes(a.artifact_id));

  useEffect(() => {
    if (isLive) {
      setProcessOpen(true);
    } else if (viewMode === "maker") {
      setProcessOpen(false);
    }
  }, [isLive, viewMode]);

  async function submitSteer() {
    const trimmed = steerInput.trim();
    if (!trimmed || !onSteerRun) return;
    setSendingSteer(true);
    try {
      const res = await onSteerRun(run.run_id, trimmed);
      if (res?.queued) {
        setSteeringCount((c) => c + 1);
        setSteerInput("");
      }
    } finally {
      setSendingSteer(false);
    }
  }

  return (
    <div className="harness-turn">
      {/* 1. Interleaved Thought & Tool Process Trace */}
      <div className="process-box">
        <button
          type="button"
          className="process-toggle"
          onClick={() => setProcessOpen((v) => !v)}
        >
          {processOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>
            {isLive
              ? "正在执行工程推理与工具链..."
              : `思考与工具轨迹（${run.tools.length} 项工具 · ${run.stages.length} 个阶段）`}
          </span>
        </button>

        {processOpen && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {run.stages[0] && (
              <div className="thought-note">
                <strong style={{ color: "var(--ink-2)" }}>{run.stages[0].title}：</strong>
                {run.stages[0].detail}
              </div>
            )}
            {run.thoughts.map((t, i) => (
              <div key={i} className="thought-note">
                {t}
              </div>
            ))}
            {isLive && run.streamingReasoningText && (
              <div className="thought-note" style={{ color: "var(--ink-2)" }}>
                {run.streamingReasoningText}
                <span aria-hidden="true">▍</span>
              </div>
            )}
            {run.tools.map((t) => (
              <ToolCard key={t.tool_call_id} tool={t} />
            ))}
            {isLive && run.executionMode === "llm_react_loop" && run.status === "running" && onSteerRun && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 4,
                  padding: "6px 8px",
                  borderRadius: 8,
                  background: "#fafafa",
                  border: "1px solid var(--border-light)",
                }}
              >
                <input
                  className="input"
                  style={{ flex: 1, height: 28, fontSize: 12 }}
                  placeholder="运行中实时纠偏 (Steer)：输入追加约束并在本轮工具结束后立即生效..."
                  value={steerInput}
                  disabled={sendingSteer}
                  onChange={(e) => setSteerInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void submitSteer();
                    }
                  }}
                />
                <button
                  type="button"
                  className="plan-btn"
                  style={{ fontSize: 11.5, padding: "4px 10px", whiteSpace: "nowrap" }}
                  disabled={sendingSteer || !steerInput.trim()}
                  onClick={() => void submitSteer()}
                >
                  {sendingSteer ? "注入中..." : "注入约束"}
                </button>
                {steeringCount > 0 && (
                  <span className="badge badge-ok mono" style={{ whiteSpace: "nowrap" }}>
                    已排队 {steeringCount}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. ExecutionPlan/v1 Pause & Resume Approval Card */}
      {run.approval && run.status === "waiting_approval" && (
        <div className="approval-card">
          <div className="approval-head">
            <div className="approval-title">
              <ListChecks size={16} color="var(--warm-ink)" />
              {run.approval.title}
            </div>
            <span className="badge badge-warn mono">等待你的批准</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--ink-2)" }}>{run.approval.summary}</div>

          <div className="plan-steps-list">
            {run.approval.plan.steps.map((s, idx) => (
              <div key={s.id} className="plan-step-row">
                <span className="step-num">{idx + 1}</span>
                <div style={{ flex: 1 }}>
                  <div>{s.title}</div>
                  <div className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                    工具: {s.toolName} · 权限级别: {s.risk}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <DiffBlock
            diff={{
              path: `变更预览 · ${run.approval.plan.diffPreview.lockedSummary}`,
              oldLines: run.approval.plan.diffPreview.removed,
              newLines: run.approval.plan.diffPreview.added,
            }}
          />

          <div className="approval-actions">
            {run.approval.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={resolvingApproval}
                className={`plan-btn ${opt.recommended ? "plan-btn-primary" : ""}`}
                title={opt.description}
                onClick={() =>
                  onResolveApproval(run.run_id, run.approval!.approval_id, opt.id)
                }
              >
                {resolvingApproval && opt.recommended ? "执行中..." : opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 3. Final Assistant Answer or Live Streaming Delta */}
      {run.finalAnswerMarkdown ? (
        <SimpleMarkdown text={run.finalAnswerMarkdown} />
      ) : isLive && run.streamingAnswerText ? (
        <SimpleMarkdown text={`${run.streamingAnswerText} ▍`} />
      ) : null}

      {/* 4. Clickable Artifact Delivery Cards (deduplicated when right DocPanel is open) */}
      {runArtifacts.length > 0 &&
        (docOpen ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "6px 10px",
              borderRadius: 8,
              background: "#fafafa",
              border: "1px solid var(--border-light)",
              fontSize: 12,
              color: "var(--ink-3)",
            }}
          >
            <span>已生成 {runArtifacts.length} 份工程交付产物（已在右侧侧栏展开）</span>
            <button
              type="button"
              className="c-chip"
              style={{ height: 24, fontSize: 11, padding: "0 8px" }}
              onClick={() => onSelectArtifact(runArtifacts[runArtifacts.length - 1])}
            >
              定位最新产物
            </button>
          </div>
        ) : (
          <div className="delivery-files-grid">
            {runArtifacts.map((art) => (
              <button
                key={art.artifact_id}
                type="button"
                className={`delivery-file-card ${
                  selectedArtifactId === art.artifact_id ? "active" : ""
                }`}
                onClick={() => onSelectArtifact(art)}
              >
                <div className="delivery-file-icon">
                  <FileText size={17} />
                </div>
                <div className="delivery-file-info">
                  <div className="delivery-file-title">{art.title}</div>
                  <div className="delivery-file-sub">{art.summary}</div>
                </div>
                <span style={{ fontSize: 12, color: "var(--ink-3)" }}>查看 ›</span>
              </button>
            ))}
          </div>
        ))}

      {/* 5. Independent DeliveryCheckReceipt (simplified in maker view) */}
      {run.auditReceipt && (
        <details className={`delivery-check-receipt ${run.auditReceipt.status}`}>
          <summary>
            {run.auditReceipt.status === "passed" ? (
              <ShieldCheck size={16} color="var(--ok)" />
            ) : (
              <CircleAlert size={16} color="var(--danger)" />
            )}
            <span>{run.auditReceipt.summaryTitle}</span>
            {viewMode === "engineer" && (
              <span className="delivery-receipt-meta mono">
                {run.auditReceipt.contract} · SHA {run.auditReceipt.boundProjectSha256.slice(0, 10)}
              </span>
            )}
            {run.auditReceipt.repairedOrRolledBackNote && (
              <span className="delivery-receipt-meta">
                {run.auditReceipt.repairedOrRolledBackNote}
              </span>
            )}
            <ChevronDown size={14} style={{ marginLeft: "auto" }} />
          </summary>
          <div className="delivery-receipt-body">
            {run.auditReceipt.checks.map((chk) => (
              <div key={chk.id}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                  {chk.status === "passed" ? (
                    <Check size={14} color="var(--ok)" />
                  ) : (
                    <CircleAlert size={14} color="var(--danger)" />
                  )}
                  <span>{chk.title}</span>
                </div>
                <div style={{ color: "var(--ink-3)", fontSize: 11.5, margin: "2px 0 4px 20px" }}>
                  核对范围：{chk.scope.join(" · ")}
                </div>
                <ul style={{ margin: "0 0 4px 20px", paddingLeft: 16 }}>
                  {chk.findings.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* 6. Server-recorded TaskReceipt Telemetry (Engineer view only) */}
      {viewMode === "engineer" && run.timing.totalMs > 0 && (
        <div className="task-receipt-line mono">
          <span>准备 {run.timing.prepareMs}ms</span>
          <span>·</span>
          <span>工具 {run.timing.toolsMs}ms</span>
          <span>·</span>
          <span>独立审核 {run.timing.reviewMs}ms</span>
          <span>·</span>
          <span>总计 {run.timing.totalMs}ms</span>
          <span>·</span>
          <span>
            模型: {run.modelUsed}
            {run.executionMode === "llm_react_loop" ? " (ReAct Tool-Calling)" : ""}
          </span>
          {run.usage?.totalTokens ? (
            <>
              <span>·</span>
              <span>
                {run.usage.totalTokens} tokens
                {run.usage.cachedPromptTokens && run.usage.promptTokens
                  ? ` (KV缓存 ${Math.round((run.usage.cachedPromptTokens / run.usage.promptTokens) * 100)}%)`
                  : ""}
              </span>
            </>
          ) : null}
          {run.harnessTelemetry?.turns ? (
            <>
              <span>·</span>
              <span>ReAct {run.harnessTelemetry.turns} 轮</span>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
