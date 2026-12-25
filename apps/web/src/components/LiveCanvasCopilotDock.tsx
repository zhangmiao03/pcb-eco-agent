import { useState } from "react";
import {
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  Cpu,
  Crosshair,
  Eraser,
  ExternalLink,
  FolderOpen,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  Sparkles,
  Zap,
} from "lucide-react";
import { apiUrl } from "../apiBase";
import type { BomDiagnosticReport } from "../types";

export interface LiveUndoRecord {
  backupId: string;
  label: string;
  count: number;
  kind: "place" | "l1-costdown" | "l2-replace";
}

interface CatalogSearchHit {
  lcscId: string;
  name: string;
  partClass: string;
  footprint: string;
  manufacturer?: string;
  description?: string;
  source?: string;
}

interface LiveCanvasCopilotDockProps {
  sessionId?: string;
  hostProjectName?: string;
  projectTitle?: string;
  isEmptyCanvas: boolean;
  bomReport?: BomDiagnosticReport | null;
  embedMode: boolean;
  splitActive: boolean;
  raytracing: boolean;
  raytracePreview?: {
    available: boolean;
    renderMode?: "raytracer" | "webgpu-3d";
    dataUrl?: string;
    reason?: string;
    capturedAt?: string;
  } | null;
  lastUndo: LiveUndoRecord | null;
  onUndoChange: (next: LiveUndoRecord | null) => void;
  onRefreshLive: (overrideSessionId?: string) => Promise<void>;
  onToggleSplit: () => Promise<void>;
  onCapture3D: () => Promise<void>;
  onLocateDesignator: (designator: string, canvas: "schematic" | "pcb") => Promise<void>;
  onHighlightItems: (
    items: Array<{ designator: string; level: "error" | "warn" | "info" | "converged" | "l2" }>,
    canvas: "schematic" | "pcb",
  ) => Promise<void>;
  onClearHighlights: () => Promise<void>;
}

const QUICK_BASIC_PARTS = [
  { lcscId: "C6186", label: "AMS1117-3.3", sub: "3.3V 1A LDO · SOT-223" },
  { lcscId: "C25744", label: "10kΩ ±1%", sub: "0402 基础库电阻" },
  { lcscId: "C1525", label: "100nF 50V", sub: "0402 基础库电容" },
  { lcscId: "C19702", label: "10uF 10V", sub: "0603 基础库电容" },
];

export function LiveCanvasCopilotDock({
  sessionId,
  hostProjectName,
  projectTitle,
  isEmptyCanvas,
  bomReport,
  embedMode,
  splitActive,
  raytracing,
  raytracePreview,
  lastUndo,
  onUndoChange,
  onRefreshLive,
  onToggleSplit,
  onCapture3D,
  onLocateDesignator,
  onHighlightItems,
  onClearHighlights,
}: LiveCanvasCopilotDockProps) {
  const [statusBanner, setStatusBanner] = useState<{ kind: "ok" | "warn" | "info"; text: string } | null>(null);
  const [confirmApplyL1, setConfirmApplyL1] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [openingDemo, setOpeningDemo] = useState<"case01" | "case02" | null>(null);

  const [locateCanvas, setLocateCanvas] = useState<"schematic" | "pcb">("schematic");
  const [showAllChips, setShowAllChips] = useState(false);
  const [showPlaceDrawer, setShowPlaceDrawer] = useState(isEmptyCanvas);
  const [showL2Drawer, setShowL2Drawer] = useState(false);
  const [show3DInline, setShow3DInline] = useState(false);

  const [l2CandidateId, setL2CandidateId] = useState("C78989");
  const [l2VinInput, setL2VinInput] = useState("");
  const [l2VoutInput, setL2VoutInput] = useState("");
  const [applyingL2, setApplyingL2] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<CatalogSearchHit[]>([]);

  const [orderModal, setOrderModal] = useState<{
    mode: "smt" | "pcb" | "components";
    url: string | null;
    copied: boolean;
  } | null>(null);
  const [fetchingOrder, setFetchingOrder] = useState(false);

  const summary = bomReport?.summary;
  const items = bomReport?.items ?? [];
  const l1Items = items.filter((i) => i.action === "L1_BASIC_CONVERGE" && Boolean(i.recommendedLcscId));
  const l2Items = items.filter((i) => i.action === "L2_CROSS_MODEL_ECO");

  async function handlePlacePart(lcscId: string, label?: string) {
    setPlacingId(lcscId);
    setStatusBanner(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/place-part"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          hostProjectName,
          lcscId,
          count: 1,
        }),
      });
      const data = (await resp.json()) as {
        result?: {
          backupId: string;
          deviceName: string;
          placed: Array<{ designator: string; x: number; y: number }>;
        };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setStatusBanner({ kind: "warn", text: `放料失败：${data.error ?? resp.statusText}` });
        return;
      }
      const des = data.result.placed.map((p) => p.designator).join(", ");
      onUndoChange({
        backupId: data.result.backupId,
        label: `放件 ${des} (${lcscId})`,
        count: data.result.placed.length,
        kind: "place",
      });
      setStatusBanner({
        kind: "ok",
        text: `✓ 已直接放到当前画布：${des}（${label ?? data.result.deviceName} · ${lcscId}），并已绿圈缩放定位`,
      });
      await onRefreshLive(sessionId);
    } finally {
      setPlacingId(null);
    }
  }

  async function handleSearchBasicParts() {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setStatusBanner(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/catalog/search"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, preferBasic: true, live: true }),
      });
      const data = (await resp.json()) as { results?: CatalogSearchHit[]; items?: CatalogSearchHit[]; error?: string };
      if (!resp.ok) {
        setStatusBanner({ kind: "warn", text: `搜库失败：${data.error ?? resp.statusText}` });
        return;
      }
      const list = data.results ?? data.items ?? [];
      setSearchResults(list.slice(0, 6));
      if (list.length === 0) {
        setStatusBanner({ kind: "info", text: `未找到匹配「${q}」的立创器件，可尝试输入阻容值+封装（如 10k 0402）` });
      }
    } finally {
      setSearching(false);
    }
  }

  async function handleApplyLiveL1() {
    setMutating(true);
    setConfirmApplyL1(false);
    setStatusBanner(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/apply-live-l1"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          hostProjectName,
          target: "smt-costdown",
          syncPcb: true,
        }),
      });
      const data = (await resp.json()) as {
        result?: {
          backupId: string | null;
          appliedChanges: Array<{ designator: string }>;
          skippedChanges: Array<{ designator: string }>;
          beforeBasicRatePct: number;
          afterBasicRatePct: number;
          savedFeederFeeCny: number;
          pcbSynced: boolean;
        };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setStatusBanner({ kind: "warn", text: `直改画布失败：${data.error ?? resp.statusText}` });
        return;
      }
      const r = data.result;
      if (r.appliedChanges.length === 0) {
        setStatusBanner({ kind: "info", text: "当前画布所有可收敛器件均已处于基础库状态。" });
        return;
      }
      if (r.backupId) {
        onUndoChange({
          backupId: r.backupId,
          label: `直改降本 ${r.appliedChanges.length} 颗`,
          count: r.appliedChanges.length,
          kind: "l1-costdown",
        });
      }
      setStatusBanner({
        kind: "ok",
        text: `✓ 已当面直改 ${r.appliedChanges.length} 颗器件为基础库（基础库 ${r.beforeBasicRatePct}% → ${r.afterBasicRatePct}%，省约 ¥${r.savedFeederFeeCny}，${r.pcbSynced ? "已同步更新 PCB" : "仅原理图"}），画布已绿圈标注，可随时一键撤回`,
      });
      await onRefreshLive(sessionId);
    } finally {
      setMutating(false);
    }
  }

  async function handleApplyLiveL2(overrideCandidate?: string) {
    const cid = (overrideCandidate ?? l2CandidateId).trim().toUpperCase();
    if (!cid) return;
    setApplyingL2(true);
    setStatusBanner(null);
    try {
      const parsedVin = l2VinInput.trim() ? Number(l2VinInput.trim()) : undefined;
      const parsedVout = l2VoutInput.trim() ? Number(l2VoutInput.trim()) : undefined;
      const resp = await fetch(apiUrl("/api/v1/eda/apply-live-l2"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          hostProjectName,
          candidateLcscId: cid,
          overrideVinV: parsedVin && Number.isFinite(parsedVin) ? parsedVin : undefined,
          overrideVoutV: parsedVout && Number.isFinite(parsedVout) ? parsedVout : undefined,
          syncPcb: true,
        }),
      });
      const data = (await resp.json()) as {
        result?: {
          approved: boolean;
          committed: boolean;
          backupId: string | null;
          designator: string;
          oldIcName: string;
          newIcName: string;
          newIcLcscId: string;
          wiredPinCount: number;
          divider?: { actualVoutV: number; relativeErrorPct: number; rTopLcscId?: string; rBottomLcscId?: string };
          safetyViolations: string[];
          pcbSynced: boolean;
        };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setStatusBanner({ kind: "warn", text: `L2 换芯失败：${data.error ?? resp.statusText}` });
        return;
      }
      const r = data.result;
      if (!r.approved) {
        setStatusBanner({
          kind: "warn",
          text: `🛡️ 安全门禁拦截（原画布零改动）：${r.safetyViolations.join("；") || "耐压或温区裕量不达标"}`,
        });
        return;
      }
      if (r.backupId) {
        onUndoChange({
          backupId: r.backupId,
          label: `L2换芯 ${r.designator}→${r.newIcLcscId}`,
          count: 3,
          kind: "l2-replace",
        });
      }
      const divNote = r.divider
        ? `，分压重算 ${r.divider.rTopLcscId}/${r.divider.rBottomLcscId} (Vout=${r.divider.actualVoutV}V，误差 ${r.divider.relativeErrorPct}%)`
        : "";
      setStatusBanner({
        kind: "ok",
        text: `✓ 已当面完成 L2 跨型号换芯：${r.designator} (${r.oldIcName} → ${r.newIcName} ${r.newIcLcscId})，重连 ${r.wiredPinCount} 脚${divNote}，${r.pcbSynced ? "已同步 PCB" : "仅原理图"}，紫圈已标出，可随时一键撤回`,
      });
      await onRefreshLive(sessionId);
    } finally {
      setApplyingL2(false);
    }
  }

  async function handleUndoLast() {
    if (!lastUndo) return;
    setMutating(true);
    setStatusBanner(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/undo-live"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          backupId: lastUndo.backupId,
          sessionId,
          hostProjectName,
        }),
      });
      const data = (await resp.json()) as {
        result?: { restoredCount: number; failedCount: number; pcbSynced: boolean };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setStatusBanner({ kind: "warn", text: `撤回失败：${data.error ?? resp.statusText}` });
        return;
      }
      onUndoChange(null);
      setStatusBanner({
        kind: "info",
        text: `↩ 已撤回「${lastUndo.label}」：恢复 ${data.result.restoredCount} 颗器件${data.result.pcbSynced ? "并同步回退 PCB" : ""}，标记已清除`,
      });
      await onRefreshLive(sessionId);
    } finally {
      setMutating(false);
    }
  }

  async function handleOpenDemo(boardId: "case01" | "case02") {
    setOpeningDemo(boardId);
    setStatusBanner(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/open-demo"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ boardId }),
      });
      const data = (await resp.json()) as {
        result?: { sessionId: string; friendlyName: string };
        error?: string;
      };
      if (!resp.ok || !data.result) {
        setStatusBanner({ kind: "warn", text: `打开示范板失败：${data.error ?? resp.statusText}` });
        return;
      }
      setStatusBanner({
        kind: "ok",
        text: `✓ 已在嘉立创EDA打开示范板「${data.result.friendlyName}」，正在自动同步 BOM...`,
      });
      await onRefreshLive(data.result.sessionId);
    } finally {
      setOpeningDemo(null);
    }
  }

  async function handleFetchOrderLink(mode: "smt" | "pcb" | "components") {
    setFetchingOrder(true);
    setStatusBanner(null);
    try {
      const resp = await fetch(apiUrl("/api/v1/eda/order-url"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, mode, openInEda: false }),
      });
      const data = (await resp.json()) as { result?: { url: string | null }; error?: string };
      if (!resp.ok) {
        setStatusBanner({ kind: "warn", text: `获取下单链接失败：${data.error ?? resp.statusText}` });
        return;
      }
      const url = data.result?.url ?? null;
      setOrderModal({ mode, url, copied: false });
      if (!url) {
        setStatusBanner({ kind: "warn", text: "当前工程暂无可下单的 PCB/BOM 资料，请先打开完整板子。" });
      }
    } finally {
      setFetchingOrder(false);
    }
  }

  async function handleHighlightAllRisks() {
    const highlightPayload = [
      ...l2Items.map((i) => ({ designator: i.designator, level: "l2" as const })),
      ...l1Items.map((i) => ({ designator: i.designator, level: "warn" as const })),
    ];
    if (highlightPayload.length === 0) {
      setStatusBanner({ kind: "info", text: "当前画布没有需要标注的扩展库或风险器件。" });
      return;
    }
    await onHighlightItems(highlightPayload, locateCanvas);
    setStatusBanner({
      kind: "ok",
      text: `✓ 已在嘉立创 ${locateCanvas === "pcb" ? "PCB" : "原理图"} 标出 ${highlightPayload.length} 颗待优化器件`,
    });
  }

  const visibleChips = showAllChips ? items : items.slice(0, 12);

  return (
    <section className={`copilot-dock ${embedMode ? "embed" : ""}`}>
      {/* Row 1: Compact live board header + direct-mutate CTA */}
      <div className="copilot-head">
        <div className="copilot-title-wrap">
          <span className={`copilot-dot ${isEmptyCanvas ? "idle" : "live"}`} />
          <strong className="copilot-board-name" title={projectTitle}>
            {projectTitle || "嘉立创实时画布"}
          </strong>
          {!isEmptyCanvas && summary && (
            <span className="copilot-kpi mono">
              基础库 {summary.currentBasicRatePct}%
              {l1Items.length > 0 ? ` → ${summary.projectedBasicRatePct}%` : " ✓"}
            </span>
          )}
          {isEmptyCanvas && <span className="copilot-kpi">空画布 · 可直放</span>}
        </div>

        <div className="copilot-head-right">
          {lastUndo && (
            <button
              type="button"
              className="copilot-btn undo"
              disabled={mutating}
              onClick={() => void handleUndoLast()}
              title={`一键撤回：${lastUndo.label}`}
            >
              <RotateCcw size={11.5} />
              撤回({lastUndo.count})
            </button>
          )}
          {!isEmptyCanvas && l1Items.length > 0 && !confirmApplyL1 && (
            <button
              type="button"
              className="copilot-btn primary"
              disabled={mutating}
              onClick={() => setConfirmApplyL1(true)}
            >
              <Zap size={11.5} />
              直改画布省 ¥{summary?.estimatedFeederFeeSavedCny ?? l1Items.length * 20}
            </button>
          )}
        </div>
      </div>

      {/* Inline one-click confirmation bar for live L1 mutation */}
      {confirmApplyL1 && (
        <div className="copilot-confirm">
          <div style={{ fontSize: 11.5, lineHeight: 1.45 }}>
            将在当前嘉立创画布把 <strong>{l1Items.length} 颗</strong> 扩展库器件直接替换为立创基础库并同步 PCB（自动创建可撤回备份）。
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
            <button
              type="button"
              className="copilot-btn primary"
              disabled={mutating}
              onClick={() => void handleApplyLiveL1()}
            >
              <Check size={11.5} />
              {mutating ? "正在直改画布..." : "确认直改当前画布"}
            </button>
            <button
              type="button"
              className="copilot-btn"
              disabled={mutating}
              onClick={() => setConfirmApplyL1(false)}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* Row 2: Always-visible Canvas Action Toolbar */}
      <div className="copilot-toolbar">
        {!isEmptyCanvas && (
          <>
            <button
              type="button"
              className="copilot-tool"
              disabled={mutating}
              onClick={() => void handleHighlightAllRisks()}
              title="在嘉立创画布上用彩色圆圈标出所有扩展库/跨型号风险位号"
            >
              <Crosshair size={11.5} />
              高亮差异
            </button>
            <button
              type="button"
              className="copilot-tool"
              disabled={mutating}
              onClick={() => void onClearHighlights()}
              title="清除所有原理图与 PCB 标签页的标记圆圈"
            >
              <Eraser size={11.5} />
              清标记
            </button>
            <button
              type="button"
              className={`copilot-tool ${splitActive ? "active" : ""}`}
              onClick={() => void onToggleSplit()}
              title="原理图与 PCB 左右分屏对照"
            >
              <Columns2 size={11.5} />
              {splitActive ? "合并分屏" : "分屏"}
            </button>
            <button
              type="button"
              className={`copilot-tool ${show3DInline ? "active" : ""}`}
              disabled={raytracing}
              onClick={() => {
                setShow3DInline(true);
                void onCapture3D();
              }}
              title="一键截取当前板卡 WebGPU / 光追 3D 实体预览图"
            >
              <Box size={11.5} />
              {raytracing ? "截取3D中..." : "3D实体"}
            </button>
            <button
              type="button"
              className={`copilot-tool ${showL2Drawer ? "active" : ""}`}
              onClick={() => setShowL2Drawer((v) => !v)}
              title="缺货电源芯片非 Pin-to-Pin 跨型号换芯（自动算分压、重连引脚、同步 PCB 并支持一键撤回）"
            >
              <Cpu size={11.5} />
              L2换芯
            </button>
            <button
              type="button"
              className={`copilot-tool ${orderModal ? "active" : ""}`}
              disabled={fetchingOrder}
              onClick={() => void handleFetchOrderLink("smt")}
              title="生成嘉立创 SMT/PCB 下单链接（支持一键复制防代理阻断）"
            >
              <ShoppingCart size={11.5} />
              {fetchingOrder ? "生成中..." : "一键下单"}
            </button>
          </>
        )}
        <button
          type="button"
          className={`copilot-tool ${showPlaceDrawer ? "active" : ""}`}
          onClick={() => setShowPlaceDrawer((v) => !v)}
          title="搜索立创基础库并直接放置器件到当前画布"
        >
          <Plus size={11.5} />
          搜库直放
        </button>
      </div>

      {/* Inline feedback banner */}
      {statusBanner && (
        <div className={`copilot-banner ${statusBanner.kind}`}>{statusBanner.text}</div>
      )}

      {/* Inline L2 Cross-Model Direct Canvas Refactor Card */}
      {!isEmptyCanvas && showL2Drawer && (
        <div className="copilot-subcard accent">
          <div className="copilot-subhead">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Cpu size={12} />
              L2 缺货跨型号换芯（当面改画布 + 一键撤回）
            </span>
            <button
              type="button"
              className="copilot-mini-tab"
              onClick={() => setShowL2Drawer(false)}
            >
              收起
            </button>
          </div>
          <div className="copilot-hint">
            自动通过 <code>SCH_Netlist</code> 识别主控与反馈分压电阻，执行 1.2× 耐压门禁与 E24/E96 分压重算，通过后直接拆线换新并同步 PCB。
          </div>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            <button
              type="button"
              className={`copilot-mini-tab ${l2CandidateId === "C78989" ? "active" : ""}`}
              onClick={() => setL2CandidateId("C78989")}
            >
              SY8113BADC (C78989 · 18V/3A)
            </button>
            <button
              type="button"
              className={`copilot-mini-tab ${l2CandidateId === "C509397" ? "active" : ""}`}
              onClick={() => setL2CandidateId("C509397")}
            >
              SCT2430STER (C509397 · 40V/3A)
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.8fr 0.8fr", gap: 5 }}>
            <input
              type="text"
              className="copilot-input mono"
              placeholder="候选 C 编号 (如 C78989)"
              value={l2CandidateId}
              onChange={(e) => setL2CandidateId(e.target.value)}
            />
            <input
              type="text"
              className="copilot-input mono"
              placeholder="输入Vin(可选)"
              value={l2VinInput}
              onChange={(e) => setL2VinInput(e.target.value)}
            />
            <input
              type="text"
              className="copilot-input mono"
              placeholder="输出Vout(可选)"
              value={l2VoutInput}
              onChange={(e) => setL2VoutInput(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="copilot-btn primary"
              disabled={applyingL2 || mutating || !l2CandidateId.trim()}
              onClick={() => void handleApplyLiveL2()}
            >
              <Zap size={11.5} />
              {applyingL2 ? "正在跑门禁并直改..." : `门禁核验并直换 ${l2CandidateId.trim().toUpperCase()}`}
            </button>
          </div>
        </div>
      )}

      {/* Inline JLC Order Card (URL + Copy + Native Browser Open + Proxy Tip) */}
      {orderModal && (
        <div className="copilot-subcard">
          <div className="copilot-subhead">
            <span>嘉立创直达下单</span>
            <div style={{ display: "flex", gap: 4 }}>
              {(["smt", "pcb", "components"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`copilot-mini-tab ${orderModal.mode === m ? "active" : ""}`}
                  onClick={() => void handleFetchOrderLink(m)}
                >
                  {m === "smt" ? "SMT贴片" : m === "pcb" ? "PCB制板" : "立创配单"}
                </button>
              ))}
              <button
                type="button"
                className="copilot-mini-tab"
                onClick={() => setOrderModal(null)}
              >
                收起
              </button>
            </div>
          </div>
          {orderModal.url ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="copilot-btn primary"
                  onClick={() => {
                    if (typeof window.eda?.sys_Window?.open === "function") {
                      void window.eda.sys_Window.open(orderModal.url!);
                    } else {
                      window.open(orderModal.url!, "_blank", "noopener,noreferrer");
                    }
                  }}
                >
                  <ExternalLink size={11.5} />
                  打开下单页
                </button>
                <button
                  type="button"
                  className="copilot-btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(orderModal.url!).then(() => {
                      setOrderModal((prev) => (prev ? { ...prev, copied: true } : null));
                    });
                  }}
                >
                  {orderModal.copied ? <Check size={11.5} /> : <Copy size={11.5} />}
                  {orderModal.copied ? "已复制链接" : "复制链接"}
                </button>
              </div>
              <div className="copilot-hint">
                若浏览器报 <code>ERR_CONNECTION_CLOSED</code>，请在代理软件中将 <code>*.jlc.com</code>、<code>*.jlc-smt.com</code> 设为直连（DIRECT）后刷新。
              </div>
            </div>
          ) : (
            <div className="copilot-hint">暂未获取到下单链接。</div>
          )}
        </div>
      )}

      {/* Inline 3D Preview Card */}
      {show3DInline && (
        <div className="copilot-subcard">
          <div className="copilot-subhead">
            <span>
              PCB 3D 实体预览
              {raytracePreview?.renderMode === "webgpu-3d" ? " · WebGPU 60FPS" : ""}
              {raytracePreview?.renderMode === "raytracer" ? " · 光线追踪" : ""}
            </span>
            <button
              type="button"
              className="copilot-mini-tab"
              onClick={() => setShow3DInline(false)}
            >
              收起
            </button>
          </div>
          {raytracing ? (
            <div className="copilot-hint">正在打开嘉立创 3D 预览并抓拍实体板图...</div>
          ) : raytracePreview?.dataUrl ? (
            <img
              src={raytracePreview.dataUrl}
              alt="PCB 3D 实体预览"
              style={{
                width: "100%",
                borderRadius: 7,
                border: "1px solid var(--border-light)",
                display: "block",
              }}
            />
          ) : (
            <div className="copilot-hint">{raytracePreview?.reason ?? "暂未获取到 3D 预览图"}</div>
          )}
        </div>
      )}

      {/* Click-to-Locate Component Chips (Non-empty board) */}
      {!isEmptyCanvas && items.length > 0 && (
        <div className="copilot-subcard">
          <div className="copilot-subhead">
            <span>点击位号，画布立刻缩放飞过去定位 ({items.length})</span>
            <div style={{ display: "flex", gap: 3 }}>
              <button
                type="button"
                className={`copilot-mini-tab ${locateCanvas === "schematic" ? "active" : ""}`}
                onClick={() => setLocateCanvas("schematic")}
              >
                原理图
              </button>
              <button
                type="button"
                className={`copilot-mini-tab ${locateCanvas === "pcb" ? "active" : ""}`}
                onClick={() => setLocateCanvas("pcb")}
              >
                PCB
              </button>
            </div>
          </div>
          <div className="copilot-chip-grid">
            {visibleChips.map((it) => {
              const cls =
                it.action === "L2_CROSS_MODEL_ECO"
                  ? "l2"
                  : it.action === "L1_BASIC_CONVERGE"
                    ? "l1"
                    : "ok";
              return (
                <button
                  key={it.designator}
                  type="button"
                  className={`copilot-ref-chip ${cls}`}
                  title={`${it.designator} · ${it.name} (${it.lcscId ?? "无C号"}) · ${it.partClass}`}
                  onClick={() => {
                    void onLocateDesignator(it.designator, locateCanvas).then(() => {
                      setStatusBanner({
                        kind: "ok",
                        text: `✓ 画布已定位到 ${it.designator}（${it.name}${it.recommendedLcscId ? ` → 可换基础库 ${it.recommendedLcscId}` : ""}）`,
                      });
                    });
                  }}
                >
                  <span className="mono">{it.designator}</span>
                  {it.action === "L1_BASIC_CONVERGE" && <span className="chip-tag">降本</span>}
                  {it.action === "L2_CROSS_MODEL_ECO" && <span className="chip-tag">换芯</span>}
                </button>
              );
            })}
            {items.length > 12 && (
              <button
                type="button"
                className="copilot-ref-chip more"
                onClick={() => setShowAllChips((v) => !v)}
              >
                {showAllChips ? (
                  <>
                    <ChevronUp size={10} /> 收起
                  </>
                ) : (
                  <>
                    <ChevronDown size={10} /> +{items.length - 12}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search & Place Basic Parts + Demo Board Launcher (Always visible on empty canvas, toggleable otherwise) */}
      {(isEmptyCanvas || showPlaceDrawer) && (
        <div className="copilot-subcard accent">
          <div className="copilot-subhead">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Sparkles size={12} />
              搜立创基础库，一键放到当前画布
            </span>
            {!isEmptyCanvas && (
              <button
                type="button"
                className="copilot-mini-tab"
                onClick={() => setShowPlaceDrawer(false)}
              >
                收起
              </button>
            )}
          </div>

          <div className="copilot-search-row">
            <input
              type="text"
              className="copilot-input"
              placeholder="搜基础库，如 10k 0402、AMS1117、100nF..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSearchBasicParts();
                }
              }}
            />
            <button
              type="button"
              className="copilot-btn primary"
              disabled={searching || !searchQuery.trim()}
              onClick={() => void handleSearchBasicParts()}
            >
              <Search size={11.5} />
              {searching ? "搜库中" : "搜库"}
            </button>
          </div>

          {searchResults.length > 0 && (
            <div className="copilot-result-list">
              {searchResults.map((hit) => (
                <div key={hit.lcscId} className="copilot-result-row">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="copilot-result-name">
                      <span className="mono">{hit.lcscId}</span> · {hit.name}
                    </div>
                    <div className="copilot-result-meta">
                      {hit.partClass === "Basic Part" ? "基础库" : "扩展库"} · {hit.footprint || "封装未标注"}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="copilot-btn"
                    disabled={placingId !== null}
                    onClick={() => void handlePlacePart(hit.lcscId, hit.name)}
                  >
                    <Plus size={11} />
                    {placingId === hit.lcscId ? "放置中" : "放上画布"}
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="copilot-quick-grid">
            {QUICK_BASIC_PARTS.map((p) => (
              <button
                key={p.lcscId}
                type="button"
                className="copilot-quick-part"
                disabled={placingId !== null}
                onClick={() => void handlePlacePart(p.lcscId, p.label)}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                  <strong>{placingId === p.lcscId ? "放置中..." : `+ ${p.label}`}</strong>
                  <span className="mono" style={{ fontSize: 10, color: "var(--ink-3)" }}>
                    {p.lcscId}
                  </span>
                </div>
                <span style={{ fontSize: 10.5, color: "var(--ink-3)" }}>{p.sub}</span>
              </button>
            ))}
          </div>

          {isEmptyCanvas && (
            <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px dashed var(--border)" }}>
              <div className="copilot-hint" style={{ marginBottom: 6 }}>
                或者直接打开真实工程体验完整「BOM 降本 / 缺货换芯 / DFM 审板」：
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="copilot-btn primary"
                  disabled={openingDemo !== null}
                  onClick={() => void handleOpenDemo("case01")}
                >
                  <FolderOpen size={11.5} />
                  {openingDemo === "case01" ? "正在打开..." : "打开 22 器件降本板 (省¥280)"}
                </button>
                <button
                  type="button"
                  className="copilot-btn"
                  disabled={openingDemo !== null}
                  onClick={() => void handleOpenDemo("case02")}
                >
                  <FolderOpen size={11.5} />
                  {openingDemo === "case02" ? "正在打开..." : "打开缺货电源改版板"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
