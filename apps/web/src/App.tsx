import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Columns2,
  Cpu,
  Download,
  ExternalLink,
  GitBranch,
  GripHorizontal,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { apiUrl, getApiBase, getInitialEmbedQuery } from "./apiBase";
import { ArtifactDocPanel } from "./components/ArtifactDocPanel";
import { ComposerDock } from "./components/ComposerDock";
import { HarnessTurnCard } from "./components/HarnessTurnCard";
import { LiveCanvasCopilotDock, type LiveUndoRecord } from "./components/LiveCanvasCopilotDock";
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
} from "./types";

const PRIMARY_STARTER_IDS = new Set(["real-stm32-lanqiao", "case-02", "showcase-24v"]);

function computeContextualFollowups(
  activeConv: ConversationSummary | null,
  artifacts: HarnessArtifact[],
): { pills: string[]; isLiveEmptyCanvas: boolean } {
  const isLiveSession = Boolean(
    activeConv?.projectPath.startsWith("live-eda://") ||
      activeConv?.caseHint === "live-eda" ||
      activeConv?.title.startsWith("实时直连"),
  );
  const bomArt = [...artifacts].reverse().find((a) => a.kind === "bom_diff");
  const bomReport = bomArt?.payload as BomDiagnosticReport | undefined;

  if (isLiveSession && (!bomReport || bomReport.summary.totalBomParts === 0)) {
    return { pills: [], isLiveEmptyCanvas: true };
  }

  const hasL2 = artifacts.some((a) => a.kind === "l2_circuit");
  const hasDfm = artifacts.some((a) => a.kind === "dfm_audit");
  const dfmPill = hasDfm
    ? []
    : ["执行嘉立创 DFM 工艺审板（检查超尺寸、双面贴片、线宽与盘中孔）"];
  if (hasL2) {
    return {
      pills: [
        "如果输入电压升到 24V 还能用这颗芯片吗？",
        "如果要求 +125℃ 工业宽温工况会怎么处理？",
        ...dfmPill,
        "一键导出嘉立创 BOM / CPL / Gerber 投产下单包",
      ],
      isLiveEmptyCanvas: false,
    };
  }

  if (bomReport && bomReport.summary.l1ConvergeableParts > 0) {
    return {
      pills: [
        `把 ${bomReport.summary.l1ConvergeableParts} 颗扩展库器件批量收敛到立创基础库`,
        ...dfmPill,
        "检查主电源芯片能否跨型号替换为国产现货",
        "一键导出嘉立创 BOM / CPL / Gerber 投产下单包",
      ],
      isLiveEmptyCanvas: false,
    };
  }

  return {
    pills: [
      "扫描当前工程 BOM 基础库占比与耐压隐患",
      ...dfmPill,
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
  const [liveDrcItems, setLiveDrcItems] = useState<Array<{ title: string; detail?: string }>>([]);
  const [panelWide, setPanelWide] = useState(false);
  const [isDraggingPanel, setIsDraggingPanel] = useState(false);
  const [splitActive, setSplitActive] = useState(false);
  const [raytracing, setRaytracing] = useState(false);
  const [raytracePreview, setRaytracePreview] = useState<{
    available: boolean;
    renderMode?: "raytracer" | "webgpu-3d";
    dataUrl?: string;
    reason?: string;
    capturedAt?: string;
  } | null>(null);
  const [boundLiveSessionId, setBoundLiveSessionId] = useState<string | null>(null);
  const [hostProjectName, setHostProjectName] = useState<string | undefined>(undefined);
  const [lastLiveUndo, setLastLiveUndo] = useState<LiveUndoRecord | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [optimisticPrompt, setOptimisticPrompt] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const liveSelKeyRef = useRef("");
  const panelRectRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);

  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [showAllStarters, setShowAllStarters] = useState(false);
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
  const [orderingJlc, setOrderingJlc] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resolvingApproval, setResolvingApproval] = useState(false);
  const [datasheetImage, setDatasheetImage] = useState<DatasheetImagePayload | null>(null);

  const sseRef = useRef<EventSource | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const autoAttachedRef = useRef(false);
  const vendorInitializedRef = useRef(false);

  const fetchBootstrap = useCallback(async () => {
    const resp = await fetch(apiUrl("/api/v1/bootstrap"));
    if (!resp.ok) return;
    const data = (await resp.json()) as BootstrapPayload;
    setBoot(data);
    setProjectPath((prev) => prev || data.starters[0]?.projectPath || "");
    // Auto-default to the first configured live LLM vendor ONCE on initial mount
    if (!vendorInitializedRef.current) {
      vendorInitializedRef.current = true;
      setVendor((prev) => {
        if (prev !== "deterministic") return prev;
        const readyVendor = data.vendors.find((v) => v.apiKeyConfigured);
        return readyVendor ? readyVendor.id : prev;
      });
    }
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
    let debounceTimer: number | null = null;
    let inFlight = false;

    const syncSelected = async () => {
      if (cancelled || document.hidden || inFlight) return;
      inFlight = true;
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
        // read-only event handler never interrupts user interaction
      } finally {
        inFlight = false;
      }
    };

    const scheduleSync = () => {
      if (cancelled || busy) return;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void syncSelected();
      }, 180);
    };

    void syncSelected();

    try {
      window.eda?.pcb_Event?.addCrossProbeSelectEventListener?.("pcb_eco_cross_sel", scheduleSync);
      window.eda?.sch_Event?.addMouseEventListener?.("pcb_eco_sch_sel", "all", scheduleSync, false);
      window.eda?.pcb_Event?.addMouseEventListener?.("pcb_eco_pcb_sel", "all", scheduleSync, false);
      window.eda?.dmt_Event?.addEditorTabEventListener?.("pcb_eco_tab_sel", "toggle", scheduleSync, false);
      window.eda?.pcb_Event?.addRealTimeDrcResultEventListener?.("pcb_eco_rt_drc", "all", (_evt, props) => {
        if (cancelled) return;
        const list = Array.isArray(props) ? props : [];
        const parsed = list.slice(0, 4).map((d) => {
          const obj = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
          return {
            title: String(obj.ruleName ?? obj.type ?? obj.message ?? "实时 DRC 告警"),
            detail: obj.netName ? `网络 ${String(obj.netName)}` : undefined,
          };
        });
        setLiveDrcItems(parsed);
      });
    } catch {
      // ignore if host environment does not support optional event listeners
    }

    window.addEventListener("focus", scheduleSync);
    return () => {
      cancelled = true;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      window.removeEventListener("focus", scheduleSync);
      try {
        void window.eda?.pcb_Event?.removeEventListener?.("pcb_eco_cross_sel");
        void window.eda?.sch_Event?.removeEventListener?.("pcb_eco_sch_sel");
        void window.eda?.pcb_Event?.removeEventListener?.("pcb_eco_pcb_sel");
        void window.eda?.dmt_Event?.removeEventListener?.("pcb_eco_tab_sel");
        void window.eda?.pcb_Event?.removeEventListener?.("pcb_eco_rt_drc");
      } catch {
        // ignore cleanup errors
      }
    };
  }, [initialQuery.embedMode, busy]);

  const stopRunPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const attachRunStream = useCallback(
    (convId: string, runId: string) => {
      sseRef.current?.close();
      stopRunPolling();

      const checkRunViaPoll = async () => {
        try {
          const resp = await fetch(apiUrl(`/api/v1/runs/${encodeURIComponent(runId)}`));
          if (!resp.ok) return;
          const data = (await resp.json()) as { run?: HarnessRun };
          const status = data.run?.status;
          await fetchConversationDetail(
            convId,
            !initialQuery.embedMode && status === "completed",
          );
          if (status === "completed" || status === "failed" || status === "waiting_approval") {
            setOptimisticPrompt(null);
            setBusy(false);
            setResolvingApproval(false);
            stopRunPolling();
            if (status !== "waiting_approval") {
              sseRef.current?.close();
            }
          }
        } catch {
          // keep polling until settled
        }
      };

      // Always keep a 1.5s polling safety net so Electron app:// iframe never stalls if SSE drops
      pollTimerRef.current = window.setInterval(() => {
        void checkRunViaPoll();
      }, 1500);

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
            !initialQuery.embedMode &&
            (parsed.type === "artifact.created" || parsed.type === "run.completed");
          void fetchConversationDetail(convId, shouldOpenDoc);
          if (
            parsed.type === "run.completed" ||
            parsed.type === "run.failed" ||
            parsed.type === "approval.required"
          ) {
            setOptimisticPrompt(null);
            setBusy(false);
            setResolvingApproval(false);
            stopRunPolling();
            if (parsed.type !== "approval.required") {
              es.close();
            }
          }
        } catch {
          // ignore malformed frame
        }
      };

      es.onerror = () => {
        // Do NOT kill busy state on transient SSE drop — let polling safety net finish cleanly
        es.close();
        void checkRunViaPoll();
      };
    },
    [fetchConversationDetail, initialQuery.embedMode, stopRunPolling],
  );

  useEffect(() => {
    return () => {
      sseRef.current?.close();
      stopRunPolling();
    };
  }, [stopRunPolling]);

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
    setChatError(null);
    setBusy(true);
    setOptimisticPrompt(text);
    setPrompt("");
    setDatasheetImage(null);
    setTimeout(
      () =>
        scrollEndRef.current?.scrollIntoView({
          behavior: initialQuery.embedMode ? "auto" : "smooth",
        }),
      40,
    );

    try {
      let targetConvId = override?.forceNew ? null : activeConvId;
      const targetProj =
        override?.projectPath ??
        activeConv?.projectPath ??
        (effectiveLiveSessionId
          ? `live-eda://${effectiveLiveSessionId}/${hostProjectName || "CurrentBoard"}`
          : projectPath);
      const targetSpec = override?.specPath ?? specPath;
      const targetHint = override?.caseHint ?? activeConv?.caseHint ?? caseHint;

      const createFreshConv = async (): Promise<string> => {
        const cResp = await fetch(apiUrl("/api/v1/conversations"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectPath: targetProj,
            specPath: targetSpec,
            caseHint: targetHint,
          }),
        });
        const cData = (await cResp.json()) as { conversation?: ConversationSummary; error?: string };
        if (!cResp.ok || !cData.conversation?.conversation_id) {
          throw new Error(cData.error ?? `创建会话失败 (HTTP ${cResp.status})`);
        }
        setActiveConvId(cData.conversation.conversation_id);
        return cData.conversation.conversation_id;
      };

      if (!targetConvId) {
        targetConvId = await createFreshConv();
      }

      const sendPayload = JSON.stringify({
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
      });

      let mResp = await fetch(
        apiUrl(`/api/v1/conversations/${encodeURIComponent(targetConvId)}/messages`),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: sendPayload,
        },
      );

      // Auto-recover transparently if the old conversation was cleaned up / deleted
      if (!mResp.ok && (mResp.status === 404 || mResp.status === 500)) {
        const errBody = (await mResp.json().catch(() => ({}))) as { error?: string };
        if (/not found|不存在/i.test(errBody.error ?? "") || mResp.status === 404) {
          targetConvId = await createFreshConv();
          mResp = await fetch(
            apiUrl(`/api/v1/conversations/${encodeURIComponent(targetConvId)}/messages`),
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: sendPayload,
            },
          );
        } else {
          throw new Error(errBody.error ?? `发送失败 (HTTP ${mResp.status})`);
        }
      }

      const mData = (await mResp.json()) as { run?: HarnessRun; error?: string };
      if (!mResp.ok || !mData.run?.run_id) {
        throw new Error(mData.error ?? `AI 请求失败 (HTTP ${mResp.status})`);
      }

      await fetchConversationDetail(targetConvId, false);
      setOptimisticPrompt(null);
      attachRunStream(targetConvId, mData.run.run_id);
      setTimeout(
        () =>
          scrollEndRef.current?.scrollIntoView({
            behavior: initialQuery.embedMode ? "auto" : "smooth",
          }),
        80,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setChatError(`AI 请求未发出：${msg}（请确认本地 :3180 服务运行正常或点右上角「同步」重连）`);
      setOptimisticPrompt(null);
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

  async function handleDeleteConversation(conversationId: string) {
    const resp = await fetch(
      apiUrl(`/api/v1/conversations/${encodeURIComponent(conversationId)}`),
      { method: "DELETE" },
    );
    if (!resp.ok) return;
    if (activeConvId === conversationId) {
      handleNewTask();
    }
    await fetchBootstrap();
  }

  async function handleCleanupConversations() {
    const resp = await fetch(apiUrl("/api/v1/conversations/cleanup"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { removedIds?: string[] };
    if (activeConvId && data.removedIds?.includes(activeConvId)) {
      handleNewTask();
    }
    await fetchBootstrap();
  }

  const handleAttachLiveEda = useCallback(async (overrideSessionId?: string) => {
    setAttachingLiveEda(true);
    setHighlightMessage(null);
    try {
      let detectedHostName = hostProjectName;
      if (!overrideSessionId && typeof window.eda?.dmt_Project?.getCurrentProjectInfo === "function") {
        const info = await window.eda.dmt_Project.getCurrentProjectInfo().catch(() => null);
        const name = (info?.friendlyName || info?.name || "").trim();
        if (name) {
          detectedHostName = name;
          setHostProjectName(name);
        }
      }
      const resp = await fetch(apiUrl("/api/v1/eda/attach"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: overrideSessionId ?? (detectedHostName ? undefined : liveEdaStatus?.preferredUserSessionId ?? undefined),
          hostProjectName: overrideSessionId ? undefined : detectedHostName,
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
        liveSessionId?: string;
        friendlyName?: string;
        isEmptyCanvas?: boolean;
        bomPartsCount?: number;
      };
      if (data.liveSessionId) setBoundLiveSessionId(data.liveSessionId);
      if (data.friendlyName) setHostProjectName(data.friendlyName);
      const isEmpty = Boolean(data.isEmptyCanvas || data.bomPartsCount === 0);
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
    hostProjectName,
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

  const effectiveLiveSessionId =
    boundLiveSessionId ?? liveEdaStatus?.preferredUserSessionId ?? undefined;

  async function handleHighlightLiveCanvas(
    items: Array<{ designator: string; level: "error" | "warn" | "info" | "converged" | "l2" }>,
    canvas: "schematic" | "pcb" = "schematic",
  ) {
    setHighlighting(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/highlight"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: effectiveLiveSessionId,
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
          sessionId: effectiveLiveSessionId,
          clearOnly: true,
        }),
      });
      setHighlightMessage("已清除嘉立创实时画布上的全部指示标记。");
    } finally {
      setHighlighting(false);
    }
  }

  async function handleLocateLiveDesignator(
    designator: string,
    canvas: "schematic" | "pcb" = "schematic",
  ) {
    setHighlighting(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/locate"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: effectiveLiveSessionId,
          designator,
          canvas,
        }),
      });
      const data = (await resp.json()) as {
        result?: { pageName: string; designator: string; zoomed: boolean };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setHighlightMessage(`定位失败：${data.error ?? resp.statusText}`);
        return;
      }
      setHighlightMessage(
        `✓ 已在嘉立创 (${data.result.pageName}) 选中并缩放定位到 ${data.result.designator}`,
      );
    } finally {
      setHighlighting(false);
    }
  }

  async function handleTriggerJlcOrder(mode: "smt" | "components" | "pcb" = "smt") {
    setOrderingJlc(true);
    setHighlightMessage(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/order-url"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: effectiveLiveSessionId,
          mode,
          openInEda: true,
        }),
      });
      const data = (await resp.json()) as {
        result?: { ok: boolean; url: string | null; openedInEda: boolean };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setHighlightMessage(`下单链接生成失败：${data.error ?? resp.statusText}`);
        return;
      }
      if (data.result.url) {
        if (!data.result.openedInEda) {
          window.open(data.result.url, "_blank", "noopener,noreferrer");
        }
        setHighlightMessage("✓ 已生成嘉立创最新料号核价下单链接并尝试在 EDA 中打开。");
      } else {
        setHighlightMessage("未能自动生成嘉立创下单链接，请先在嘉立创EDA中打开带有效 PCB/BOM 的工程。");
      }
    } finally {
      setOrderingJlc(false);
    }
  }

  function getCurrentPanelRect(): { x: number; y: number; width: number; height: number } {
    if (panelRectRef.current) return panelRectRef.current;
    const vp = window.eda?.sys_Window?.getViewportSize?.();
    const width = panelWide ? 620 : 420;
    const height = vp?.height ? Math.max(520, Math.min(760, vp.height - 96)) : 680;
    let init = {
      x: vp?.width ? Math.max(16, vp.width - width - 16) : 16,
      y: 64,
      width,
      height,
    };
    try {
      const raw = window.localStorage.getItem("pcb_eco_panel_rect");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<typeof init>;
        if (typeof parsed.x === "number" && parsed.x < 10_000) {
          init = {
            x: parsed.x,
            y: typeof parsed.y === "number" ? parsed.y : init.y,
            width: typeof parsed.width === "number" ? parsed.width : init.width,
            height: typeof parsed.height === "number" ? parsed.height : init.height,
          };
        }
      }
    } catch {
      // ignore
    }
    panelRectRef.current = init;
    return init;
  }

  function applyPanelRect(next: { x: number; y: number; width: number; height: number }) {
    panelRectRef.current = next;
    try {
      window.localStorage.setItem("pcb_eco_panel_rect", JSON.stringify(next));
    } catch {
      // ignore
    }
    void window.eda?.sys_IFrame
      ?.modifyIFrame?.("pcb-eco-agent-panel", next)
      .catch(() => false);
  }

  function startPanelDrag(e: React.PointerEvent<HTMLDivElement>) {
    if (!canModifyHostIFrame || e.button !== 0) return;
    e.preventDefault();
    const dragTarget = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      dragTarget.setPointerCapture?.(pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    const startRect = getCurrentPanelRect();
    const startScreenX = e.screenX;
    const startScreenY = e.screenY;
    const vp = window.eda?.sys_Window?.getViewportSize?.();
    const maxX = vp?.width ? Math.max(24, vp.width - 140) : 2000;
    const maxY = vp?.height ? Math.max(64, vp.height - 90) : 1200;

    setIsDraggingPanel(true);
    let rafId = 0;
    let pending = startRect;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.screenX - startScreenX;
      const dy = ev.screenY - startScreenY;
      pending = {
        ...startRect,
        x: Math.round(Math.max(8, Math.min(maxX, startRect.x + dx))),
        y: Math.round(Math.max(32, Math.min(maxY, startRect.y + dy))),
      };
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          applyPanelRect(pending);
        });
      }
    };

    const onUp = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      applyPanelRect(pending);
      setIsDraggingPanel(false);
      try {
        dragTarget.releasePointerCapture?.(pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  async function handleToggleSplitScreen() {
    const nextMode = splitActive ? "merge" : "split";
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/split-screen"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: effectiveLiveSessionId,
          mode: nextMode,
        }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { result?: { splitActive?: boolean } };
      setSplitActive(Boolean(data.result?.splitActive));
    } catch {
      // ignore transient error
    }
  }

  async function handleCaptureRayTracer() {
    setRaytracing(true);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/raytracer-preview"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: effectiveLiveSessionId,
        }),
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        result?: {
          available: boolean;
          renderMode?: "raytracer" | "webgpu-3d";
          dataUrl?: string;
          reason?: string;
          capturedAt?: string;
        };
      };
      if (data.result) setRaytracePreview(data.result);
    } finally {
      setRaytracing(false);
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

  const liveDrcStrip =
    embedMode && liveDrcItems.length > 0 ? (
      <div className="center-col">
        <div className="live-drc-strip">
          <div style={{ fontWeight: 600 }}>
            ⚠️ 实时 DRC 检出 {liveDrcItems.length} 项违规：{liveDrcItems[0]?.title}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="live-sel-btn"
              disabled={busy}
              onClick={() => {
                const summary = liveDrcItems.map((d) => `${d.title}${d.detail ? `(${d.detail})` : ""}`).join("；");
                void startOrSendPrompt({
                  text: `刚在嘉立创实时 DRC 触发以下违规：${summary}。请结合当前工程的 DFM 工艺标准与封装间距分析原因并给出修复建议。`,
                });
              }}
            >
              AI 诊断修复
            </button>
            <button
              type="button"
              className="live-sel-btn"
              onClick={() => setLiveDrcItems([])}
            >
              忽略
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

            <div className="task-section-label" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingRight: 10 }}>
              <span>任务会话 ({boot?.conversations.length ?? 0})</span>
              {(boot?.conversations.filter((c) => c.projectPath.startsWith("live-eda://")).length ?? 0) > 1 && (
                <button
                  type="button"
                  className="task-cleanup-btn"
                  onClick={() => void handleCleanupConversations()}
                  title="合并去重多余的实时窗口会话，仅保留最新一条"
                >
                  清理重复
                </button>
              )}
            </div>
            <div className="task-list">
              {(boot?.conversations ?? []).map((c) => (
                <div key={c.conversation_id} className="task-row-wrap">
                  <button
                    type="button"
                    className={`task-row ${activeConvId === c.conversation_id ? "active" : ""}`}
                    onClick={() => {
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
                  <button
                    type="button"
                    className="task-del-btn"
                    aria-label={`删除会话 ${c.title}`}
                    title="删除会话"
                    onClick={() => void handleDeleteConversation(c.conversation_id)}
                  >
                    <X size={12} />
                  </button>
                </div>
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
                HardwareAudit/v1 · 确定性硬件内核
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
          </div>
        )}
        </aside>
      )}

      {/* 2. Center Primary Surface */}
      <main className="chat-surface">
        {embedMode && (
          <header className="embed-topbar">
            <div
              className={canModifyHostIFrame ? `embed-drag-handle ${isDraggingPanel ? "dragging" : ""}` : ""}
              style={!canModifyHostIFrame ? { display: "flex", alignItems: "center", gap: 6, minWidth: 0 } : undefined}
              onPointerDown={startPanelDrag}
              title={canModifyHostIFrame ? "按住实时平滑拖动浮窗位置" : "PCB ECO Agent"}
            >
              {canModifyHostIFrame && <GripHorizontal size={13} color="var(--ink-3)" />}
              <div className="brand-mark" style={{ width: 20, height: 20, borderRadius: 6 }}>
                <Cpu size={12} />
              </div>
              <strong style={{ fontSize: 12, whiteSpace: "nowrap" }}>PCB ECO</strong>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                className="c-chip"
                style={{ height: 24, padding: "0 6px", fontSize: 10.5 }}
                onClick={handleNewTask}
              >
                <Plus size={11} />
                新建
              </button>
              {liveEdaStatus?.preferredUserSessionId && (
                <>
                  <button
                    type="button"
                    className="c-chip"
                    style={{ height: 24, padding: "0 6px", fontSize: 10.5 }}
                    disabled={attachingLiveEda}
                    onClick={() => void handleAttachLiveEda()}
                    title="重扫当前嘉立创窗口 BOM 与 DFM"
                  >
                    <RefreshCw size={10.5} className={attachingLiveEda ? "spin" : undefined} />
                    同步
                  </button>
                  <button
                    type="button"
                    className={`c-chip ${splitActive ? "active" : ""}`}
                    style={{ height: 24, padding: "0 6px", fontSize: 10.5 }}
                    onClick={() => void handleToggleSplitScreen()}
                    title={splitActive ? "合并分屏" : "一键左右分屏对照原理图与 PCB"}
                  >
                    <Columns2 size={10.5} />
                    分屏
                  </button>
                </>
              )}
              {artifacts.length > 0 && (
                <button
                  type="button"
                  className={`c-chip ${docOpen ? "active" : ""}`}
                  style={{ height: 24, padding: "0 6px", fontSize: 10.5 }}
                  onClick={() => setDocOpen((v) => !v)}
                >
                  产物({artifacts.length})
                </button>
              )}
              {canModifyHostIFrame && (
                <>
                  <button
                    type="button"
                    className="c-chip"
                    style={{ height: 24, padding: "0 6px", fontSize: 10.5 }}
                    title={dockSide === "right" ? "基于视口尺寸精确贴左" : "基于视口尺寸精确贴右"}
                    onClick={() => {
                      const nextSide = dockSide === "right" ? "left" : "right";
                      setDockSide(nextSide);
                      const cur = getCurrentPanelRect();
                      const vp = window.eda?.sys_Window?.getViewportSize?.();
                      const x = nextSide === "left" ? 16 : vp?.width ? Math.max(16, vp.width - cur.width - 16) : 16;
                      applyPanelRect({ ...cur, x, y: 64 });
                    }}
                  >
                    {dockSide === "right" ? "贴左" : "贴右"}
                  </button>
                  <button
                    type="button"
                    className="c-chip"
                    style={{ height: 24, padding: "0 5px", fontSize: 10.5 }}
                    title={panelWide ? "切换窄侧栏 (420px)" : "展开宽栏对照 (620px)"}
                    onClick={() => {
                      const nextWide = !panelWide;
                      setPanelWide(nextWide);
                      const cur = getCurrentPanelRect();
                      const width = nextWide ? 620 : 420;
                      const vp = window.eda?.sys_Window?.getViewportSize?.();
                      const maxX = vp?.width ? Math.max(16, vp.width - width - 16) : cur.x;
                      applyPanelRect({ ...cur, width, x: Math.min(cur.x, maxX) });
                    }}
                  >
                    {panelWide ? <Minimize2 size={10.5} /> : <Maximize2 size={10.5} />}
                  </button>
                </>
              )}
              <button
                type="button"
                className="c-chip"
                style={{ height: 24, padding: "0 6px", fontSize: 10.5 }}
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
                <ExternalLink size={10.5} />
                独立
              </button>
            </div>
          </header>
        )}
        {activeConvId === null ? (
          /* Agent Home Surface */
          <div className="surface-scroll">
            <div className="home-hero">
              <div className="home-greeting">
                <h1>把 .eprj3 交给 Agent，跑完供应链齐套与改图闭环</h1>
                <p>
                  基于嘉立创EDA CLI · 跨手册分压重算 · 计划批准与 0 漂移交付核对
                </p>
              </div>

              {!embedMode && boot?.edaExtensionAvailable && boot.edaExtensionDownloadUrl && (
                <div className="home-live-bar">
                  <div style={{ flex: "1 1 260px", minWidth: 220 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      在嘉立创EDA专业版内使用？
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--ink-3)", marginTop: 2 }}>
                      安装 .eext 扩展后，打开侧栏即可自动关联当前画板（无需手动直连）
                    </div>
                  </div>
                  <a
                    href={apiUrl(boot.edaExtensionDownloadUrl)}
                    download={boot.edaExtensionFilename ?? "pcb-eco-agent_v0.1.2.eext"}
                    className="plan-btn"
                    style={{
                      textDecoration: "none",
                      fontSize: 12,
                      padding: "6px 12px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      whiteSpace: "nowrap",
                      flexShrink: 0,
                    }}
                    title="在嘉立创EDA 高级 (A) → 扩展管理器... → 导入扩展，选择此 .eext 文件"
                  >
                    <Download size={13} />
                    下载嘉立创插件 (.eext)
                  </a>
                </div>
              )}

              {embedMode && effectiveLiveSessionId && (
                <LiveCanvasCopilotDock
                  sessionId={effectiveLiveSessionId}
                  hostProjectName={hostProjectName}
                  projectTitle={hostProjectName ?? "当前嘉立创画布"}
                  isEmptyCanvas={true}
                  bomReport={null}
                  embedMode={true}
                  splitActive={splitActive}
                  raytracing={raytracing}
                  raytracePreview={raytracePreview}
                  lastUndo={lastLiveUndo}
                  onUndoChange={setLastLiveUndo}
                  onRefreshLive={handleAttachLiveEda}
                  onToggleSplit={handleToggleSplitScreen}
                  onCapture3D={handleCaptureRayTracer}
                  onLocateDesignator={handleLocateLiveDesignator}
                  onHighlightItems={handleHighlightLiveCanvas}
                  onClearHighlights={handleClearLiveHighlights}
                />
              )}

              {liveDrcStrip}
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
                {effectiveLiveSessionId &&
                  (embedMode ||
                    activeConv?.projectPath.startsWith("live-eda://") ||
                    activeConv?.caseHint === "live-eda" ||
                    activeConv?.title.startsWith("实时直连")) && (
                    <LiveCanvasCopilotDock
                      sessionId={effectiveLiveSessionId}
                      hostProjectName={hostProjectName}
                      projectTitle={
                        hostProjectName ??
                        activeConv?.title.replace(/^实时直连\s*·\s*/, "") ??
                        "嘉立创实时窗口"
                      }
                      isEmptyCanvas={isLiveEmptyCanvas}
                      bomReport={
                        ([...artifacts].reverse().find((a) => a.kind === "bom_diff")?.payload as
                          | BomDiagnosticReport
                          | undefined) ?? null
                      }
                      embedMode={embedMode}
                      splitActive={splitActive}
                      raytracing={raytracing}
                      raytracePreview={raytracePreview}
                      lastUndo={lastLiveUndo}
                      onUndoChange={setLastLiveUndo}
                      onRefreshLive={handleAttachLiveEda}
                      onToggleSplit={handleToggleSplitScreen}
                      onCapture3D={handleCaptureRayTracer}
                      onLocateDesignator={handleLocateLiveDesignator}
                      onHighlightItems={handleHighlightLiveCanvas}
                      onClearHighlights={handleClearLiveHighlights}
                    />
                  )}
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

                {optimisticPrompt && (
                  <>
                    <div className="msg-user-row">
                      <div className="msg-user-bubble">{optimisticPrompt}</div>
                    </div>
                    <div className="copilot-banner info">
                      ⏳ 正在连接模型并调用嘉立创实时工具，请稍候...
                    </div>
                  </>
                )}

                <div ref={scrollEndRef} />
              </div>
            </div>

            <div className="composer-dock">
              {chatError && (
                <div className="center-col" style={{ marginBottom: 6 }}>
                  <div className="copilot-banner warn">{chatError}</div>
                </div>
              )}
              {liveDrcStrip}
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
                onSubmit={() => void startOrSendPrompt()}
              />
            </div>
          </>
        )}
      </main>

      {/* 3. Right Resizable MiiMiao DocPanel Artifact Inspector */}
      {activeConvId !== null && (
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
          onLocateDesignator={(des) => void handleLocateLiveDesignator(des)}
          onTriggerJlcOrder={(mode) => void handleTriggerJlcOrder(mode)}
          orderingJlc={orderingJlc}
          onCaptureRayTracer={() => void handleCaptureRayTracer()}
          raytracing={raytracing}
          raytracePreview={raytracePreview}
        />
      )}
    </div>
  );
}
