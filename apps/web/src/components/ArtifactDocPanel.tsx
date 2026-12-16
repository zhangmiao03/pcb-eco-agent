import { useEffect, useRef, useState } from "react";
import { apiUrl } from "../apiBase";
import {
  ArrowLeft,
  Box,
  Calculator,
  Crosshair,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  FileCode2,
  GitCompareArrows,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PackageCheck,
  ShieldCheck,
  X,
} from "lucide-react";
import { BomAuditTable } from "./BomAuditTable";
import type {
  BomDiagnosticReport,
  DfmAuditReport,
  HarnessArtifact,
  HarnessRun,
  L2Plan,
  L2Spec,
  SmtPackArtifactPayload,
  ViewMode,
  VisualAuditArtifactPayload,
} from "../types";

interface Props {
  open: boolean;
  artifacts: HarnessArtifact[];
  selectedArtifact?: HarnessArtifact;
  latestRun?: HarnessRun;
  viewMode: ViewMode;
  compactEmbed?: boolean;
  onViewModeChange: (mode: ViewMode) => void;
  onSelectArtifact: (art: HarnessArtifact) => void;
  onClose: () => void;
  liveEdaConnected?: boolean;
  highlightMessage?: string | null;
  highlighting?: boolean;
  exportingSmt?: boolean;
  onExportSmtPack?: () => void;
  onHighlightDesignators?: (
    items: Array<{ designator: string; level: "error" | "warn" | "info" | "converged" | "l2" }>,
    canvas?: "schematic" | "pcb",
  ) => void;
  onClearHighlights?: () => void;
  onLocateDesignator?: (designator: string) => void;
  onTriggerJlcOrder?: (mode: "smt" | "components" | "pcb") => void;
  orderingJlc?: boolean;
  onCaptureRayTracer?: () => void;
  raytracing?: boolean;
  raytracePreview?: {
    available: boolean;
    dataUrl?: string;
    reason?: string;
    capturedAt?: string;
  } | null;
}

type PanelTab = "overview" | "bom" | "dfm" | "circuit" | "visual" | "smt" | "report";

function formatReportInline(raw: string) {
  const normalized = raw.replace(/\$([^$]+)\$/g, (_, eq: string) =>
    eq.replace(/\\text\{([^}]*)\}/g, "$1").replace(/V_\{ref\}/g, "Vref"),
  );
  const tokens = normalized.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={idx}>{tok.slice(2, -2).replace(/`/g, "")}</strong>;
    }
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return <code key={idx}>{tok.slice(1, -1)}</code>;
    }
    return <span key={idx}>{tok}</span>;
  });
}

function ReportMarkdownView({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: Array<{ kind: "table"; headers: string[]; rows: string[][] } | { kind: "line"; text: string }> = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
      const headers = trimmed
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(
          lines[i]
            .trim()
            .split("|")
            .slice(1, -1)
            .map((c) => c.trim()),
        );
        i++;
      }
      blocks.push({ kind: "table", headers, rows });
      continue;
    }
    blocks.push({ kind: "line", text: trimmed });
    i++;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, lineHeight: 1.65 }}>
      {blocks.map((blk, idx) => {
        if (blk.kind === "table") {
          return (
            <div key={idx} className="table-wrap" style={{ margin: "4px 0" }}>
              <table>
                <thead>
                  <tr>
                    {blk.headers.map((h, hIdx) => (
                      <th key={hIdx}>{formatReportInline(h)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blk.rows.map((r, rIdx) => (
                    <tr key={rIdx}>
                      {r.map((cell, cIdx) => (
                        <td key={cIdx}>{formatReportInline(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        const t = blk.text;
        if (!t) return <div key={idx} style={{ height: 4 }} />;
        if (t.startsWith("# ")) {
          return (
            <h3 key={idx} style={{ fontSize: 15.5, fontWeight: 700, margin: "4px 0" }}>
              {formatReportInline(t.slice(2))}
            </h3>
          );
        }
        if (t.startsWith("## ")) {
          return (
            <h4 key={idx} style={{ fontSize: 14, fontWeight: 650, margin: "8px 0 2px" }}>
              {formatReportInline(t.slice(3))}
            </h4>
          );
        }
        if (t.startsWith("- ")) {
          return (
            <div key={idx} style={{ display: "flex", gap: 8 }}>
              <span style={{ color: "var(--ink-3)" }}>•</span>
              <div style={{ flex: 1 }}>{formatReportInline(t.slice(2))}</div>
            </div>
          );
        }
        return <div key={idx}>{formatReportInline(t)}</div>;
      })}
    </div>
  );
}

export function ArtifactDocPanel({
  open,
  artifacts,
  selectedArtifact,
  latestRun,
  viewMode,
  compactEmbed = false,
  onViewModeChange,
  onSelectArtifact,
  onClose,
  liveEdaConnected,
  highlightMessage,
  highlighting,
  exportingSmt,
  onExportSmtPack,
  onHighlightDesignators,
  onClearHighlights,
  onLocateDesignator,
  onTriggerJlcOrder,
  orderingJlc,
  onCaptureRayTracer,
  raytracing,
  raytracePreview,
}: Props) {
  const [width, setWidth] = useState<number>(500);
  const [fullscreen, setFullscreen] = useState(false);
  const [tab, setTab] = useState<PanelTab>("overview");
  const [showRawReport, setShowRawReport] = useState(false);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);

  useEffect(() => {
    if (selectedArtifact?.kind === "smt_pack") {
      setTab("smt");
    } else if (selectedArtifact?.kind === "dfm_audit") {
      setTab("dfm");
    }
  }, [selectedArtifact?.artifact_id, selectedArtifact?.kind]);

  if (!open) return null;

  const latestReversed = [...artifacts].reverse();
  const bomArtifact =
    (selectedArtifact?.kind === "bom_diff" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "bom_diff");
  const dfmArtifact =
    (selectedArtifact?.kind === "dfm_audit" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "dfm_audit");
  const l2Artifact =
    (selectedArtifact?.kind === "l2_circuit" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "l2_circuit");
  const mvArtifact =
    (selectedArtifact?.kind === "multi_variant" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "multi_variant");
  const visualArtifact =
    (selectedArtifact?.kind === "visual_audit" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "visual_audit");
  const smtArtifact =
    (selectedArtifact?.kind === "smt_pack" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "smt_pack");
  const mdArtifact =
    (selectedArtifact?.kind === "markdown_report" ? selectedArtifact : undefined) ??
    latestReversed.find((a) => a.kind === "markdown_report");

  const bomReport = bomArtifact?.payload as BomDiagnosticReport | undefined;
  const dfmReport = dfmArtifact?.payload as DfmAuditReport | undefined;
  const dfmAlertCount = dfmReport
    ? dfmReport.summary.blockerCount + dfmReport.summary.costAdderCount
    : 0;
  const dfmHighlightItems = (dfmReport?.findings ?? []).flatMap((f) =>
    f.affectedItems
      .map((raw) => raw.replace(/\([^)]*\)$/, "").trim())
      .filter((d) => /^[A-Z]+\d+/i.test(d))
      .map((designator) => ({
        designator,
        level: (f.severity === "blocker" ? "error" : "warn") as "error" | "warn",
      })),
  );
  const hasRealBom = Boolean(bomReport && bomReport.summary.totalBomParts > 0);
  const l2Payload = l2Artifact?.payload as { input: L2Spec; plan: L2Plan } | undefined;
  const visualPayload = visualArtifact?.payload as VisualAuditArtifactPayload | undefined;
  const smtPayload = smtArtifact?.payload as SmtPackArtifactPayload | undefined;
  const flaggedBomItems = (bomReport?.items ?? [])
    .filter((i) => i.action !== "KEEP_BASIC")
    .map((i) => ({
      designator: i.designator,
      level: (i.marginViolations.length > 0 || i.action === "MANUAL_REVIEW"
        ? "error"
        : i.action === "L1_BASIC_CONVERGE"
          ? "converged"
          : i.action === "L2_CROSS_MODEL_ECO"
            ? "l2"
            : "warn") as "error" | "warn" | "info" | "converged" | "l2",
    }));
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
      className={`doc-panel ${fullscreen || compactEmbed ? "fullscreen" : ""}`}
      style={{ width: fullscreen || compactEmbed ? undefined : `${width}px` }}
      aria-label="工程产物与审计侧栏"
    >
      {!fullscreen && !compactEmbed && (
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
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          {compactEmbed && (
            <button
              type="button"
              className="c-chip"
              style={{ height: 26, padding: "0 8px", fontSize: 11.5 }}
              onClick={onClose}
            >
              <ArrowLeft size={12} />
              返回对话
            </button>
          )}
          <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            工程产物 ({artifacts.length})
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div className="dual-pill" title="切换极简视图与工程师专业审计视图">
            <button
              type="button"
              className={viewMode === "maker" ? "active" : ""}
              onClick={() => onViewModeChange("maker")}
            >
              极简视图
            </button>
            <button
              type="button"
              className={viewMode === "engineer" ? "active" : ""}
              onClick={() => onViewModeChange("engineer")}
            >
              专业审计
            </button>
          </div>

          {!compactEmbed && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setFullscreen((v) => !v)}
              title={fullscreen ? "退出全屏" : "展开全屏检视"}
            >
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} title="关闭侧栏">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="output-nav">
        <button
          type="button"
          className={`output-nav-btn ${tab === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          <LayoutGrid size={14} />
          概览与核对
        </button>
        {hasRealBom && bomReport && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "bom" ? "active" : ""}`}
            onClick={() => setTab("bom")}
          >
            <GitCompareArrows size={14} />
            BOM 变更 ({bomReport.items.length})
          </button>
        )}
        {dfmReport && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "dfm" ? "active" : ""}`}
            onClick={() => setTab("dfm")}
          >
            <Layers size={14} />
            DFM 审板{dfmAlertCount > 0 ? ` (${dfmAlertCount})` : ""}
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
        {visualPayload && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "visual" ? "active" : ""}`}
            onClick={() => setTab("visual")}
          >
            <Eye size={14} />
            画布与视觉
          </button>
        )}
        {smtPayload && (
          <button
            type="button"
            className={`output-nav-btn ${tab === "smt" ? "active" : ""}`}
            onClick={() => setTab("smt")}
          >
            <PackageCheck size={14} />
            投产下单包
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
            {/* KPI Summary Cards (hidden on empty canvas) */}
            {hasRealBom && bomReport && (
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

            {/* One-Click JLCPCB / SMT Manufacturing Pack Exporter Action (only when parts exist) */}
            {onExportSmtPack && (hasRealBom || Boolean(smtPayload)) && (
              <div
                className="panel"
                style={{
                  background: "#f8fafc",
                  borderColor: "var(--border)",
                }}
              >
                <div
                  className="panel-body"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    padding: "10px 12px",
                  }}
                >
                  <div style={{ fontSize: 12, color: "var(--ink-2)" }}>
                    <strong>打通下单最后一公里</strong> · 一键导出嘉立创原生 BOM / CPL / Gerber 与新手 FR-4 参数卡
                  </div>
                  <button
                    type="button"
                    className="plan-btn plan-btn-primary"
                    style={{ fontSize: 12, padding: "6px 12px", display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}
                    disabled={exportingSmt}
                    onClick={onExportSmtPack}
                  >
                    <PackageCheck size={14} />
                    {exportingSmt ? "正在导出制造文件..." : "一键生成嘉立创 SMT 投产下单包"}
                  </button>
                  {highlightMessage && (
                    <div style={{ width: "100%", fontSize: 11.5, color: "var(--ink-2)" }}>
                      {highlightMessage}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* DFM Summary Card */}
            {dfmReport && (
              <div className="panel">
                <div className="panel-header">
                  <h4 className="panel-title">
                    <Layers size={14} />
                    嘉立创 DFM 工艺审板 ({dfmReport.pcbName})
                  </h4>
                  <span
                    className={`badge mono ${
                      dfmReport.overallStatus === "BLOCKED"
                        ? "badge-danger"
                        : dfmReport.overallStatus === "COST_WARNING"
                          ? "badge-warn"
                          : "badge-ok"
                    }`}
                  >
                    {dfmReport.overallStatus === "BLOCKED"
                      ? `${dfmReport.summary.blockerCount} 项阻断`
                      : dfmReport.overallStatus === "COST_WARNING"
                        ? `加价预警 ¥${dfmReport.summary.estimatedExtraFeeCny}`
                        : "PASS"}
                  </span>
                </div>
                <div
                  className="panel-body"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ color: "var(--ink-2)" }}>
                    {dfmReport.summary.copperLayerCount} 层 · {dfmReport.summary.boardSizeMm ?? "未识别"} mm · 板厚{" "}
                    {dfmReport.summary.boardThicknessMm ?? 1.6}mm · Top {dfmReport.summary.topPartsCount}/Bot{" "}
                    {dfmReport.summary.bottomPartsCount} · 最小线宽 {dfmReport.summary.minTraceMil ?? "—"}mil · 最小焊环{" "}
                    {dfmReport.summary.minAnnularRingMm ?? "—"}mm
                  </div>
                  <button
                    type="button"
                    className="plan-btn"
                    style={{ fontSize: 11.5, padding: "4px 10px" }}
                    onClick={() => setTab("dfm")}
                  >
                    查看 DFM 详情 ›
                  </button>
                </div>
              </div>
            )}

            {/* 3D RayTracer PCB Preview Card */}
            {liveEdaConnected && onCaptureRayTracer && (
              <div className="panel" style={{ background: "#fafafa" }}>
                <div className="panel-header">
                  <h4 className="panel-title">
                    <Box size={14} />
                    3D 光追实体对照预览
                  </h4>
                  <button
                    type="button"
                    className="plan-btn"
                    style={{ fontSize: 11.5, padding: "4px 10px" }}
                    disabled={raytracing}
                    onClick={onCaptureRayTracer}
                  >
                    {raytracing ? "渲染截取中..." : raytracePreview?.dataUrl ? "重新截取 3D 实体" : "导出 3D 光追实体图"}
                  </button>
                </div>
                {raytracePreview?.dataUrl ? (
                  <div className="panel-body">
                    <img
                      src={raytracePreview.dataUrl}
                      alt="嘉立创 PCB 3D 光追预览"
                      style={{
                        width: "100%",
                        borderRadius: 8,
                        border: "1px solid var(--border-light)",
                        display: "block",
                      }}
                    />
                  </div>
                ) : raytracePreview && !raytracePreview.available ? (
                  <div className="panel-body" style={{ fontSize: 12, color: "var(--warn)" }}>
                    {raytracePreview.reason ?? "当前 3D 光追首帧未就绪，请先打开 PCB 3D 预览后再导出。"}
                  </div>
                ) : null}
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
                    {viewMode === "engineer"
                      ? `${latestRun.auditReceipt.contract} 独立审核证据`
                      : "交付核对结论"}
                  </h4>
                  {viewMode === "engineer" && (
                    <span className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                      SHA {latestRun.auditReceipt.boundProjectSha256.slice(0, 12)}
                    </span>
                  )}
                </div>
                <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {latestRun.auditReceipt.checks.map((c) => {
                    const joined = c.findings.join("；");
                    const isLong = viewMode === "maker" && joined.length > 110;
                    return (
                      <div key={c.id} style={{ fontSize: 12.5 }}>
                        <div style={{ fontWeight: 600 }}>
                          {c.status === "passed" ? "✓ " : "✕ "}
                          {c.title}
                        </div>
                        <div style={{ color: "var(--ink-3)", fontSize: 12 }}>
                          {isLong ? `${joined.slice(0, 110)}…` : joined}
                          {isLong && visualPayload && (
                            <button
                              type="button"
                              style={{
                                border: 0,
                                background: "transparent",
                                color: "#2563eb",
                                fontSize: 11.5,
                                cursor: "pointer",
                                padding: "0 4px",
                              }}
                              onClick={() => setTab("visual")}
                            >
                              查看画布与视觉详情 ›
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Registered Artifact File List (Engineer view only to avoid repeating left panel cards) */}
            {viewMode === "engineer" && (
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
                        else if (a.kind === "dfm_audit") setTab("dfm");
                        else if (a.kind === "l2_circuit") setTab("circuit");
                        else if (a.kind === "visual_audit") setTab("visual");
                        else if (a.kind === "smt_pack") setTab("smt");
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
            )}
          </>
        )}

        {tab === "bom" && bomReport && (
          <>
            {liveEdaConnected && onHighlightDesignators && (
              <div
                className="panel"
                style={{
                  marginBottom: 10,
                  background: "#f8fafc",
                  borderColor: "var(--border)",
                }}
              >
                <div
                  className="panel-body"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    padding: "10px 12px",
                  }}
                >
                  <div style={{ fontSize: 12, color: "var(--ink-2)" }}>
                    <strong>实时画布联动</strong> · 可将 {flaggedBomItems.length} 颗待优化/风险位号直接标在嘉立创EDA画布上
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="plan-btn plan-btn-primary"
                      style={{ fontSize: 11.5, padding: "5px 10px", display: "inline-flex", alignItems: "center", gap: 5 }}
                      disabled={highlighting || flaggedBomItems.length === 0}
                      onClick={() => onHighlightDesignators(flaggedBomItems, "schematic")}
                    >
                      <Crosshair size={12} />
                      {highlighting ? "标注中..." : "分色标注差异到嘉立创画布"}
                    </button>
                    {onClearHighlights && (
                      <button
                        type="button"
                        className="plan-btn"
                        style={{ fontSize: 11.5, padding: "5px 9px", display: "inline-flex", alignItems: "center", gap: 4 }}
                        disabled={highlighting}
                        onClick={onClearHighlights}
                      >
                        <Eraser size={12} />
                        清除标记
                      </button>
                    )}
                  </div>
                  {highlightMessage && (
                    <div style={{ width: "100%", fontSize: 11.5, color: "var(--ink-2)" }}>
                      {highlightMessage}
                    </div>
                  )}
                </div>
              </div>
            )}
            <BomAuditTable
              report={bomReport}
              compact={viewMode === "maker"}
              liveEdaConnected={liveEdaConnected}
              onLocateDesignator={onLocateDesignator}
              onTriggerJlcOrder={onTriggerJlcOrder}
              orderingJlc={orderingJlc}
            />
          </>
        )}

        {tab === "dfm" && dfmReport && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="kpi-mini-grid">
              <div className="kpi-mini">
                <div className="kpi-mini-label">板层与厚度</div>
                <div className="kpi-mini-val mono">
                  {dfmReport.summary.copperLayerCount} 层 · {dfmReport.summary.boardThicknessMm ?? 1.6} mm
                </div>
              </div>
              <div className="kpi-mini">
                <div className="kpi-mini-label">板框尺寸</div>
                <div className="kpi-mini-val mono">
                  {dfmReport.summary.boardSizeMm ? `${dfmReport.summary.boardSizeMm} mm` : "未检测到闭合板框"}
                </div>
              </div>
              <div className="kpi-mini">
                <div className="kpi-mini-label">贴片面别分布</div>
                <div className="kpi-mini-val mono">
                  Top {dfmReport.summary.topPartsCount} / Bot {dfmReport.summary.bottomPartsCount}
                </div>
              </div>
              <div className="kpi-mini">
                <div className="kpi-mini-label">线宽 / 过孔 / 焊环</div>
                <div className="kpi-mini-val mono" style={{ fontSize: 13 }}>
                  {dfmReport.summary.minTraceMil ?? "—"}mil · 孔{dfmReport.summary.minViaDrillMm ?? "—"}mm · 环
                  {dfmReport.summary.minAnnularRingMm ?? "—"}mm
                </div>
              </div>
            </div>

            {liveEdaConnected && onHighlightDesignators && dfmHighlightItems.length > 0 && (
              <div className="panel" style={{ background: "#f8fafc", borderColor: "var(--border)" }}>
                <div
                  className="panel-body"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    padding: "10px 12px",
                  }}
                >
                  <div style={{ fontSize: 12, color: "var(--ink-2)" }}>
                    <strong>DFM 风险位号定位</strong> · 共检出 {dfmHighlightItems.length} 处位号需重点核查
                  </div>
                  <button
                    type="button"
                    className="plan-btn plan-btn-primary"
                    style={{ fontSize: 11.5, padding: "5px 10px", display: "inline-flex", alignItems: "center", gap: 5 }}
                    disabled={highlighting}
                    onClick={() => onHighlightDesignators(dfmHighlightItems, "pcb")}
                  >
                    <Crosshair size={12} />
                    {highlighting ? "标注中..." : "在嘉立创 PCB 画布高亮风险位号"}
                  </button>
                </div>
              </div>
            )}

            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">
                  <Layers size={14} />
                  嘉立创工艺规则核对 ({dfmReport.findings.length})
                </h4>
                <span
                  className={`badge mono ${
                    dfmReport.overallStatus === "BLOCKED"
                      ? "badge-danger"
                      : dfmReport.overallStatus === "COST_WARNING"
                        ? "badge-warn"
                        : "badge-ok"
                  }`}
                >
                  {dfmReport.overallStatus}
                  {dfmReport.summary.estimatedExtraFeeCny > 0
                    ? ` · 预计加价 ¥${dfmReport.summary.estimatedExtraFeeCny}`
                    : ""}
                </span>
              </div>
              {dfmReport.findings.length === 0 ? (
                <div className="panel-body" style={{ fontSize: 12.5, color: "var(--ok)" }}>
                  ✅ 所有实测几何与叠层参数均满足嘉立创常规经济工艺，无打回或额外加价风险。
                </div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>级别</th>
                        <th>工艺检查项</th>
                        <th>实测值</th>
                        <th>嘉立创标准</th>
                        <th>建议措施 / 受影响位号</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dfmReport.findings.map((f) => (
                        <tr key={f.ruleId}>
                          <td style={{ whiteSpace: "nowrap" }}>
                            <span
                              className={`badge ${
                                f.severity === "blocker"
                                  ? "badge-danger"
                                  : f.severity === "cost_adder"
                                    ? "badge-warn"
                                    : "badge-muted"
                              }`}
                            >
                              {f.severity === "blocker"
                                ? "阻断"
                                : f.severity === "cost_adder"
                                  ? `加价${f.estimatedSurchargeCny ? ` +¥${f.estimatedSurchargeCny}` : ""}`
                                  : "提示"}
                            </span>
                          </td>
                          <td style={{ fontWeight: 600 }}>{f.title}</td>
                          <td className="mono" style={{ whiteSpace: "nowrap" }}>{f.measured}</td>
                          <td className="mono" style={{ whiteSpace: "nowrap" }}>{f.limit}</td>
                          <td style={{ fontSize: 12, color: "var(--ink-2)" }}>
                            <div>{f.suggestion}</div>
                            {f.affectedItems.length > 0 && (
                              <div className="mono" style={{ marginTop: 4, fontSize: 11, color: "var(--ink-3)" }}>
                                涉及：{f.affectedItems.join(", ")}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === "visual" && visualPayload && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">
                  <Eye size={14} />
                  嘉立创EDA实时画布快照 · {visualPayload.friendlyName} ({visualPayload.pageName})
                </h4>
                <span className="badge badge-muted mono">
                  {visualPayload.docType.toUpperCase()} · {(visualPayload.byteLength / 1024).toFixed(1)} KB
                </span>
              </div>
              <div className="panel-body">
                <img
                  src={visualPayload.dataUrl}
                  alt={`${visualPayload.friendlyName} ${visualPayload.pageName}`}
                  style={{
                    width: "100%",
                    borderRadius: 8,
                    border: "1px solid var(--border-light)",
                    background: "#ffffff",
                    display: "block",
                  }}
                />
              </div>
            </div>

            {visualPayload.visualAudit ? (
              <div className="panel">
                <div className="panel-header">
                  <h4 className="panel-title">
                    多模态视觉审计 ({visualPayload.visualAudit.modelUsed})
                  </h4>
                  {visualPayload.visualAudit.usage?.totalTokens ? (
                    <span className="badge badge-ok mono">
                      {visualPayload.visualAudit.usage.totalTokens} tok
                    </span>
                  ) : null}
                </div>
                <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
                  <div style={{ fontWeight: 600 }}>{visualPayload.visualAudit.summary}</div>
                  <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ink-2)", display: "flex", flexDirection: "column", gap: 4 }}>
                    {visualPayload.visualAudit.findings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : visualPayload.visualAuditError ? (
              <div className="panel">
                <div className="panel-body" style={{ fontSize: 12, color: "var(--warn)" }}>
                  视觉模型审计暂不可用：{visualPayload.visualAuditError}
                </div>
              </div>
            ) : null}
          </div>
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

        {tab === "smt" && smtPayload && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {/* 1. One-Click Direct Order Transfer URLs */}
            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">
                  <PackageCheck size={14} color="var(--ok)" />
                  一键直达嘉立创下单区 · {smtPayload.projectName}
                </h4>
                <span className="badge badge-ok mono">{smtPayload.files.length} 文件就绪</span>
              </div>
              <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {smtPayload.orderUrls.pcbOrderUrl && (
                    <a
                      href={smtPayload.orderUrls.pcbOrderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="plan-btn plan-btn-primary"
                      style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}
                    >
                      <ExternalLink size={13} />
                      直达嘉立创 PCB 下单页
                    </a>
                  )}
                  {smtPayload.orderUrls.smtOrderUrl && (
                    <a
                      href={smtPayload.orderUrls.smtOrderUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="plan-btn"
                      style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}
                    >
                      <ExternalLink size={13} />
                      直达嘉立创 SMT 贴片页
                    </a>
                  )}
                  {smtPayload.orderUrls.lcscBomUrl && (
                    <a
                      href={smtPayload.orderUrls.lcscBomUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="plan-btn"
                      style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}
                    >
                      <ExternalLink size={13} />
                      直达立创商城 BOM 配单
                    </a>
                  )}
                </div>
                {!smtPayload.orderUrls.pcbOrderUrl &&
                  !smtPayload.orderUrls.smtOrderUrl &&
                  !smtPayload.orderUrls.lcscBomUrl && (
                    <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                      当前为离线环境或空板工程，未生成在线预传下单 URL；可直接下载下方生产制造包手动上传。
                    </div>
                  )}
              </div>
            </div>

            {/* 2. Downloadable Gerber / BOM / CPL / Guide Files */}
            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">生产制造文件下载（原生格式无损导出）</h4>
              </div>
              <div className="panel-body" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {smtPayload.files.map((f) => (
                  <a
                    key={f.filename}
                    href={apiUrl(f.downloadUrl)}
                    download={f.filename}
                    className="task-row"
                    style={{
                      textDecoration: "none",
                      color: "inherit",
                      border: "1px solid var(--border-light)",
                      borderRadius: 10,
                      padding: "8px 10px",
                    }}
                  >
                    <Download size={14} color="var(--ink-2)" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="mono" style={{ fontWeight: 600, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {f.filename}
                      </div>
                      <div className="mono" style={{ fontSize: 10.5, color: "var(--ink-3)" }}>
                        {(f.byteLength / 1024).toFixed(1)} KB · sha256:{f.sha256.slice(0, 8)}
                      </div>
                    </div>
                  </a>
                ))}
              </div>
            </div>

            {/* 3. Beginner Parameter Recommendation Card */}
            <div className="panel">
              <div className="panel-header">
                <h4 className="panel-title">新手零门槛嘉立创下单参数推荐卡</h4>
                <span className="badge badge-brand mono">
                  基础库 {smtPayload.guide.costSummary.basicRatePct}% · 省 ¥{smtPayload.guide.costSummary.estimatedSavedFeederFeeCny}
                </span>
              </div>
              <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {smtPayload.guide.recommendedPcbParams.map((p) => (
                    <div
                      key={p.label}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: "#f8fafc",
                        border: "1px solid var(--border-light)",
                      }}
                    >
                      <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{p.label}</div>
                      <div style={{ fontWeight: 600, fontSize: 12.5, margin: "2px 0" }}>{p.value}</div>
                      <div style={{ fontSize: 11, color: "var(--ink-3)" }}>{p.tip}</div>
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-2)" }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>下单前 3 步核对清单：</div>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 3 }}>
                    {smtPayload.guide.checklistSteps.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            {/* 4. BOM & CPL Live Preview Tables */}
            {smtPayload.bomPreviewRows.length > 1 && (
              <div className="panel">
                <div className="panel-header">
                  <h4 className="panel-title">
                    JLCPCB_BOM.csv 实测预览（前 {Math.min(8, smtPayload.bomPreviewRows.length - 1)} 行）
                  </h4>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        {smtPayload.bomPreviewRows[0].slice(0, 6).map((h, idx) => (
                          <th key={idx}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {smtPayload.bomPreviewRows.slice(1, 9).map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.slice(0, 6).map((cell, cIdx) => (
                            <td key={cIdx} className="mono" style={{ fontSize: 11.5 }}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {smtPayload.cplPreviewRows.length > 1 && (
              <div className="panel">
                <div className="panel-header">
                  <h4 className="panel-title">
                    JLCPCB_CPL.csv 贴片坐标预览（前 {Math.min(8, smtPayload.cplPreviewRows.length - 1)} 行）
                  </h4>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        {smtPayload.cplPreviewRows[0].slice(0, 6).map((h, idx) => (
                          <th key={idx}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {smtPayload.cplPreviewRows.slice(1, 9).map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.slice(0, 6).map((cell, cIdx) => (
                            <td key={cIdx} className="mono" style={{ fontSize: 11.5 }}>
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "report" && mdArtifact && (
          <div className="panel">
            <div className="panel-header">
              <h4 className="panel-title">{mdArtifact.title}</h4>
              {typeof mdArtifact.payload === "string" && viewMode === "engineer" && (
                <button
                  type="button"
                  className="c-chip"
                  style={{ height: 24, fontSize: 11, padding: "0 8px" }}
                  onClick={() => setShowRawReport((v) => !v)}
                >
                  {showRawReport ? "排版视图" : "原始文本"}
                </button>
              )}
            </div>
            <div className="panel-body">
              {typeof mdArtifact.payload === "string" && !showRawReport ? (
                <ReportMarkdownView text={mdArtifact.payload} />
              ) : (
                <pre className="code-block">
                  {typeof mdArtifact.payload === "string"
                    ? mdArtifact.payload
                    : JSON.stringify(mdArtifact.payload, null, 2)}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
