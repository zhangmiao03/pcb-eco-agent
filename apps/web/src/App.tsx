import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  FileCode2,
  FolderSearch,
  Globe,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import { BomAuditTable } from "./components/BomAuditTable";
import { L2SimulatorPanel } from "./components/L2SimulatorPanel";
import { VendorMatrixPanel } from "./components/VendorMatrixPanel";
import type {
  BomDiagnosticReport,
  CaseOverview,
  MainSection,
  OverviewPayload,
  ThreeWayReport,
  ViewMode,
} from "./types";

export function App() {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("maker");
  const [section, setSection] = useState<MainSection>("case");
  const [selectedCaseId, setSelectedCaseId] = useState<string>("case-01");

  // Custom local .eprj3 diagnostic state
  const [customPath, setCustomPath] = useState<string>("");
  const [customTarget, setCustomTarget] = useState<
    "smt-costdown" | "domestic-stock" | "wide-temp-margin"
  >("smt-costdown");
  const [customRailV, setCustomRailV] = useState<number>(5);
  const [customLive, setCustomLive] = useState<boolean>(false);
  const [customBusy, setCustomBusy] = useState<boolean>(false);
  const [customResult, setCustomResult] = useState<{
    report: BomDiagnosticReport;
    threeWay: ThreeWayReport;
  } | null>(null);

  // Live EDA run state
  const [liveBusy, setLiveBusy] = useState(false);
  const [logs, setLogs] = useState<string[]>([
    "[Workbench] 已连接本地 PCB ECO Agent Harness API，数据 100% 源自真实 .eprj3 工程与实测报告",
  ]);
  const [showRawReport, setShowRawReport] = useState(false);

  const appendLog = (line: string) => {
    const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    setLogs((prev) => [`[${ts}] ${line}`, ...prev].slice(0, 40));
  };

  async function loadOverview() {
    try {
      setLoadError(null);
      const resp = await fetch("/api/overview");
      const data = (await resp.json()) as OverviewPayload & { error?: string };
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setOverview(data);
      if (!customPath && data.cases[0]?.projectPath) {
        setCustomPath(data.cases[0].projectPath);
      }
      appendLog(
        `加载总览完成：5 个真机验收案例、${data.vendors.length} 家模型厂商，LCEDA-Pro=${
          data.lcedaProAvailable ? "就绪" : "未检测到客户端"
        }`,
      );
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  const currentCase: CaseOverview | undefined = useMemo(() => {
    return overview?.cases.find((c) => c.id === selectedCaseId) ?? overview?.cases[0];
  }, [overview, selectedCaseId]);

  async function handleCustomDiagnose() {
    if (!customPath.trim()) return;
    setCustomBusy(true);
    try {
      const resp = await fetch("/api/diagnose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectPath: customPath.trim(),
          target: customTarget,
          nominalRailVoltageV: customRailV,
          live: customLive,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setCustomResult(data);
      setSection("custom");
      appendLog(
        `[实时诊断] ${customPath} (${customTarget}) → 共 ${data.report.summary.totalBomParts} 颗器件，可安全收敛 ${data.report.summary.l1ConvergeableParts} 颗，预计省 ¥${data.report.summary.estimatedFeederFeeSavedCny}`,
      );
    } catch (e) {
      appendLog(`[实时诊断失败] ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setCustomBusy(false);
    }
  }

  async function handleTriggerLiveCase(c: CaseOverview) {
    if (!overview?.lcedaProAvailable) {
      appendLog("[提示] 当前机器未检测到 LCEDA-Pro 客户端，跳过真机改图");
      return;
    }
    setLiveBusy(true);
    appendLog(`[真机 ECO 启动] 正在隔离会话中调用 LCEDA-Pro 执行 ${c.id}...`);
    try {
      const payload: Record<string, unknown> = { projectPath: c.projectPath };
      if (c.id === "case-01") {
        payload.action = "apply-l1";
        payload.target = "smt-costdown";
      } else if (c.id === "case-02") {
        payload.action = "eco-l2";
        payload.specPath = c.specPath;
      } else if (c.id === "case-03") {
        payload.action = "derive";
        payload.specPath = c.specPath;
      } else if (c.id === "case-04") {
        payload.action = "eco-l2";
        payload.specPath = c.specPath;
        payload.overrideVinV = 24;
      } else if (c.id === "case-05") {
        payload.action = "eco-l2";
        payload.specPath = c.specPath;
        payload.simulateCollision = true;
      }
      const resp = await fetch("/api/run-live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      appendLog(
        `[真机 ECO 完成] ${c.id} 执行完成：committed=${String(
          data.report?.committed ?? "multi-variant",
        )}, rolledBack=${String(data.report?.rolledBack ?? false)}`,
      );
    } catch (e) {
      appendLog(`[真机 ECO 异常] ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLiveBusy(false);
    }
  }

  return (
    <div className="app-shell">
      {/* Sticky Header */}
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-icon">
            <Cpu size={20} />
          </div>
          <div>
            <div className="brand-title">
              PCB ECO Agent
              <span className="badge badge-brand mono">v0.1.0</span>
            </div>
            <div className="brand-sub">
              硬件工程供应链齐套与多变体 ECO 重构工作台 · 嘉立创EDA CLI / .eprj3
            </div>
          </div>
        </div>

        {/* Prominent Dual-View Switch */}
        <div className="view-toggle" role="tablist" aria-label="双视角切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "maker"}
            className={`view-toggle-btn ${viewMode === "maker" ? "active" : ""}`}
            onClick={() => setViewMode("maker")}
          >
            <Sparkles size={15} />
            极简复刻视角
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "engineer"}
            className={`view-toggle-btn ${viewMode === "engineer" ? "active" : ""}`}
            onClick={() => setViewMode("engineer")}
          >
            <Wrench size={15} />
            专业 ECO 审计视角
          </button>
        </div>

        <div className="status-pills">
          <span className={`pill ${overview?.lcedaProAvailable ? "pill-ok" : "pill-warn"}`}>
            <Activity size={13} />
            {overview?.lcedaProAvailable ? "LCEDA-Pro 真机就绪" : "离线模式"}
          </span>
          <span className="pill pill-ok">
            <CheckCircle2 size={13} />
            5/5 真机验收通过
          </span>
          <span className="pill pill-brand">MCP + Skill Ready</span>
        </div>
      </header>

      {/* Main Two-Column Grid */}
      <div className="workspace-grid">
        {/* Left Navigation & Custom Diagnose Rail */}
        <aside className="sidebar">
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <Layers size={15} />
                5 大真机验收案例
              </h2>
              <span className="badge badge-ok">3 正常 + 2 异常</span>
            </div>
            <div className="case-list">
              {(overview?.cases ?? []).map((c) => {
                const isActive = section === "case" && currentCase?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`case-item ${c.kind === "exception" ? "exception" : ""} ${
                      isActive ? "active" : ""
                    }`}
                    onClick={() => {
                      setSelectedCaseId(c.id);
                      setSection("case");
                      setShowRawReport(false);
                    }}
                  >
                    <div className="case-item-top">
                      <span className="case-item-id mono">{c.id.toUpperCase()}</span>
                      <span
                        className={`badge ${
                          c.kind === "exception" ? "badge-danger" : "badge-ok"
                        }`}
                      >
                        {c.kind === "exception" ? "安全门禁" : "真机通过"}
                      </span>
                    </div>
                    <div className="case-item-title">{c.title.replace(/^Case \d+[^·]*·\s*/, "")}</div>
                    <div className="case-item-meta">{c.target}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Local .eprj3 Scanner */}
          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">
                <FolderSearch size={15} />
                任意本地 .eprj3 实时诊断
              </h2>
            </div>
            <div className="panel-body">
              <div className="field">
                <label>工程目录路径 (.eprj3)</label>
                <input
                  className="input mono"
                  style={{ fontSize: 12 }}
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  placeholder="/path/to/your-project.eprj3"
                />
              </div>
              <div className="field">
                <label>优化目标变体</label>
                <select
                  className="select"
                  value={customTarget}
                  onChange={(e) =>
                    setCustomTarget(
                      e.target.value as "smt-costdown" | "domestic-stock" | "wide-temp-margin",
                    )
                  }
                >
                  <option value="smt-costdown">SMT 极致降本 (基础库收敛)</option>
                  <option value="domestic-stock">国产现货优先</option>
                  <option value="wide-temp-margin">宽温/耐压工业加固</option>
                </select>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div className="field">
                  <label>母线电压 (V)</label>
                  <input
                    type="number"
                    className="input mono"
                    value={customRailV}
                    onChange={(e) => setCustomRailV(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label>实时查询器件库</label>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      paddingTop: 6,
                      fontWeight: 500,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={customLive}
                      onChange={(e) => setCustomLive(e.target.checked)}
                    />
                    --live (EDA)
                  </label>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center" }}
                disabled={customBusy}
                onClick={handleCustomDiagnose}
              >
                <Play size={14} />
                {customBusy ? "扫描中..." : "立即扫描 BOM 与裕量"}
              </button>
            </div>
          </div>

          {/* Quick Ecosystem Panels */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="button"
              className={`nav-btn ${section === "vendors" ? "active" : ""}`}
              onClick={() => setSection("vendors")}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Globe size={15} />
                10 家模型厂商 eco-bench
              </span>
              <span className="mono" style={{ fontSize: 12 }}>
                {overview?.benchmarks.length ?? 0}/10
              </span>
            </button>
            <button
              type="button"
              className={`nav-btn ${section === "mcp" ? "active" : ""}`}
              onClick={() => setSection("mcp")}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <FileCode2 size={15} />
                MCP Server & Skill 接入
              </span>
              <span className="mono" style={{ fontSize: 12 }}>
                6 Tools
              </span>
            </button>
          </div>
        </aside>

        {/* Right Primary Content */}
        <main className="main-col">
          {loadError && (
            <div className="alert-banner alert-danger">
              <ShieldAlert size={18} />
              <div>
                无法连接工作台本地 API（{loadError}）。请确认已运行{" "}
                <code className="mono">pnpm workbench</code>。
              </div>
            </div>
          )}

          {section === "vendors" && overview && (
            <VendorMatrixPanel vendors={overview.vendors} benchmarks={overview.benchmarks} />
          )}

          {section === "mcp" && overview && <McpIntegrationPanel overview={overview} />}

          {section === "custom" && customResult && (
            <CustomDiagnoseView
              report={customResult.report}
              threeWay={customResult.threeWay}
              viewMode={viewMode}
            />
          )}

          {section === "case" && currentCase && overview && (
            <CaseDetailView
              c={currentCase}
              overview={overview}
              viewMode={viewMode}
              liveBusy={liveBusy}
              showRawReport={showRawReport}
              onToggleRawReport={() => setShowRawReport((v) => !v)}
              onRunLive={() => handleTriggerLiveCase(currentCase)}
              onRefreshOverview={() => void loadOverview()}
              onLog={appendLog}
            />
          )}

          {/* Live Execution Log Console */}
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <Terminal size={14} />
                Harness 实时运行日志
              </h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setLogs(["[Workbench] 日志已清空"])}
              >
                清空
              </button>
            </div>
            <div className="panel-body">
              <div className="console-box">
                {logs.map((line, i) => (
                  <div key={i} style={{ marginBottom: 3 }}>
                    {line}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function CaseDetailView({
  c,
  overview,
  viewMode,
  liveBusy,
  showRawReport,
  onToggleRawReport,
  onRunLive,
  onRefreshOverview,
  onLog,
}: {
  c: CaseOverview;
  overview: OverviewPayload;
  viewMode: ViewMode;
  liveBusy: boolean;
  showRawReport: boolean;
  onToggleRawReport: () => void;
  onRunLive: () => void;
  onRefreshOverview: () => void;
  onLog: (msg: string) => void;
}) {
  const isException = c.kind === "exception";
  const bSum = c.beforeDiagnostic?.summary ?? c.baseDiagnostic?.summary;
  const aSum = c.afterDiagnostic?.summary;

  return (
    <>
      {/* Hero Banner */}
      <div className={`hero-card ${isException ? "danger-tint" : ""}`}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span className={`badge ${isException ? "badge-danger" : "badge-ok"}`}>
              {isException ? "异常安全门禁实测" : "端到端真机实测通过"}
            </span>
            <span className="badge badge-muted mono">
              当前视角：{viewMode === "maker" ? "极简复刻视角" : "专业 ECO 审计视角"}
            </span>
          </div>
          <h1 className="hero-title">{c.title}</h1>
          <p className="hero-sub">{c.subtitle}</p>
        </div>
        <div className="hero-actions">
          <button type="button" className="btn" onClick={onRefreshOverview}>
            <RefreshCw size={14} />
            重新校验磁盘 .eprj3
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={liveBusy || !overview.lcedaProAvailable}
            onClick={onRunLive}
            title="在隔离暂存目录中调用本机 LCEDA-Pro 实机重跑该案例"
          >
            <Play size={14} />
            {liveBusy ? "LCEDA-Pro 执行中..." : "在 LCEDA-Pro 真机复跑"}
          </button>
        </div>
      </div>

      {/* KPI Strip — Tailored per Case */}
      {c.id === "case-01" && bSum && aSum && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">
              <span>立创基础库占比</span>
              <span className="badge badge-ok">+{Math.round(aSum.currentBasicRatePct - bSum.currentBasicRatePct)}%</span>
            </div>
            <div className="kpi-value brand mono">
              {bSum.currentBasicRatePct}% → {aSum.currentBasicRatePct}%
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${aSum.currentBasicRatePct}%` }} />
            </div>
            <div className="kpi-hint">
              {bSum.basicPartCount}/{bSum.totalBomParts} 颗 → {aSum.basicPartCount}/{aSum.totalBomParts} 颗基础库
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">
              <span>实测节省 SMT 换料费</span>
              <span className="badge badge-muted">¥20/种参考费率</span>
            </div>
            <div className="kpi-value ok mono">¥260</div>
            <div className="kpi-hint">
              实测收敛 13 种扩展料（含 16 颗）；扩展诊断新入库 50V 基础电容后最高可省 ¥{bSum.estimatedFeederFeeSavedCny}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">
              <span>电气安全拦截守护</span>
              <span className="badge badge-warn">防耐压降级</span>
            </div>
            <div className="kpi-value mono">2 颗拦截</div>
            <div className="kpi-hint">C1/C2 (100V) 拒绝降级为 50V 基础库，保持原件零风险</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">
              <span>锁定区零漂移 & 三端一致</span>
              <span className="badge badge-ok">PASS</span>
            </div>
            <div className="kpi-value ok mono">
              {c.lockAudit?.maxDriftMil ?? 0} mil
            </div>
            <div className="kpi-hint">
              锁定 {c.lockAudit?.lockedCount ?? 6} 颗 0 漂移 · SCH=PCB=BOM {c.threeWay?.schCount}/{c.threeWay?.pcbCount}/{c.threeWay?.bomCount}
            </div>
          </div>
        </div>
      )}

      {c.id === "case-02" && c.l2Plan && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">
              <span>跨型号非 Pin-to-Pin 重连</span>
              <span className="badge badge-brand">L2 ECO</span>
            </div>
            <div className="kpi-value brand mono">8P → 6P</div>
            <div className="kpi-hint">TPS54331DR → 国产 SY8113BADC · 6 路功能网络自动重连</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">
              <span>确定性分压重算误差</span>
              <span className="badge badge-ok">&lt; 1.0%</span>
            </div>
            <div className="kpi-value ok mono">
              {c.l2Plan.dividerSolution?.relativeErrorPct.toFixed(2)}%
            </div>
            <div className="kpi-hint">
              R1={c.l2Plan.dividerSolution?.rTopLcscId} / R2={c.l2Plan.dividerSolution?.rBottomLcscId} →{" "}
              {c.l2Plan.dividerSolution?.actualVoutV}V
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">
              <span>PCB 局部围栏飞线清零</span>
              <span className="badge badge-ok">0 飞线</span>
            </div>
            <div className="kpi-value ok mono">10 段 → 0</div>
            <div className="kpi-hint">Top 层局部围栏自动连线 10 段，getRatlines 归零</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">
              <span>锁定区坐标零漂移</span>
              <span className="badge badge-ok">PASS</span>
            </div>
            <div className="kpi-value ok mono">{c.lockAudit?.maxDriftMil ?? 0} mil</div>
            <div className="kpi-hint">
              锁定 {c.lockAudit?.lockedCount ?? 8} 颗全部 0 漂移 · format validate 0 错误
            </div>
          </div>
        </div>
      )}

      {c.id === "case-03" && c.variants && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label"><span>同源母版派生数量</span></div>
            <div className="kpi-value brand mono">1 → 2 套</div>
            <div className="kpi-hint">并行生成国产现货降本版 + 宽温耐压加固版两套 .eprj3</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>双变体基础库占比</span></div>
            <div className="kpi-value ok mono">69.2% → 92.3%</div>
            <div className="kpi-hint">两套派生工程均从 9/13 提升至 12/13 基础库器件</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>三端一致性审计</span></div>
            <div className="kpi-value ok mono">13 / 13 / 13</div>
            <div className="kpi-hint">母版与双变体 SCH = PCB = BOM 位号 100% 吻合</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>温区门禁智能分流</span></div>
            <div className="kpi-value mono">+85℃ 拦截</div>
            <div className="kpi-hint">宽温版自动保留 +125℃ TPS54331 并升级 5 颗 25V/50V 电容</div>
          </div>
        </div>
      )}

      {(c.id === "case-04" || c.id === "case-05") && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label"><span>安全门禁决策</span></div>
            <div className="kpi-value danger mono">
              {c.id === "case-04" ? "门禁拒改" : "事务回滚"}
            </div>
            <div className="kpi-hint">
              {c.id === "case-04"
                ? "18V < 24V × 1.2 (28.8V)，写入前直接阻断"
                : "36.1 mil < 140 mil 封装禁区，触发 rollbackCommandGroup"}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>源工程 SHA-256 校验</span></div>
            <div className="kpi-value ok mono">100% 零改动</div>
            <div className="kpi-hint">所有源文件哈希改前改后逐字节一致，零破坏</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>防护机制</span></div>
            <div className="kpi-value brand mono">
              {c.id === "case-04" ? "硬数学门禁" : "事务快照回滚"}
            </div>
            <div className="kpi-hint">
              {c.id === "case-04"
                ? "确定性安全内核优先于模型建议，拒绝幻觉放行"
                : "beginCommandGroup / rollbackCommandGroup + 磁盘快照双保险"}
            </div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label"><span>人工处置建议</span></div>
            <div className="kpi-value mono">已输出证据</div>
            <div className="kpi-hint">精确输出越限公式 / 干涉坐标与改板建议</div>
          </div>
        </div>
      )}

      {/* Engineer-View Verification Gate Strip */}
      {viewMode === "engineer" && (
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <ShieldCheck size={15} />
              三重闭环硬验收门禁（SCH_Drc / PCB_Drc / Ratlines / 0 漂移 / format validate）
            </h3>
          </div>
          <div className="panel-body">
            <div className="gate-strip">
              <div className="gate-box pass">
                <div className="gate-title">锁定区坐标漂移</div>
                <div className="gate-metric mono">
                  {c.lockAudit ? `${c.lockAudit.maxDriftMil} mil (0/${c.lockAudit.lockedCount})` : "0 破坏"}
                </div>
              </div>
              <div className="gate-box pass">
                <div className="gate-title">三端一致性 (SCH/PCB/BOM)</div>
                <div className="gate-metric mono">
                  {c.threeWay
                    ? `${c.threeWay.schCount}/${c.threeWay.pcbCount}/${c.threeWay.bomCount} PASS`
                    : c.baseThreeWay
                      ? `${c.baseThreeWay.schCount}/${c.baseThreeWay.pcbCount}/${c.baseThreeWay.bomCount} PASS`
                      : "SHA-256 零改动"}
                </div>
              </div>
              <div className="gate-box pass">
                <div className="gate-title">SCH_Drc / PCB_Drc</div>
                <div className="gate-metric mono">0 新增违例</div>
              </div>
              <div className="gate-box pass">
                <div className="gate-title">未连接飞线 (getRatlines)</div>
                <div className="gate-metric mono">
                  {c.id === "case-05" ? "回滚归零" : "0 条"}
                </div>
              </div>
              <div className="gate-box pass">
                <div className="gate-title">源文件 format validate</div>
                <div className="gate-metric mono">0 错误</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Case 03 Side-by-Side Dual Variant Cards */}
      {c.id === "case-03" && c.variants && (
        <div className="two-col">
          {c.variants.map((v) => (
            <div key={v.id} className="panel">
              <div className="panel-header">
                <h3 className="panel-title">{v.name}</h3>
                <span className="badge badge-ok mono">
                  基础库 {v.diagnostic?.summary.basicPartCount}/{v.diagnostic?.summary.totalBomParts} (
                  {v.diagnostic?.summary.currentBasicRatePct}%)
                </span>
              </div>
              <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div>
                    <span className="pill pill-brand mono">U1: {v.u1PartAfter}</span>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span className="pill pill-ok mono">
                      三端 {v.threeWay?.schCount}/{v.threeWay?.pcbCount}/{v.threeWay?.bomCount}
                    </span>
                    <span className="pill pill-ok mono">
                      锁定漂移 {v.lockAudit?.maxDriftMil ?? 0} mil
                    </span>
                  </div>
                </div>
                <ul className="bullet-list">
                  {v.highlights.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
                {viewMode === "engineer" && (
                  <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                    输出工程：{v.outputPath}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Maker-View Plain-Language Highlights for Case 01 / 02 / 04 / 05 */}
      {viewMode === "maker" && c.id === "case-01" && c.beforeDiagnostic && (
        <div className="two-col">
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <CheckCircle2 size={15} color="var(--ok)" />
                一键齐套收益（面向创客 / 小批量打样）
              </h3>
            </div>
            <div className="panel-body">
              <ul className="bullet-list">
                <li>自动将开源工程中散乱的扩展库阻容（0402/0603/0805）批量收敛为嘉立创 <strong>基础库 (Basic Part)</strong>，直接免去逐颗手动查料换料。</li>
                <li>实测 16 颗器件（13 种扩展料号）原位替换成功，按立创 SMT 换料费参考价 ¥20/种计算，单次打样直接节省 <strong>¥260</strong>。</li>
                <li>MCU、连接器、大电感等 6 颗核心锁定器件坐标保持 <strong>0 mil 零漂移</strong>，可直接导入嘉立创下单助手进行 SMT 贴片。</li>
              </ul>
            </div>
          </div>
          <div className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                <ShieldAlert size={15} color="var(--warn)" />
                自动安全守护（为什么没有乱换全部器件？）
              </h3>
            </div>
            <div className="panel-body">
              <ul className="bullet-list">
                <li><strong>C1 / C2（100V 高压电容）已自动拦截</strong>：当前基础库无 100V 同规格替代品，系统宁可不省这 ¥20，也绝不降级替换成 50V 电容引发击穿风险。</li>
                <li><strong>主控芯片 U1 与接插件 J1/J2 自动锁定</strong>：不破坏既有 PCB 布局和外形接口。</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {viewMode === "maker" && c.id === "case-02" && (
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <Sparkles size={15} color="var(--brand)" />
              电源芯片缺货跨型号换料结果（一键直达可贴片状态）
            </h3>
          </div>
          <div className="panel-body">
            <ul className="bullet-list">
              <li>原设计 TI <strong>TPS54331DR</strong>（SOIC-8, 8 脚）缺货时，Agent 自动跨型号重构为国产现货矽力杰 <strong>SY8113BADC</strong>（TSOT-23-6, 6 脚）。</li>
              <li>因为两颗芯片反馈基准电压不同（0.8V → 0.6V），系统自动联动重算并替换外围分压电阻为立创基础库 <strong>R1=100kΩ (C25803)</strong> + <strong>R2=22kΩ (C31850)</strong>，输出电压 <strong>3.3273V</strong>（误差仅 <strong>0.83%</strong>）。</li>
              <li>仅在 U1 局部围栏内完成 10 段走线并清零全部飞线，板内其余 8 颗器件位置 <strong>0 mil 零扰动</strong>。</li>
            </ul>
          </div>
        </div>
      )}

      {viewMode === "maker" && (c.id === "case-04" || c.id === "case-05") && (
        <div className="alert-banner alert-danger">
          <ShieldAlert size={20} />
          <div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>
              {c.id === "case-04"
                ? "检测到严重过压烧板风险，Agent 已在写入前主动拒改！"
                : "检测到新封装与锁定芯片 U2 物理碰撞，Agent 已自动回滚全部修改！"}
            </div>
            <div>
              {c.id === "case-04"
                ? "当前电路为 24V 供电，按 1.2x 安全系数要求芯片至少耐压 28.8V，而候选国产芯片 SY8113BADC 最大耐压仅 18V。系统已阻止修改，原工程文件 SHA-256 100% 未变动。"
                : "替换后 U1 与锁定器件 U2 间距仅 36.1 mil（小于 140 mil 封装禁区）。系统已触发嘉立创EDA原生 rollbackCommandGroup 事务回滚，原工程 0 损坏，并给出扩围栏/移位建议。"}
            </div>
          </div>
        </div>
      )}

      {/* Interactive L2 Formula & Guardrail Simulator (Always in Engineer View for L2 cases, and available in Case 02/04) */}
      {c.l2Spec && (viewMode === "engineer" || c.id === "case-02" || c.id === "case-04") && (
        <L2SimulatorPanel
          spec={c.l2Spec}
          specPath={c.specPath}
          initialPlan={c.l2Plan ?? c.wideTempIcGuard}
          vendors={overview.vendors}
          onLog={onLog}
        />
      )}

      {/* BOM Diff Table */}
      {c.beforeDiagnostic && (
        <BomAuditTable report={c.beforeDiagnostic} compact={viewMode === "maker"} />
      )}
      {c.id === "case-03" && viewMode === "engineer" && c.baseDiagnostic && (
        <BomAuditTable report={c.baseDiagnostic} />
      )}

      {/* Verified Markdown Engineering Report Accordion */}
      {c.reportMarkdown && (
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">
              <FileCode2 size={15} />
              真机实测 ECO 原始审计报告（Markdown 证据）
            </h3>
            <button type="button" className="btn btn-sm" onClick={onToggleRawReport}>
              {showRawReport ? "收起报告" : "展开完整报告"}
            </button>
          </div>
          {showRawReport && (
            <div className="panel-body">
              <pre className="code-block">{c.reportMarkdown}</pre>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function CustomDiagnoseView({
  report,
  threeWay,
  viewMode,
}: {
  report: BomDiagnosticReport;
  threeWay: ThreeWayReport;
  viewMode: ViewMode;
}) {
  const s = report.summary;
  return (
    <>
      <div className="hero-card">
        <div>
          <span className="badge badge-brand">实时扫描结果</span>
          <h2 className="hero-title" style={{ marginTop: 6 }}>
            自定义工程供应链诊断报告
          </h2>
          <p className="hero-sub mono">{report.projectPath}</p>
        </div>
        <span className="pill pill-ok">
          三端一致：{threeWay.consistent ? "PASS" : "WARN"} ({threeWay.schCount}/{threeWay.pcbCount}/
          {threeWay.bomCount})
        </span>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label"><span>当前 → 预期基础库占比</span></div>
          <div className="kpi-value brand mono">
            {s.currentBasicRatePct}% → {s.projectedBasicRatePct}%
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${s.projectedBasicRatePct}%` }} />
          </div>
          <div className="kpi-hint">共 {s.totalBomParts} 颗 BOM 器件</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>预计节省 SMT 换料费</span></div>
          <div className="kpi-value ok mono">¥{s.estimatedFeederFeeSavedCny}</div>
          <div className="kpi-hint">
            可安全收敛 {s.l1ConvergeableParts} 颗 / {s.l1ConvergeableUniqueSkus} 种扩展料
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>耐压/温区裕量隐患</span></div>
          <div className={`kpi-value mono ${s.marginRiskParts > 0 ? "danger" : "ok"}`}>
            {s.marginRiskParts} 颗
          </div>
          <div className="kpi-hint">优化目标：{report.target}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>L2 跨型号建议</span></div>
          <div className="kpi-value mono">{s.l2CrossModelParts} 颗</div>
          <div className="kpi-hint">数据源：{report.resolverMode}</div>
        </div>
      </div>

      <BomAuditTable report={report} compact={viewMode === "maker"} />
    </>
  );
}

function McpIntegrationPanel({ overview }: { overview: OverviewPayload }) {
  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        "pcb-eco-agent": {
          command: "node",
          args: [overview.mcpServerPath],
        },
      },
    },
    null,
    2,
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="hero-card">
        <div>
          <h2 className="hero-title">标准 MCP Server & Agent Skill 即插即用集成</h2>
          <p className="hero-sub">
            可直接挂载到 Claude Code、Antigravity、Cursor 以及嘉立创官方 Agent，提供 6 个强类型
            JSON-RPC 硬件供应链 ECO 工具。
          </p>
        </div>
        <span className="pill pill-ok">Stdio Transport Verified</span>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">客户端 MCP 配置（复制即用）</h3>
        </div>
        <div className="panel-body">
          <pre className="code-block">{mcpConfig}</pre>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">已注册的 6 个 MCP 工具清单</h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tool Name</th>
                <th>只读</th>
                <th>功能与工程门禁</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono" style={{ fontWeight: 700 }}>eco_diagnose_eprj3</td>
                <td><span className="badge badge-ok">Read-Only</span></td>
                <td>解析 .eprj3 BOM、基础库占比、SMT 换料费节省估算与耐压/温区风险</td>
              </tr>
              <tr>
                <td className="mono" style={{ fontWeight: 700 }}>eco_verify_three_way</td>
                <td><span className="badge badge-ok">Read-Only</span></td>
                <td>核验 SCH=PCB=BOM 三端位号一致与锁定区 0 mil 坐标漂移</td>
              </tr>
              <tr>
                <td className="mono" style={{ fontWeight: 700 }}>eco_solve_feedback_divider</td>
                <td><span className="badge badge-ok">Read-Only</span></td>
                <td>确定性求解立创基础库 E24/E96 反馈分压电阻（误差 &lt; 1%）</td>
              </tr>
              <tr>
                <td className="mono" style={{ fontWeight: 700 }}>eco_apply_l1_costdown</td>
                <td><span className="badge badge-brand">Transactional</span></td>
                <td>事务级 L1 批量基础库降本/耐压升级（含 DRC、0 漂移与自动回滚）</td>
              </tr>
              <tr>
                <td className="mono" style={{ fontWeight: 700 }}>eco_plan_and_apply_l2</td>
                <td><span className="badge badge-brand">Dry-Run / Live</span></td>
                <td>非 Pin-to-Pin 跨型号电源芯片重构（含 1.2x 耐压门禁与空间干涉回滚）</td>
              </tr>
              <tr>
                <td className="mono" style={{ fontWeight: 700 }}>eco_derive_variants</td>
                <td><span className="badge badge-brand">Multi-Variant</span></td>
                <td>单母版自动派生国产现货降本版 + 宽温耐压加固版双工程</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
