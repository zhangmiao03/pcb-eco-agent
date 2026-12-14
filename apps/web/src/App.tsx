import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Cpu,
  GitBranch,
  Globe,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
} from "lucide-react";
import { ArtifactDocPanel } from "./components/ArtifactDocPanel";
import { ComposerDock } from "./components/ComposerDock";
import { HarnessTurnCard } from "./components/HarnessTurnCard";
import { VendorMatrixPanel } from "./components/VendorMatrixPanel";
import type {
  ApprovalResolutionDecision,
  BootstrapPayload,
  ConversationSummary,
  DatasheetImagePayload,
  HarnessArtifact,
  HarnessExecutionPolicy,
  HarnessRun,
  LiveEdaConnectionStatus,
  ReasoningEffortLevel,
  StarterScenario,
  VendorModelInfo,
  VendorModelListPayload,
  ViewMode,
  WorkspaceNav,
} from "./types";

const FOLLOWUP_SUGGESTIONS = [
  "如果输入电压升到 24V 还能用这颗芯片吗？",
  "把输出电压调成 5.0V 重算一下立创基础库分压电阻",
  "如果要求 +125℃ 工业宽温工况会怎么处理？",
  "模拟锁定器件 U2 进入封装禁区，验证空间干涉自动回滚",
];

export function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [nav, setNav] = useState<WorkspaceNav>("chat");
  const [viewMode, setViewMode] = useState<ViewMode>("engineer");

  // Active conversation state (null = Agent Home)
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<ConversationSummary | null>(null);
  const [runs, setRuns] = useState<HarnessRun[]>([]);
  const [artifacts, setArtifacts] = useState<HarnessArtifact[]>([]);
  const [docOpen, setDocOpen] = useState<boolean>(false);
  const [selectedArtifact, setSelectedArtifact] = useState<HarnessArtifact | undefined>(undefined);

  // Composer state
  const [prompt, setPrompt] = useState("");
  const [projectPath, setProjectPath] = useState("");
  const [specPath, setSpecPath] = useState<string | undefined>(undefined);
  const [caseHint, setCaseHint] = useState<string | undefined>("case-01");
  const [executionPolicy, setExecutionPolicy] = useState<HarnessExecutionPolicy>("plan_approval");
  const [vendor, setVendor] = useState<string>("deterministic");
  const [modelOverride, setModelOverride] = useState<string>("");
  const [effort, setEffort] = useState<ReasoningEffortLevel>("high");
  const [baseUrlOverride, setBaseUrlOverride] = useState<string>("");
  const [sessionApiKey, setSessionApiKey] = useState<string>("");
  const [vendorModelsMap, setVendorModelsMap] = useState<
    Record<string, { models: VendorModelInfo[]; source: "live-api" | "curated-fallback" }>
  >({});
  const [loadingModels, setLoadingModels] = useState(false);
  const [liveEdaStatus, setLiveEdaStatus] = useState<LiveEdaConnectionStatus | null>(null);
  const [attachingLiveEda, setAttachingLiveEda] = useState(false);
  const [highlighting, setHighlighting] = useState(false);
  const [highlightMessage, setHighlightMessage] = useState<string | null>(null);
  const [exportingSmt, setExportingSmt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resolvingApproval, setResolvingApproval] = useState(false);
  const [datasheetImage, setDatasheetImage] = useState<DatasheetImagePayload | null>(null);

  const sseRef = useRef<EventSource | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const fetchBootstrap = useCallback(async () => {
    const resp = await fetch("/api/v1/bootstrap");
    if (!resp.ok) return;
    const data = (await resp.json()) as BootstrapPayload;
    setBoot(data);
    setProjectPath((prev) => prev || data.starters[0]?.projectPath || "");
    // Auto-default to the first configured live LLM vendor (e.g. DeepSeek) when available
    setVendor((prev) => {
      if (prev !== "deterministic") return prev;
      const readyVendor = data.vendors.find((v) => v.apiKeyConfigured);
      return readyVendor ? readyVendor.id : prev;
    });
  }, []);

  const fetchConversationDetail = useCallback(
    async (convId: string, autoOpenDoc = false) => {
      const resp = await fetch(`/api/v1/conversations/${encodeURIComponent(convId)}`);
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        conversation: ConversationSummary;
        runs: HarnessRun[];
        artifacts: HarnessArtifact[];
      };
      setActiveConv(data.conversation);
      setRuns(data.runs);
      setArtifacts(data.artifacts);
      setProjectPath(data.conversation.projectPath);
      setSpecPath(data.conversation.specPath);
      setCaseHint(data.conversation.caseHint);

      if (data.artifacts.length > 0) {
        setSelectedArtifact((prev) =>
          prev && data.artifacts.some((a) => a.artifact_id === prev.artifact_id)
            ? prev
            : data.artifacts[data.artifacts.length - 1],
        );
        if (autoOpenDoc) setDocOpen(true);
      }
      await fetchBootstrap();
    },
    [fetchBootstrap],
  );

  const fetchLiveEdaSessions = useCallback(async () => {
    try {
      const resp = await fetch("/api/v1/eda/sessions");
      if (!resp.ok) return;
      const data = (await resp.json()) as LiveEdaConnectionStatus;
      setLiveEdaStatus(data);
    } catch {
      // ignore offline
    }
  }, []);

  const fetchVendorModels = useCallback(
    async (vendorId: string, apiKeyOverride?: string, baseUrlParam?: string) => {
      if (!vendorId || vendorId === "deterministic") return;
      setLoadingModels(true);
      try {
        const query = baseUrlParam?.trim()
          ? `?baseUrl=${encodeURIComponent(baseUrlParam.trim())}`
          : "";
        const headers: Record<string, string> = {};
        if (apiKeyOverride?.trim()) headers["x-api-key"] = apiKeyOverride.trim();
        const resp = await fetch(`/api/v1/vendors/${encodeURIComponent(vendorId)}/models${query}`, {
          headers,
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as VendorModelListPayload;
        setVendorModelsMap((prev) => ({
          ...prev,
          [vendorId]: { models: data.models, source: data.source },
        }));
      } finally {
        setLoadingModels(false);
      }
    },
    [],
  );

  useEffect(() => {
    void fetchBootstrap();
    void fetchLiveEdaSessions();
    return () => {
      sseRef.current?.close();
    };
  }, [fetchBootstrap, fetchLiveEdaSessions]);

  useEffect(() => {
    if (vendor !== "deterministic" && !vendorModelsMap[vendor]) {
      void fetchVendorModels(vendor, sessionApiKey, baseUrlOverride);
    }
  }, [vendor, vendorModelsMap, fetchVendorModels, sessionApiKey, baseUrlOverride]);

  const attachRunStream = useCallback(
    (convId: string, runId: string) => {
      sseRef.current?.close();
      const es = new EventSource(`/api/v1/runs/${encodeURIComponent(runId)}/events?after=0`);
      sseRef.current = es;

      es.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data) as {
            type: string;
            run_id?: string;
            data?: Record<string, unknown>;
          };
          if (parsed.type === "thought.delta" || parsed.type === "message.delta") {
            const targetId = parsed.run_id ?? runId;
            const rText =
              typeof parsed.data?.reasoningText === "string" ? parsed.data.reasoningText : undefined;
            const aText =
              typeof parsed.data?.answerText === "string" ? parsed.data.answerText : undefined;
            if (rText !== undefined || aText !== undefined) {
              setRuns((prev) =>
                prev.map((r) =>
                  r.run_id === targetId
                    ? {
                        ...r,
                        ...(rText !== undefined ? { streamingReasoningText: rText } : {}),
                        ...(aText !== undefined ? { streamingAnswerText: aText } : {}),
                      }
                    : r,
                ),
              );
              return;
            }
          }
          const shouldOpenDoc =
            parsed.type === "artifact.created" || parsed.type === "run.completed";
          void fetchConversationDetail(convId, shouldOpenDoc);
          if (
            parsed.type === "run.completed" ||
            parsed.type === "run.failed" ||
            parsed.type === "approval.required"
          ) {
            setBusy(false);
            setResolvingApproval(false);
            if (parsed.type !== "approval.required") {
              es.close();
            }
          }
        } catch {
          // ignore malformed frame
        }
      };

      es.onerror = () => {
        setBusy(false);
        setResolvingApproval(false);
        void fetchConversationDetail(convId, true);
        es.close();
      };
    },
    [fetchConversationDetail],
  );

  async function startOrSendPrompt(override?: {
    text: string;
    projectPath?: string;
    specPath?: string;
    caseHint?: string;
    forceNew?: boolean;
  }) {
    const text = (override?.text ?? prompt).trim();
    if (!text) return;
    const attachedImg = datasheetImage;
    setBusy(true);
    if (!override) {
      setPrompt("");
      setDatasheetImage(null);
    }

    try {
      let targetConvId = override?.forceNew ? null : activeConvId;
      const targetProj = override?.projectPath ?? projectPath;
      const targetSpec = override?.specPath ?? specPath;
      const targetHint = override?.caseHint ?? caseHint;

      if (!targetConvId) {
        const cResp = await fetch("/api/v1/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectPath: targetProj,
            specPath: targetSpec,
            caseHint: targetHint,
          }),
        });
        const cData = (await cResp.json()) as { conversation: ConversationSummary };
        targetConvId = cData.conversation.conversation_id;
        setActiveConvId(targetConvId);
        setNav("chat");
      }

      const mResp = await fetch(
        `/api/v1/conversations/${encodeURIComponent(targetConvId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: text,
            projectPath: targetProj,
            specPath: targetSpec,
            caseHint: targetHint,
            vendor,
            model: modelOverride.trim() || undefined,
            effort,
            baseUrl: baseUrlOverride.trim() || undefined,
            sessionApiKey: sessionApiKey || undefined,
            executionPolicy,
            ...(attachedImg
              ? {
                  datasheetImage: {
                    mimeType: attachedImg.mimeType,
                    base64: attachedImg.base64,
                    label: attachedImg.label,
                  },
                }
              : {}),
          }),
        },
      );
      const mData = (await mResp.json()) as { run: HarnessRun };
      await fetchConversationDetail(targetConvId, false);
      attachRunStream(targetConvId, mData.run.run_id);
      setTimeout(() => scrollEndRef.current?.scrollIntoView({ behavior: "smooth" }), 80);
    } catch {
      setBusy(false);
    }
  }

  async function handleResolveApproval(
    runId: string,
    approvalId: string,
    decision: ApprovalResolutionDecision,
  ) {
    if (!activeConvId) return;
    setResolvingApproval(true);
    try {
      await fetch(`/api/v1/runs/${encodeURIComponent(runId)}/resume`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId, decision }),
      });
      attachRunStream(activeConvId, runId);
    } catch {
      setResolvingApproval(false);
    }
  }

  function handleNewTask() {
    sseRef.current?.close();
    setActiveConvId(null);
    setActiveConv(null);
    setRuns([]);
    setArtifacts([]);
    setDocOpen(false);
    setNav("chat");
    if (boot?.starters[0]) {
      setProjectPath(boot.starters[0].projectPath);
      setSpecPath(boot.starters[0].specPath);
      setCaseHint(boot.starters[0].id);
    }
  }

  async function handleForkConversation() {
    if (!activeConvId) return;
    const resp = await fetch(`/api/v1/conversations/${encodeURIComponent(activeConvId)}/fork`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { conversation: ConversationSummary };
    setActiveConvId(data.conversation.conversation_id);
    await fetchConversationDetail(data.conversation.conversation_id, true);
  }

  async function handleAttachLiveEda() {
    setAttachingLiveEda(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch("/api/v1/eda/attach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: liveEdaStatus?.preferredUserSessionId ?? undefined,
          target: "smt-costdown",
          capturePreview: true,
          runVisualAudit: true,
          vendor,
          model: modelOverride.trim() || undefined,
          effort,
          baseUrl: baseUrlOverride.trim() || undefined,
          sessionApiKey: sessionApiKey || undefined,
        }),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        setHighlightMessage(`直连失败：${err.error ?? resp.statusText}`);
        return;
      }
      const data = (await resp.json()) as { conversation: ConversationSummary };
      setNav("chat");
      setActiveConvId(data.conversation.conversation_id);
      await fetchConversationDetail(data.conversation.conversation_id, true);
      setDocOpen(true);
    } finally {
      setAttachingLiveEda(false);
    }
  }

  async function handleHighlightLiveCanvas(
    items: Array<{ designator: string; level: "error" | "warn" | "info" }>,
    canvas: "schematic" | "pcb" = "schematic",
  ) {
    setHighlighting(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch("/api/v1/eda/highlight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: liveEdaStatus?.preferredUserSessionId ?? undefined,
          items,
          canvas,
          zoom: true,
        }),
      });
      const data = (await resp.json()) as {
        result?: {
          pageName: string;
          highlightedDesignators: string[];
          missingDesignators: string[];
          markerCount: number;
        };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setHighlightMessage(`标注失败：${data.error ?? resp.statusText}`);
        return;
      }
      if (data.result.highlightedDesignators.length > 0) {
        setHighlightMessage(
          `✓ 已在嘉立创画布 (${data.result.pageName}) 高亮标出 ${data.result.highlightedDesignators.length} 颗器件：${data.result.highlightedDesignators.join(", ")}`,
        );
      } else {
        setHighlightMessage(
          `当前打开的嘉立创窗口画布 (${data.result.pageName}) 中未匹配到这些位号（请先在嘉立创EDA中打开对应工程）。`,
        );
      }
    } finally {
      setHighlighting(false);
    }
  }

  async function handleClearLiveHighlights() {
    setHighlighting(true);
    try {
      await fetch("/api/v1/eda/highlight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: liveEdaStatus?.preferredUserSessionId ?? undefined,
          clearOnly: true,
        }),
      });
      setHighlightMessage("已清除嘉立创实时画布上的全部指示标记。");
    } finally {
      setHighlighting(false);
    }
  }

  async function handleSteerRun(
    runId: string,
    instruction: string,
  ): Promise<{ queued: boolean; queueDepth: number } | null> {
    const resp = await fetch(`/api/v1/runs/${encodeURIComponent(runId)}/steer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instruction }),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as { queued: boolean; queueDepth: number };
  }

  async function handleExportSmtPack() {
    setExportingSmt(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch("/api/v1/eda/export-smt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConvId ?? undefined,
          projectPath: activeConv?.projectPath ?? projectPath,
          sessionId: liveEdaStatus?.preferredUserSessionId ?? undefined,
          includeOrderUrls: true,
        }),
      });
      const data = (await resp.json()) as {
        artifact?: HarnessArtifact;
        conversationId?: string;
        error?: string;
      };
      if (!resp.ok) {
        setHighlightMessage(`导出投产包失败：${data.error ?? resp.statusText}`);
        return;
      }
      const targetConv = data.conversationId ?? activeConvId;
      if (targetConv) {
        setActiveConvId(targetConv);
        await fetchConversationDetail(targetConv, true);
      }
      if (data.artifact) {
        setSelectedArtifact(data.artifact);
      }
      setDocOpen(true);
    } finally {
      setExportingSmt(false);
    }
  }

  function handleSelectStarter(s: StarterScenario) {
    setProjectPath(s.projectPath);
    setSpecPath(s.specPath);
    setCaseHint(s.id);
    void startOrSendPrompt({
      text: s.prompt,
      projectPath: s.projectPath,
      specPath: s.specPath,
      caseHint: s.id,
      forceNew: true,
    });
  }

  const runById = new Map(runs.map((r) => [r.run_id, r]));

  return (
    <div className="mii-app">
      {/* 1. Left Collapsible MiiMiao Sidebar */}
      <aside className={`mii-sidebar ${sidebarCollapsed ? "collapsed" : ""}`}>
        <div className="sidebar-top">
          {!sidebarCollapsed && (
            <div className="sidebar-brand">
              <div className="brand-mark">
                <Cpu size={16} />
              </div>
              <div>
                <div className="brand-name">PCB ECO Agent</div>
                <span className="brand-tag">嘉立创EDA Harness 工作台</span>
              </div>
            </div>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        </div>

        {!sidebarCollapsed ? (
          <>
            <button type="button" className="new-task-btn" onClick={handleNewTask}>
              <Plus size={15} />
              新建 ECO 任务
            </button>

            <div className="sidebar-nav">
              <button
                type="button"
                className={`sidebar-nav-btn ${nav === "chat" ? "active" : ""}`}
                onClick={() => setNav("chat")}
              >
                <MessageSquare size={14} />
                对话
              </button>
              <button
                type="button"
                className={`sidebar-nav-btn ${nav === "ecosystem" ? "active" : ""}`}
                onClick={() => setNav("ecosystem")}
              >
                <Globe size={14} />
                评测与 MCP
              </button>
            </div>

            <div className="task-section-label">任务会话 ({boot?.conversations.length ?? 0})</div>
            <div className="task-list">
              {(boot?.conversations ?? []).map((c) => (
                <button
                  key={c.conversation_id}
                  type="button"
                  className={`task-row ${
                    nav === "chat" && activeConvId === c.conversation_id ? "active" : ""
                  }`}
                  onClick={() => {
                    setNav("chat");
                    setActiveConvId(c.conversation_id);
                    void fetchConversationDetail(c.conversation_id, true);
                  }}
                >
                  <span className={`status-dot ${c.statusSummary}`} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="task-row-title">{c.title}</div>
                    <div className="task-row-sub mono">
                      {c.projectPath.split("/").slice(-2, -1)[0] ?? "eprj3"}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="sidebar-footer">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Activity
                  size={13}
                  color={boot?.lcedaProAvailable ? "var(--ok)" : "var(--warn)"}
                />
                <span>
                  {boot?.lcedaProAvailable ? "LCEDA-Pro 真机桥已就绪" : "离线解析模式"}
                </span>
              </div>
              <div className="mono" style={{ fontSize: 11, color: "var(--ink-4)" }}>
                HardwareAudit/v1 · {boot?.frozenMcpTools.length ?? 8} MCP Tools
              </div>
            </div>
          </>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
              paddingTop: 8,
            }}
          >
            <button
              type="button"
              className="icon-btn"
              onClick={handleNewTask}
              title="新建 ECO 任务"
            >
              <Plus size={17} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setNav("chat")}
              title="对话任务"
            >
              <MessageSquare size={17} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setNav("ecosystem")}
              title="10 家模型评测与 MCP"
            >
              <Globe size={17} />
            </button>
          </div>
        )}
      </aside>

      {/* 2. Center Primary Surface */}
      <main className="chat-surface">
        {nav === "ecosystem" && boot ? (
          <>
            <header className="surface-header">
              <div className="surface-header-title">
                全球 10 家模型厂商 eco-bench 矩阵 & 标准 MCP Server 集成
              </div>
            </header>
            <div className="surface-scroll">
              <div className="center-col" style={{ maxWidth: 960, display: "flex", flexDirection: "column", gap: 18 }}>
                <VendorMatrixPanel vendors={boot.vendors} benchmarks={boot.benchmarks} />
                <div className="panel">
                  <div className="panel-header">
                    <h3 className="panel-title">标准 Stdio MCP Server 配置（即插即用）</h3>
                  </div>
                  <div className="panel-body">
                    <pre className="code-block">
                      {JSON.stringify(
                        {
                          mcpServers: {
                            "pcb-eco-agent": {
                              command: "node",
                              args: [boot.mcpServerPath],
                            },
                          },
                        },
                        null,
                        2,
                      )}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : activeConvId === null ? (
          /* Agent Home Surface (MiiMiao Home.tsx style) */
          <div className="surface-scroll">
            <div className="home-hero">
              <div className="home-greeting">
                <h1>把 .eprj3 交给 Agent，跑完供应链齐套与改图闭环</h1>
                <p>
                  基于嘉立创EDA CLI 确定性工程内核 · 跨手册外围分压重算 · 计划批准与 SHA-256
                  独立交付核对
                </p>
              </div>

              <ComposerDock
                prompt={prompt}
                onPromptChange={setPrompt}
                projectPath={projectPath}
                onProjectPathChange={(p, s, hint) => {
                  setProjectPath(p);
                  setSpecPath(s);
                  setCaseHint(hint);
                }}
                executionPolicy={executionPolicy}
                onExecutionPolicyChange={setExecutionPolicy}
                vendor={vendor}
                onVendorChange={(v) => {
                  setVendor(v);
                  setModelOverride("");
                  setBaseUrlOverride("");
                }}
                modelOverride={modelOverride}
                onModelOverrideChange={setModelOverride}
                effort={effort}
                onEffortChange={setEffort}
                baseUrlOverride={baseUrlOverride}
                onBaseUrlOverrideChange={setBaseUrlOverride}
                sessionApiKey={sessionApiKey}
                onSessionApiKeyChange={setSessionApiKey}
                vendors={boot?.vendors ?? []}
                vendorModels={vendorModelsMap[vendor]?.models ?? []}
                vendorModelsSource={vendorModelsMap[vendor]?.source}
                loadingModels={loadingModels}
                onRefreshModels={() => void fetchVendorModels(vendor, sessionApiKey, baseUrlOverride)}
                liveEdaStatus={liveEdaStatus}
                attachingLiveEda={attachingLiveEda}
                onAttachLiveEda={() => void handleAttachLiveEda()}
                frozenTools={boot?.frozenMcpTools ?? []}
                starters={boot?.starters ?? []}
                datasheetImage={datasheetImage}
                onDatasheetImageChange={setDatasheetImage}
                disabled={busy}
                popoverPlacement="down"
                onSubmit={() => void startOrSendPrompt({ text: prompt, forceNew: true })}
              />

              <div>
                <div className="starter-section-title">
                  <span>典型硬件供应链与异常门禁实测场景（点击直接发起 Agent Run）</span>
                  <span className="mono">4 正常 + 2 异常边界</span>
                </div>
                <div className="starter-grid">
                  {(boot?.starters ?? []).map((s) => {
                    const isErr = s.id === "case-04" || s.id === "case-05";
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className="starter-card"
                        onClick={() => handleSelectStarter(s)}
                      >
                        <div className="starter-card-top">
                          <span className={`starter-tag ${isErr ? "danger" : ""}`}>{s.tag}</span>
                          <span className="starter-badge mono">{s.badge}</span>
                        </div>
                        <div className="starter-title">{s.title}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Active Interleaved Harness Conversation Surface */
          <>
            <header className="surface-header">
              <div className="surface-header-title">
                <span>{activeConv?.title ?? "硬件 ECO 任务"}</span>
                {activeConv?.projectPath && (
                  <span className="pill mono" title={activeConv.projectPath}>
                    {activeConv.projectPath.startsWith("live-eda://")
                      ? `⚡ ${activeConv.projectPath.split("/").slice(-1)[0]}`
                      : activeConv.projectPath.split("/").slice(-2).join("/")}
                  </span>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="c-chip"
                  onClick={() => void handleForkConversation()}
                  title="Pi 树形会话分支：从当前状态派生独立分支探索另一套硬件变体方案"
                >
                  <GitBranch size={13} />
                  派生分支
                </button>
                {artifacts.length > 0 && !docOpen && (
                  <button
                    type="button"
                    className="c-chip"
                    onClick={() => setDocOpen(true)}
                  >
                    <PanelRightOpen size={14} />
                    产物侧栏 ({artifacts.length})
                  </button>
                )}
              </div>
            </header>

            <div className="surface-scroll">
              <div className="center-col msg-list">
                {(activeConv?.messages ?? []).map((m) => {
                  if (m.role === "user") {
                    return (
                      <div key={m.message_id} className="msg-user-row">
                        <div className="msg-user-bubble">{m.content}</div>
                      </div>
                    );
                  }
                  const linkedRun = m.run_id ? runById.get(m.run_id) : undefined;
                  if (linkedRun) {
                    return (
                      <HarnessTurnCard
                        key={m.message_id}
                        run={linkedRun}
                        artifacts={artifacts}
                        selectedArtifactId={selectedArtifact?.artifact_id}
                        onSelectArtifact={(art) => {
                          setSelectedArtifact(art);
                          setDocOpen(true);
                        }}
                        onResolveApproval={handleResolveApproval}
                        resolvingApproval={resolvingApproval}
                        onSteerRun={handleSteerRun}
                      />
                    );
                  }
                  return null;
                })}

                {/* Render in-flight or waiting_approval run before its final assistant message is appended */}
                {runs
                  .filter(
                    (r) =>
                      !(activeConv?.messages ?? []).some(
                        (m) => m.role === "assistant" && m.run_id === r.run_id,
                      ),
                  )
                  .map((r) => (
                    <HarnessTurnCard
                      key={r.run_id}
                      run={r}
                      artifacts={artifacts}
                      selectedArtifactId={selectedArtifact?.artifact_id}
                      onSelectArtifact={(art) => {
                        setSelectedArtifact(art);
                        setDocOpen(true);
                      }}
                      onResolveApproval={handleResolveApproval}
                      resolvingApproval={resolvingApproval}
                      onSteerRun={handleSteerRun}
                    />
                  ))}

                <div ref={scrollEndRef} />
              </div>
            </div>

            <div className="composer-dock">
              <div className="center-col">
                <div className="followup-row">
                  {FOLLOWUP_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className="followup-pill"
                      disabled={busy}
                      onClick={() => void startOrSendPrompt({ text: s })}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
              <ComposerDock
                prompt={prompt}
                onPromptChange={setPrompt}
                projectPath={projectPath}
                onProjectPathChange={(p, s, hint) => {
                  setProjectPath(p);
                  setSpecPath(s);
                  setCaseHint(hint);
                }}
                executionPolicy={executionPolicy}
                onExecutionPolicyChange={setExecutionPolicy}
                vendor={vendor}
                onVendorChange={(v) => {
                  setVendor(v);
                  setModelOverride("");
                  setBaseUrlOverride("");
                }}
                modelOverride={modelOverride}
                onModelOverrideChange={setModelOverride}
                effort={effort}
                onEffortChange={setEffort}
                baseUrlOverride={baseUrlOverride}
                onBaseUrlOverrideChange={setBaseUrlOverride}
                sessionApiKey={sessionApiKey}
                onSessionApiKeyChange={setSessionApiKey}
                vendors={boot?.vendors ?? []}
                vendorModels={vendorModelsMap[vendor]?.models ?? []}
                vendorModelsSource={vendorModelsMap[vendor]?.source}
                loadingModels={loadingModels}
                onRefreshModels={() => void fetchVendorModels(vendor, sessionApiKey, baseUrlOverride)}
                liveEdaStatus={liveEdaStatus}
                attachingLiveEda={attachingLiveEda}
                onAttachLiveEda={() => void handleAttachLiveEda()}
                frozenTools={boot?.frozenMcpTools ?? []}
                starters={boot?.starters ?? []}
                datasheetImage={datasheetImage}
                onDatasheetImageChange={setDatasheetImage}
                disabled={busy}
                placeholder="继续追问或调整约束（例如：改成 24V 输入、输出调到 5.0V、要求 +125℃ 宽温、仅保留只读方案...）"
                onSubmit={() => void startOrSendPrompt({ text: prompt })}
              />
            </div>
          </>
        )}
      </main>

      {/* 3. Right Resizable MiiMiao DocPanel Artifact Inspector */}
      {nav === "chat" && activeConvId !== null && (
        <ArtifactDocPanel
          open={docOpen}
          artifacts={artifacts}
          selectedArtifact={selectedArtifact}
          latestRun={runs[runs.length - 1]}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onSelectArtifact={(art) => setSelectedArtifact(art)}
          onClose={() => setDocOpen(false)}
          liveEdaConnected={Boolean(liveEdaStatus?.preferredUserSessionId)}
          highlightMessage={highlightMessage}
          highlighting={highlighting}
          exportingSmt={exportingSmt}
          onExportSmtPack={() => void handleExportSmtPack()}
          onHighlightDesignators={(items, canvas) => void handleHighlightLiveCanvas(items, canvas)}
          onClearHighlights={() => void handleClearLiveHighlights()}
        />
      )}
    </div>
  );
}
