import { useRef, useState } from "react";
import {
  Calculator,
  FileCode2,
  GitCompareArrows,
  LayoutGrid,
  Maximize2,
  Minimize2,
  ShieldCheck,
  X,
} from "lucide-react";
import { BomAuditTable } from "./BomAuditTable";
import type {
  BomDiagnosticReport,
  HarnessArtifact,
  HarnessRun,
  L2Plan,
  L2Spec,
  ViewMode,
} from "../types";

interface Props {
  open: boolean;
  artifacts: HarnessArtifact[];
  selectedArtifact?: HarnessArtifact;
  latestRun?: HarnessRun;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onSelectArtifact: (art: HarnessArtifact) => void;
  onClose: () => void;
}

type PanelTab = "overview" | "bom" | "circuit" | "report";

export function ArtifactDocPanel({
  open,
  artifacts,
  selectedArtifact,
  latestRun,
  viewMode,
  onViewModeChange,
  onSelectArtifact,
  onClose,
}: Props) {
  const [width, setWidth] = useState<number>(500);
  const [fullscreen, setFullscreen] = useState(false);
  const [tab, setTab] = useState<PanelTab>("overview");
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  if (!open) return null;

  const latestReversed = [...artifacts].reverse();
  const bomArtifact =
    (selectedArtifact?.kind === "bom_diff" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "bom_diff");
  const l2Artifact =
    (selectedArtifact?.kind === "l2_circuit" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "l2_circuit");
  const mvArtifact =
    (selectedArtifact?.kind === "multi_variant" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "multi_variant");
  const mdArtifact =
    (selectedArtifact?.kind === "markdown_report" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "markdown_report");

  const bomReport = bomArtifact?.payload as BomDiagnosticReport | undefined;
  const l2Payload = l2Artifact?.payload as { input: L2Spec; plan: L2Plan } | undefined;
  const mvPayload = mvArtifact?.payload as
    | {
        baseProjectPath: string;
        variants: Array<{
          id: string;
          title: string;
          u1: string;
          basicRate: string;
          threeWay: { schCount: number; pcbCount: number; bomCount: number };
          lockAudit: { maxDriftMil: number };
          notes: string[];
        }>;
      }
    | undefined;

  return (
    <aside
      className={`doc-panel ${fullscreen ? "fullscreen" : ""}`}
      style={{ width: fullscreen ? undefined : `${width}px` }}
      aria-label="工程产物与审计侧栏"
    >
      {!fullscreen && (
        <div
          className="doc-resizer"
          role="separator"
          aria-label="调整产物面板宽度"
          onPointerDown={(e) => {
            dragRef.current = { startX: e.clientX, startW: width };
            const onMove = (ev: PointerEvent) => {
              if (!dragRef.current) return;
              const delta = dragRef.current.startX - ev.clientX;
              setWidth(Math.min(780, Math.max(380, dragRef.current.startW + delta)));
            };
            const onUp = () => {
              dragRef.current = null;
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          }}
        />
      )}

      {/* Top Toolbar with Dual-View Pill */}
      <div className="doc-tabbar">
        <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          工程交付产物 ({artifacts.length})
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div className="dual-pill" title="切换创客极简视图与工程师专业审计视图">
            <button
              type="button"
              className={viewMode === "maker" ? "active" : ""}
              onClick={() => onViewModeChange("maker")}
            >
              极简复刻
            </button>
            <button
              type="button"
              className={viewMode === "engineer" ? "active" : ""}
              onClick={() => onViewModeChange("engineer")}
            >
              专业审计
            </button>
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? "退出全屏" : "展开全屏检视"}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button type="button" className="icon-btn" onClick={onClose} title="关闭侧栏">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Sub-navigation (MiiMiao output-navigation style) */}
      <div className="output-nav">
        <button
          type="button"
          className={`output-nav-btn ${tab === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          <LayoutGrid size={14} />
          概览与核对
        </button>
        {bomReport && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "bom" ? "active" : ""}`}
            onClick={() => setTab("bom")}
          >
            <GitCompareArrows size={14} />
            BOM 变更 ({bomReport.items.length})
          </button>
        )}
        {l2Payload && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "circuit" ? "active" : ""}`}
            onClick={() => setTab("circuit")}
          >
            <Calculator size={14} />
            分压公式 & 引脚
          </button>
        )}
        {mdArtifact && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "report" ? "active" : ""}`}
            onClick={() => {
              onSelectArtifact(mdArtifact);
              setTab("report");
            }}
          >
            <FileCode2 size={14} />
            ECO 变更单
          </button>
        )}
      </div>

      {/* Panel Body */}
      <div className="doc-body">
        {tab === "overview" && (
          <>
            {/* KPI Summary Cards */}
            {bomReport && (
              <div className="kpi-mini-grid">
                <div className="kpi-mini">
                  <div className="kpi-mini-label">立创基础库占比</div>
                  <div className="kpi-mini-val mono">
                    {bomReport.summary.currentBasicRatePct}% →{" "}
                    {bomReport.summary.projectedBasicRatePct}%
                  </div>
                </div>
                <div className="kpi-mini">
                  <div className="kpi-mini-label">预计省 SMT 换料费</div>
                  <div className="kpi-mini-val mono" style={{ color: "var(--ok)" }}>
                    ¥{bomReport.summary.estimatedFeederFeeSavedCny}
                  </div>
                </div>
              </div>
            )}

            {/* Multi-Variant Comparison if Case 03 */}
            {mvPayload && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {mvPayload.variants.map((v) => (
                  <div key={v.id} className="panel">
                    <div className="panel-header">
                      <h4 className="panel-title">{v.title}</h4>
                      <span className="badge badge-ok mono">{v.basicRate}</span>
                    </div>
                    <div className="panel-body">
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                        <span className="pill mono">{v.u1}</span>
                        <span className="pill mono">
                          三端 {v.threeWay.schCount}/{v.threeWay.pcbCount}/{v.threeWay.bomCount}
                        </span>
                        <span className="pill mono">漂移 {v.lockAudit.maxDriftMil} mil</span>
                      </div>
                      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--ink-2)" }}>
                        {v.notes.map((n, i) => (
                          <li key={i}>{n}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Formula quick card or Guardrail Block card if L2 */}
            {l2Payload?.plan.dividerSolution ? (
              <div className="formula-box">
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5 }}>
                  <span>
                    确定性基础库分压验算 ({l2Payload.input.circuitMaxVinV}V →{" "}
                    {l2Payload.input.circuitTargetVoutV}V)
                  </span>
                  <span className="badge badge-ok mono">
                    误差 {l2Payload.plan.dividerSolution.relativeErrorPct.toFixed(4)}%
                  </span>
                </div>
                <div className="formula-eq">
                  Vout = {l2Payload.plan.dividerSolution.vrefV}V × (1 +{" "}
                  {(l2Payload.plan.dividerSolution.rTopOhm / 1000).toFixed(1)}kΩ /{" "}
                  {(l2Payload.plan.dividerSolution.rBottomOhm / 1000).toFixed(1)}kΩ) ={" "}
                  {l2Payload.plan.dividerSolution.actualVoutV}V
                </div>
                <div className="mono" style={{ fontSize: 12, color: "#d4d4d8" }}>
                  {l2Payload.plan.fbTopDesignator}: {l2Payload.plan.dividerSolution.rTopLcscId} ·{" "}
                  {l2Payload.plan.fbBottomDesignator}: {l2Payload.plan.dividerSolution.rBottomLcscId}
                </div>
              </div>
            ) : l2Payload && !l2Payload.plan.approved ? (
              <div
                className="panel"
                style={{ borderColor: "var(--danger-border)", background: "var(--danger-soft)" }}
              >
                <div className="panel-body" style={{ color: "var(--danger)", fontSize: 12.5 }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>
                    🛡️ 当前工况 ({l2Payload.input.circuitMaxVinV}V / +
                    {l2Payload.input.requiredTempMaxC ?? 85}℃) 已触发安全门禁拒改
                  </div>
                  <div>{l2Payload.plan.safetyViolations.join("；")}</div>
                </div>
              </div>
            ) : null}

            {/* Independent Audit Receipt Detail */}
            {latestRun?.auditReceipt && (
              <div className="panel">
                <div className="panel-header">
                  <h4 className="panel-title">
                    <ShieldCheck size={14} color="var(--ok)" />
                    {latestRun.auditReceipt.contract} 独立审核证据
                  </h4>
                  <span className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                    SHA {latestRun.auditReceipt.boundProjectSha256.slice(0, 12)}
                  </span>
                </div>
                <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {latestRun.auditReceipt.checks.map((c) => (
                    <div key={c.id} style={{ fontSize: 12.5 }}>
                      <div style={{ fontWeight: 600 }}>
                        {c.status === "passed" ? "✓ " : "✕ "}
                        {c.title}
                      </div>
                      <div style={{ color: "var(--ink-3)", fontSize: 12 }}>
                        {c.findings.join("；")}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Registered Artifact File List */}
            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">本会话不可变产物快照</h4>
              </div>
              <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {artifacts.map((a) => (
                  <button
                    key={a.artifact_id}
                    type="button"
                    className="task-row"
                    style={{
                      background:
                        selectedArtifact?.artifact_id === a.artifact_id ? "#f2f2f2" : "transparent",
                    }}
                    onClick={() => {
                      onSelectArtifact(a);
                      if (a.kind === "bom_diff") setTab("bom");
                      else if (a.kind === "l2_circuit") setTab("circuit");
                      else if (a.kind === "markdown_report") setTab("report");
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{a.title}</div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                        {a.filename} · sha256:{a.sha256.slice(0, 10)}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {tab === "bom" && bomReport && (
          <BomAuditTable report={bomReport} compact={viewMode === "maker"} />
        )}

        {tab === "circuit" && l2Payload && (
          <>
            {l2Payload.plan.dividerSolution ? (
              <div className="formula-box">
                <div className="formula-eq">
                  Vout = Vref × (1 + R1 / R2) = {l2Payload.plan.dividerSolution.actualVoutV}V (误差{" "}
                  {l2Payload.plan.dividerSolution.relativeErrorPct.toFixed(4)}%)
                </div>
                <div className="mono" style={{ fontSize: 12 }}>
                  R1 ({l2Payload.plan.fbTopDesignator}) ={" "}
                  {(l2Payload.plan.dividerSolution.rTopOhm / 1000).toFixed(1)}kΩ (
                  {l2Payload.plan.dividerSolution.rTopLcscId}) | R2 (
                  {l2Payload.plan.fbBottomDesignator}) ={" "}
                  {(l2Payload.plan.dividerSolution.rBottomOhm / 1000).toFixed(1)}kΩ (
                  {l2Payload.plan.dividerSolution.rBottomLcscId})
                </div>
              </div>
            ) : (
              <div className="panel">
                <div className="panel-body" style={{ color: "var(--danger)", fontWeight: 600 }}>
                  门禁阻断：{l2Payload.plan.safetyViolations.join("；")}
                </div>
              </div>
            )}

            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">
                  非 Pin-to-Pin 引脚映射 ({l2Payload.input.oldChip.partName} →{" "}
                  {l2Payload.input.candidateChip.partName})
                </h4>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>新芯片引脚</th>
                      <th>引脚名</th>
                      <th>连接原理图网络</th>
                    </tr>
                  </thead>
                  <tbody>
                    {l2Payload.input.candidateChip.pins.map((p) => (
                      <tr key={p.pinNumber}>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          Pin {p.pinNumber}
                        </td>
                        <td className="mono">{p.pinName}</td>
                        <td className="mono">
                          <span className="badge badge-brand">
                            {l2Payload.plan.newPinNetMap[p.pinNumber] ?? "NC"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {tab === "report" && mdArtifact && (
          <pre className="code-block">
            {typeof mdArtifact.payload === "string"
              ? mdArtifact.payload
              : JSON.stringify(mdArtifact.payload, null, 2)}
          </pre>
        )}
      </div>
    </aside>
  );
}
