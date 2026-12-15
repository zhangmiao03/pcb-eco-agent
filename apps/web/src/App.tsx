import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  Link2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  RefreshCw,
} from "lucide-react";
import { apiUrl, getApiBase, getInitialEmbedQuery } from "./apiBase";
import { ArtifactDocPanel } from "./components/ArtifactDocPanel";
import { ComposerDock } from "./components/ComposerDock";
import { HarnessTurnCard } from "./components/HarnessTurnCard";
import { VendorMatrixPanel } from "./components/VendorMatrixPanel";
import type {
  ApprovalResolutionDecision,
  BomDiagnosticReport,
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

const PRIMARY_STARTER_IDS = new Set(["case-01", "case-02", "showcase-24v"]);

function computeContextualFollowups(
  activeConv: ConversationSummary | null,
  artifacts: HarnessArtifact[],
): { pills: string[]; isLiveEmptyCanvas: boolean } {
  const isLiveSession = Boolean(activeConv?.projectPath.startsWith("live-eda://"));
  const bomArt = [...artifacts].reverse().find((a) => a.kind === "bom_diff");
  const bomReport = bomArt?.payload as BomDiagnosticReport | undefined;

  if (isLiveSession && (!bomReport || bomReport.summary.totalBomParts === 0)) {
    return { pills: [], isLiveEmptyCanvas: true };
  }

  const hasL2 = artifacts.some((a) => a.kind === "l2_circuit");
  if (hasL2) {
    return {
      pills: [
        "如果输入电压升到 24V 还能用这颗芯片吗？",
        "如果要求 +125℃ 工业宽温工况会怎么处理？",
        "一键导出嘉立创 BOM / CPL / Gerber 投产下单包",
      ],
      isLiveEmptyCanvas: false,
    };
  }

  if (bomReport && bomReport.summary.l1ConvergeableParts > 0) {
    return {
      pills: [
        `把 ${bomReport.summary.l1ConvergeableParts} 颗扩展库器件批量收敛到立创基础库`,
        "检查主电源芯片能否跨型号替换为国产现货",
        "一键导出嘉立创 BOM / CPL / Gerber 投产下单包",
      ],
      isLiveEmptyCanvas: false,
    };
  }

  return {
    pills: [
      "扫描当前工程 BOM 基础库占比与耐压隐患",
      "一键导出嘉立创 BOM / CPL / Gerber 投产下单包",
    ],
    isLiveEmptyCanvas: false,
  };
}

export function App() {
  const initialQuery = useMemo(() => getInitialEmbedQuery(), []);
  const [dockSide, setDockSide] = useState<"right" | "left">("right");
  const canModifyHostIFrame =
    typeof window !== "undefined" &&
    typeof window.eda?.sys_IFrame?.modifyIFrame === "function";
  const [liveSelectedParts, setLiveSelectedParts] = useState<
    Array<{ designator: string; name?: string; lcscId?: string }>
  >([]);
  const liveSelKeyRef = useRef("");

  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showAllStarters, setShowAllStarters] = useState(false);
  const [nav, setNav] = useState<WorkspaceNav>("chat");
  const [viewMode, setViewMode] = useState<ViewMode>("maker");

  // Active conversation state (null = Agent Home)
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<ConversationSummary | null>(null);
  const [runs, setRuns] = useState<HarnessRun[]>([]);
  const [artifacts, setArtifacts] = useState<HarnessArtifact[]>([]);
  const [docOpen, setDocOpen] = useState<boolean>(false);
  const [selectedArtifact, setSelectedArtifact] = useState<HarnessArtifact | undefined>(undefined);

  // Composer state
  const [prompt, setPrompt] = useState(() =>
    initialQuery.selected
      ? `针对当前嘉立创画布选中的器件 ${initialQuery.selected}：请诊断基础库 / 国产现货替代方案并核验电气安全裕量。`
      : "",
  );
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
  const autoAttachedRef = useRef(false);

  const fetchBootstrap = useCallback(async () => {
    const resp = await fetch(apiUrl("/api/v1/bootstrap"));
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
      const resp = await fetch(apiUrl(`/api/v1/conversations/${encodeURIComponent(convId)}`));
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
      const resp = await fetch(apiUrl("/api/v1/eda/sessions"));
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
        const resp = await fetch(
          apiUrl(`/api/v1/vendors/${encodeURIComponent(vendorId)}/models${query}`),
          {
            headers,
          },
        );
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

  useEffect(() => {
    if (!initialQuery.embedMode) return;
    if (typeof window === "undefined" || !window.eda?.dmt_SelectControl) return;

    let cancelled = false;
    const syncSelected = async () => {
      if (cancelled || document.hidden) return;
      try {
        const doc = await window.eda?.dmt_SelectControl?.getCurrentDocumentInfo?.();
        const rawList =
          doc?.documentType === 1
            ? await window.eda?.sch_SelectControl?.getAllSelectedPrimitives?.()
            : doc?.documentType === 3
              ? await window.eda?.pcb_SelectControl?.getAllSelectedPrimitives?.()
              : [];
        if (!Array.isArray(rawList)) return;

        const seen = new Set<string>();
        const next: Array<{ designator: string; name?: string; lcscId?: string }> = [];
        for (const item of rawList) {
          if (!item || typeof item !== "object") continue;
          let des = "";
          let name = "";
          let lcscId = "";
          try {
            const dg = (item as { getState_Designator?: () => unknown }).getState_Designator;
            const rawDes = typeof dg === "function" ? await dg.call(item) : (item as { designator?: unknown }).designator;
            des = String(rawDes ?? "").trim();
          } catch {
            des = "";
          }
          if (!des || seen.has(des)) continue;
          seen.add(des);
          try {
            const ng = (item as { getState_ManufacturerId?: () => unknown; getState_Name?: () => unknown })
              .getState_ManufacturerId ??
              (item as { getState_Name?: () => unknown }).getState_Name;
            if (typeof ng === "function") name = String((await ng.call(item)) ?? "").trim();
            const sg = (item as { getState_SupplierId?: () => unknown }).getState_SupplierId;
            if (typeof sg === "function") lcscId = String((await sg.call(item)) ?? "").trim();
          } catch {
            // optional metadata
          }
          next.push({
            designator: des,
            name: name || undefined,
            lcscId: lcscId || undefined,
          });
          if (next.length >= 6) break;
        }
        const key = next.map((p) => `${p.designator}:${p.lcscId ?? ""}`).join("|");
        if (key !== liveSelKeyRef.current) {
          liveSelKeyRef.current = key;
          if (!cancelled) setLiveSelectedParts(next);
        }
      } catch {
        // read-only polling never interrupts user interaction
      }
    };

    void syncSelected();
    const timer = window.setInterval(() => {
      if (!busy) void syncSelected();
    }, 1500);
    window.addEventListener("focus", syncSelected);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", syncSelected);
    };
  }, [initialQuery.embedMode, busy]);

  const attachRunStream = useCallback(
    (convId: string, runId: string) => {
      sseRef.current?.close();
      const es = new EventSource(apiUrl(`/api/v1/runs/${encodeURIComponent(runId)}/events?after=0`));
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
        const cResp = await fetch(apiUrl("/api/v1/conversations"), {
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
        apiUrl(`/api/v1/conversations/${encodeURIComponent(targetConvId)}/messages`),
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
      setTimeout(
        () =>
          scrollEndRef.current?.scrollIntoView({
            behavior: initialQuery.embedMode ? "auto" : "smooth",
          }),
        80,
      );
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
      await fetch(apiUrl(`/api/v1/runs/${encodeURIComponent(runId)}/resume`), {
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
    const resp = await fetch(
      apiUrl(`/api/v1/conversations/${encodeURIComponent(activeConvId)}/fork`),
      {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { conversation: ConversationSummary };
    setActiveConvId(data.conversation.conversation_id);
    await fetchConversationDetail(data.conversation.conversation_id, true);
  }

  const handleAttachLiveEda = useCallback(async () => {
    setAttachingLiveEda(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/attach"), {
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
      const data = (await resp.json()) as {
        conversation: ConversationSummary;
        isEmptyCanvas?: boolean;
        bomPartsCount?: number;
      };
      const isEmpty = Boolean(data.isEmptyCanvas || data.bomPartsCount === 0);
      setNav("chat");
      setActiveConvId(data.conversation.conversation_id);
      await fetchConversationDetail(
        data.conversation.conversation_id,
        !isEmpty && !initialQuery.embedMode,
      );
      if (isEmpty) {
        setDocOpen(false);
      } else if (!initialQuery.embedMode) {
        setDocOpen(true);
      }
    } finally {
      setAttachingLiveEda(false);
    }
  }, [
    baseUrlOverride,
    effort,
    fetchConversationDetail,
    initialQuery.embedMode,
    liveEdaStatus?.preferredUserSessionId,
    modelOverride,
    sessionApiKey,
    vendor,
  ]);

  useEffect(() => {
    if (
      initialQuery.embedMode &&
      initialQuery.autoAttach &&
      !initialQuery.selected &&
      !autoAttachedRef.current &&
      liveEdaStatus?.preferredUserSessionId
    ) {
      autoAttachedRef.current = true;
      void handleAttachLiveEda();
    }
  }, [
    handleAttachLiveEda,
    initialQuery.autoAttach,
    initialQuery.embedMode,
    initialQuery.selected,
    liveEdaStatus?.preferredUserSessionId,
  ]);

  async function handleHighlightLiveCanvas(
    items: Array<{ designator: string; level: "error" | "warn" | "info" }>,
    canvas: "schematic" | "pcb" = "schematic",
  ) {
    setHighlighting(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/highlight"), {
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
      await fetch(apiUrl("/api/v1/eda/highlight"), {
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
    const resp = await fetch(apiUrl(`/api/v1/runs/${encodeURIComponent(runId)}/steer`), {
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
      const resp = await fetch(apiUrl("/api/v1/eda/export-smt"), {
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
  const embedMode = initialQuery.embedMode;
  const liveUserSession = liveEdaStatus?.sessions.find(
    (s) => s.sessionId === liveEdaStatus.preferredUserSessionId,
  );
  const liveWindowTitle = liveUserSession?.title
    ? liveUserSession.title.split("|")[0].trim()
    : null;
  const allStarters = boot?.starters ?? [];
  const primaryStarters = allStarters.filter((s) => PRIMARY_STARTER_IDS.has(s.id));
  const secondaryStarters = allStarters.filter((s) => !PRIMARY_STARTER_IDS.has(s.id));
  const visibleStarters =
    showAllStarters || primaryStarters.length === 0 ? allStarters : primaryStarters;
  const { pills: contextualFollowups, isLiveEmptyCanvas } = computeContextualFollowups(
    activeConv,
    artifacts,
  );

  const liveSelectionStrip =
    embedMode && liveSelectedParts.length > 0 ? (
      <div className="center-col">
        <div className="live-sel-strip">
          <span className="live-sel-label">
            已选{" "}
            <strong>
              {liveSelectedParts
                .slice(0, 3)
                .map((p) => (p.name ? `${p.designator}(${p.name})` : p.designator))
                .join(" · ")}
              {liveSelectedParts.length > 3 ? ` 等${liveSelectedParts.length}颗` : ""}
            </strong>
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
            <button
              type="button"
              className="live-sel-btn"
              disabled={busy}
              onClick={() => {
                const list = liveSelectedParts.map((p) => p.designator).join(", ");
                void startOrSendPrompt({
                  text: `检查当前画布选中器件 ${list} 的立创基础库状态、耐压/温区裕量与低成本基础库替代建议`,
                });
              }}
            >
              查基础库
            </button>
            <button
              type="button"
              className="live-sel-btn"
              disabled={busy}
              onClick={() => {
                const first = liveSelectedParts[0];
                setPrompt(
                  `帮我把当前画布选中的 ${first.designator}${first.name ? ` (${first.name})` : ""} 换成国产现货或立创基础库替代料（可附候选 C 编号或贴入手册截图），自动核算 1.2x 耐压与分压电阻`,
                );
              }}
            >
              换国产替代
            </button>
            <button
              type="button"
              className="live-sel-btn"
              disabled={highlighting}
              onClick={() =>
                void handleHighlightLiveCanvas(
                  liveSelectedParts.map((p) => ({
                    designator: p.designator,
                    level: "warn" as const,
                  })),
                  "schematic",
                )
              }
            >
              高亮
            </button>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div className={`mii-app ${embedMode ? "embed-mode" : ""}`}>
      {/* 1. Left Collapsible MiiMiao Sidebar (hidden in JLCEDA ?embed=eda side panel) */}
      {!embedMode && (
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
      )}

      {/* 2. Center Primary Surface */}
      <main className="chat-surface">
        {embedMode && (
          <header className="embed-topbar">
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <div className="brand-mark" style={{ width: 22, height: 22, borderRadius: 6 }}>
                <Cpu size={13} />
              </div>
              <strong style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>PCB ECO Agent</strong>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                className="c-chip"
                style={{ height: 26, padding: "0 7px", fontSize: 11 }}
                onClick={handleNewTask}
              >
                <Plus size={12} />
                新建
              </button>
              {liveEdaStatus?.preferredUserSessionId && (
                <button
                  type="button"
                  className="c-chip"
                  style={{ height: 26, padding: "0 7px", fontSize: 11 }}
                  disabled={attachingLiveEda}
                  onClick={() => void handleAttachLiveEda()}
                >
                  <RefreshCw size={11} className={attachingLiveEda ? "spin" : undefined} />
                  {attachingLiveEda ? "同步" : "同步"}
                </button>
              )}
              {artifacts.length > 0 && (
                <button
                  type="button"
                  className={`c-chip ${docOpen ? "active" : ""}`}
                  style={{ height: 26, padding: "0 7px", fontSize: 11 }}
                  onClick={() => setDocOpen((v) => !v)}
                >
                  产物 ({artifacts.length})
                </button>
              )}
              {canModifyHostIFrame && (
                <button
                  type="button"
                  className="c-chip"
                  style={{ height: 26, padding: "0 7px", fontSize: 11 }}
                  title={dockSide === "right" ? "一键贴左停靠（免拖动）" : "一键贴右停靠（免拖动）"}
                  onClick={() => {
                    const nextSide = dockSide === "right" ? "left" : "right";
                    setDockSide(nextSide);
                    void window.eda?.sys_IFrame
                      ?.modifyIFrame?.("pcb-eco-agent-panel", {
                        x: nextSide === "left" ? 16 : 99999,
                        y: 64,
                      })
                      .catch(() => false);
                  }}
                >
                  {dockSide === "right" ? "靠左" : "靠右"}
                </button>
              )}
              <button
                type="button"
                className="c-chip"
                style={{ height: 26, padding: "0 7px", fontSize: 11 }}
                title="在系统浏览器独立窗口打开（120Hz 原生拖动）"
                onClick={() => {
                  const base = getApiBase() || window.location.origin;
                  const targetUrl = `${base}/?embed=eda&autoAttach=1`;
                  if (typeof window.eda?.sys_Window?.open === "function") {
                    void window.eda.sys_Window.open(targetUrl);
                  } else {
                    window.open(targetUrl, "_blank");
                  }
                }}
              >
                <ExternalLink size={11} />
                独立窗
              </button>
            </div>
          </header>
        )}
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
                  <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--ink-2)" }}>
                        方式 A · Streamable HTTP MCP（推荐 · 与本地 :3180 工作台及跨端 Agent 共享）
                      </div>
                      <pre className="code-block">
                        {JSON.stringify(
                          {
                            mcpServers: {
                              "pcb-eco-agent-http": {
                                url: boot.mcpHttpUrl ?? "http://localhost:3180/mcp",
                              },
                            },
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--ink-2)" }}>
                        方式 B · Stdio MCP Server（Claude Code / Codex / Antigravity / Cursor 本地子进程）
                      </div>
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
            </div>
          </>
        ) : activeConvId === null ? (
          /* Agent Home Surface */
          <div className="surface-scroll">
            <div className="home-hero">
              <div className="home-greeting">
                <h1>把 .eprj3 交给 Agent，跑完供应链齐套与改图闭环</h1>
                <p>
                  基于嘉立创EDA CLI · 跨手册分压重算 · 计划批准与 0 漂移交付核对
                </p>
              </div>

              {!embedMode && (
                <div className="home-live-bar">
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: liveWindowTitle ? "#10b981" : "#a1a1aa",
                        flexShrink: 0,
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {liveWindowTitle
                          ? `已检测到嘉立创EDA窗口：${liveWindowTitle}`
                          : "未检测到运行中的嘉立创EDA专业版窗口"}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>
                        {boot?.edaExtensionAvailable
                          ? "支持浏览器直连当前画布，或导入 .eext 插件直接在嘉立创EDA软件内呼出侧栏"
                          : "支持直接连接本地打开的嘉立创EDA专业版窗口或加载下方 .eprj3 示例"}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {liveWindowTitle && (
                      <button
                        type="button"
                        className="plan-btn plan-btn-primary"
                        style={{
                          fontSize: 12,
                          padding: "6px 12px",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          whiteSpace: "nowrap",
                        }}
                        disabled={attachingLiveEda}
                        onClick={() => void handleAttachLiveEda()}
                      >
                        <Link2 size={13} />
                        {attachingLiveEda ? "正在直连..." : "一键直连当前窗口"}
                      </button>
                    )}
                    {boot?.edaExtensionAvailable && boot.edaExtensionDownloadUrl && (
                      <a
                        href={apiUrl(boot.edaExtensionDownloadUrl)}
                        download={boot.edaExtensionFilename ?? "pcb-eco-agent_v0.1.2.eext"}
                        className="plan-btn"
                        style={{
                          textDecoration: "none",
                          fontSize: 12,
                          padding: "6px 11px",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          whiteSpace: "nowrap",
                        }}
                        title="在嘉立创EDA 高级 (A) → 扩展管理器... → 导入扩展，选择此 .eext 文件"
                      >
                        <Download size={13} />
                        下载嘉立创插件 (.eext)
                      </a>
                    )}
                  </div>
                </div>
              )}

              {liveSelectionStrip}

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
                compactEmbed={embedMode}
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
                  <span>{embedMode ? "快捷实测场景" : "典型工程实战场景（点击直接发起）"}</span>
                  {secondaryStarters.length > 0 && (
                    <button
                      type="button"
                      className="c-chip"
                      style={{ height: 24, padding: "0 9px", fontSize: 11 }}
                      onClick={() => setShowAllStarters((v) => !v)}
                    >
                      {showAllStarters
                        ? "收起进阶/异常场景"
                        : `展开更多多变体与异常门禁 (${secondaryStarters.length})`}
                      {showAllStarters ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                  )}
                </div>
                <div className="starter-grid">
                  {visibleStarters.map((s) => {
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
            {!embedMode && (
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
                  <div className="dual-pill" title="切换极简视图与工程师专业审计视图">
                    <button
                      type="button"
                      className={viewMode === "maker" ? "active" : ""}
                      onClick={() => setViewMode("maker")}
                    >
                      极简视图
                    </button>
                    <button
                      type="button"
                      className={viewMode === "engineer" ? "active" : ""}
                      onClick={() => setViewMode("engineer")}
                    >
                      专业审计
                    </button>
                  </div>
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
            )}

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
                        viewMode={viewMode}
                        docOpen={docOpen}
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
                      viewMode={viewMode}
                      docOpen={docOpen}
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
              {liveSelectionStrip}
              {(isLiveEmptyCanvas || contextualFollowups.length > 0) && (
                <div className="center-col">
                  <div className="followup-row">
                    {isLiveEmptyCanvas
                      ? liveEdaStatus?.preferredUserSessionId && (
                          <button
                            type="button"
                            className="followup-pill"
                            disabled={busy || attachingLiveEda}
                            onClick={() => void handleAttachLiveEda()}
                          >
                            {attachingLiveEda ? "正在重新同步..." : "↻ 重新同步当前嘉立创窗口"}
                          </button>
                        )
                      : contextualFollowups.map((s) => (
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
              )}
              {liveSelectionStrip}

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
                compactEmbed={embedMode}
                frozenTools={boot?.frozenMcpTools ?? []}
                starters={boot?.starters ?? []}
                datasheetImage={datasheetImage}
                onDatasheetImageChange={setDatasheetImage}
                disabled={busy}
                placeholder={
                  isLiveEmptyCanvas
                    ? "在嘉立创放好器件后点「重新同步」，或直接输入器件需求 / 贴入手册截图..."
                    : "继续追问或调整约束（例如：改成 24V 输入、输出调到 5.0V、要求 +125℃ 宽温...）"
                }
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
          compactEmbed={embedMode}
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
