import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  Eye,
  FolderOpen,
  Link2,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import type {
  DatasheetImagePayload,
  HarnessExecutionPolicy,
  LiveEdaConnectionStatus,
  ReasoningEffortLevel,
  StarterScenario,
  VendorInfo,
  VendorModelInfo,
} from "../types";

interface Props {
  prompt: string;
  onPromptChange: (val: string) => void;
  projectPath: string;
  onProjectPathChange: (path: string, specPath?: string, caseHint?: string) => void;
  executionPolicy: HarnessExecutionPolicy;
  onExecutionPolicyChange: (policy: HarnessExecutionPolicy) => void;
  vendor: string;
  onVendorChange: (vendor: string) => void;
  modelOverride: string;
  onModelOverrideChange: (model: string) => void;
  effort: ReasoningEffortLevel;
  onEffortChange: (effort: ReasoningEffortLevel) => void;
  baseUrlOverride: string;
  onBaseUrlOverrideChange: (url: string) => void;
  sessionApiKey: string;
  onSessionApiKeyChange: (key: string) => void;
  vendors: VendorInfo[];
  vendorModels: VendorModelInfo[];
  vendorModelsSource?: "live-api" | "curated-fallback";
  loadingModels?: boolean;
  onRefreshModels?: () => void;
  liveEdaStatus?: LiveEdaConnectionStatus | null;
  attachingLiveEda?: boolean;
  onAttachLiveEda?: () => void;
  compactEmbed?: boolean;
  frozenTools: string[];
  starters: StarterScenario[];
  datasheetImage?: DatasheetImagePayload | null;
  onDatasheetImageChange?: (img: DatasheetImagePayload | null) => void;
  disabled?: boolean;
  placeholder?: string;
  popoverPlacement?: "up" | "down";
  onSubmit: () => void;
}

const POLICY_LABELS: Record<HarnessExecutionPolicy, string> = {
  plan_approval: "计划与批准",
  auto_execute: "自动执行",
  read_only: "仅只读诊断",
};

const EFFORT_LABELS: Record<ReasoningEffortLevel, string> = {
  low: "低速快响 (low)",
  high: "深度推理 (high)",
  max: "极致推演 (max)",
};

function formatCtx(ctx?: number): string {
  if (!ctx) return "";
  if (ctx >= 1_000_000) return "1M";
  return `${Math.round(ctx / 1000)}K`;
}

export function ComposerDock({
  prompt,
  onPromptChange,
  projectPath,
  onProjectPathChange,
  executionPolicy,
  onExecutionPolicyChange,
  vendor,
  onVendorChange,
  modelOverride,
  onModelOverrideChange,
  effort,
  onEffortChange,
  baseUrlOverride,
  onBaseUrlOverrideChange,
  sessionApiKey,
  onSessionApiKeyChange,
  vendors,
  vendorModels,
  vendorModelsSource,
  loadingModels,
  onRefreshModels,
  liveEdaStatus,
  attachingLiveEda,
  onAttachLiveEda,
  compactEmbed = false,
  frozenTools: _frozenTools,
  starters,
  datasheetImage,
  onDatasheetImageChange,
  disabled,
  placeholder,
  popoverPlacement = "up",
  onSubmit,
}: Props) {
  const [openPopover, setOpenPopover] = useState<"project" | "policy" | "model" | null>(
    null,
  );
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function readImageFile(file: File) {
    if (!onDatasheetImageChange) return;
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return;
      onDatasheetImageChange({
        mimeType: m[1],
        base64: m[2],
        label: file.name || "clipboard-screenshot.png",
        dataUrl,
      });
    };
    reader.readAsDataURL(file);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    readImageFile(file);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    if (!onDatasheetImageChange) return;
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((item) => item.type.startsWith("image/"));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    readImageFile(file);
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    if (!onDatasheetImageChange) return;
    if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
      e.preventDefault();
      if (!isDraggingFile) setIsDraggingFile(true);
    }
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingFile(false);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    setIsDraggingFile(false);
    if (!onDatasheetImageChange) return;
    const file = Array.from(e.dataTransfer?.files ?? []).find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    readImageFile(file);
  }

  useEffect(() => {
    if (!openPopover) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPopover(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openPopover]);

  const popoverCls = `popover-card ${popoverPlacement === "down" ? "down" : ""}`;

  const selectedVendorObj = vendors.find((v) => v.id === vendor);
  const effectiveModelId = modelOverride.trim() || selectedVendorObj?.defaultModel || "";
  const activeModelMeta =
    vendorModels.find((m) => m.id === effectiveModelId) ??
    selectedVendorObj?.curatedModels?.find((m) => m.id === effectiveModelId);

  const vendorLabel =
    vendor === "deterministic"
      ? "确定性内核"
      : `${activeModelMeta?.name ?? effectiveModelId}`;

  const isLiveBound = projectPath.startsWith("live-eda://");
  const shortLiveName = isLiveBound ? projectPath.split("/").slice(-1)[0] || "实时窗口" : "";
  const shortProject = isLiveBound
    ? `已直连：${shortLiveName}`
    : projectPath
      ? projectPath.split("/").slice(-2).join("/")
      : "未绑定 .eprj3";

  const liveUserSession = liveEdaStatus?.sessions.find(
    (s) => s.sessionId === liveEdaStatus.preferredUserSessionId,
  );
  const liveWindowTitle = liveUserSession?.title
    ? liveUserSession.title.split("|")[0].trim()
    : null;

  return (
    <div className="composer-wrap">
      {/* Popover: Project Path Switcher */}
      {openPopover === "project" && (
        <div className={popoverCls}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
            绑定目标嘉立创EDA工程 (.eprj3) 或直连实时窗口
          </div>
          <input
            className="input mono"
            value={projectPath}
            onChange={(e) => onProjectPathChange(e.target.value)}
            placeholder="/path/to/project.eprj3"
          />
          {liveEdaStatus?.connected && liveUserSession && onAttachLiveEda && (
            <button
              type="button"
              className="plan-btn plan-btn-primary"
              style={{
                width: "100%",
                marginTop: 8,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                borderRadius: 8,
              }}
              disabled={attachingLiveEda}
              onClick={() => {
                setOpenPopover(null);
                onAttachLiveEda();
              }}
            >
              <Link2 size={13} />
              {attachingLiveEda
                ? "正在读取嘉立创实时窗口..."
                : `直连读取当前窗口：${liveWindowTitle ?? liveUserSession.sessionId.slice(0, 8)}`}
            </button>
          )}
          <div style={{ fontSize: 11.5, color: "var(--ink-3)", margin: "10px 0 6px" }}>
            快捷切换内置真机工程：
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {starters.slice(0, 3).map((s) => (
              <button
                key={s.id}
                type="button"
                className="plan-btn"
                style={{ textAlign: "left", borderRadius: 8, padding: "6px 10px", fontSize: 12 }}
                onClick={() => {
                  onProjectPathChange(s.projectPath, s.specPath, s.id);
                  setOpenPopover(null);
                }}
              >
                <strong>{s.tag}</strong> ·{" "}
                <span className="mono" style={{ color: "var(--ink-3)" }}>
                  {s.projectPath.split("/").slice(-2).join("/")}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Popover: Execution Policy (+ Menu) */}
      {openPopover === "policy" && (
        <div className={popoverCls} style={{ width: 320 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
            Harness 执行与审批策略
          </div>
          {(
            [
              {
                id: "plan_approval",
                title: "计划与批准 (ExecutionPlan/v1)",
                desc: "诊断后生成红绿变更计划并暂停，经你批准后再写入 .eprj3",
              },
              {
                id: "auto_execute",
                title: "自动闭环执行",
                desc: "门禁通过后直接产出工程并运行 HardwareAudit/v1 独立审核",
              },
              {
                id: "read_only",
                title: "仅只读诊断",
                desc: "只扫描 BOM 基础库与电气裕量，禁止任何写入工具",
              },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              className="task-row"
              style={{
                background: executionPolicy === item.id ? "#efefef" : "transparent",
                marginBottom: 4,
              }}
              onClick={() => {
                onExecutionPolicyChange(item.id);
                setOpenPopover(null);
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>{item.title}</div>
                <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>{item.desc}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Popover: Model & BYOK Selector (10 Vendors + Live /v1/models + Effort) */}
      {openPopover === "model" && (
        <div className={popoverCls} style={{ width: 470 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
            选择全球 10 家模型厂商（动态模型发现 · Fail-Closed 不静默回退）
          </div>
          <div
            style={{
              maxHeight: 175,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 3,
              margin: "8px 0",
            }}
          >
            <button
              type="button"
              className="task-row"
              style={{
                background: vendor === "deterministic" ? "#efefef" : "transparent",
                padding: "7px 9px",
              }}
              onClick={() => {
                onVendorChange("deterministic");
                setOpenPopover(null);
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                  确定性工程内核 (deterministic-v1)
                </div>
                <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
                  零 API 密钥 · 精确电路公式与规则推理基线
                </div>
              </div>
              <span className="badge badge-ok">就绪</span>
            </button>
            {vendors.map((v) => {
              const ready = v.apiKeyConfigured || (vendor === v.id && sessionApiKey.trim().length > 0);
              return (
                <button
                  key={v.id}
                  type="button"
                  className="task-row"
                  style={{
                    background: vendor === v.id ? "#efefef" : "transparent",
                    padding: "7px 9px",
                  }}
                  onClick={() => onVendorChange(v.id)}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>{v.displayName}</div>
                    <div className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                      {v.defaultModel} · {v.envApiKey}
                    </div>
                  </div>
                  <span className={`badge ${ready ? "badge-ok" : "badge-muted"}`}>
                    {ready ? "已就绪" : "需密钥"}
                  </span>
                </button>
              );
            })}
          </div>

          {vendor !== "deterministic" && (
            <div
              style={{
                borderTop: "1px solid var(--border-light)",
                paddingTop: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {/* Dynamic Model Selector Pills */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--ink-2)" }}>
                  可用模型（
                  {vendorModelsSource === "live-api" ? "Live /v1/models 实时拉取" : "内置推荐列表"}）
                </span>
                {onRefreshModels && (
                  <button
                    type="button"
                    className="c-chip"
                    style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                    onClick={onRefreshModels}
                    disabled={loadingModels}
                  >
                    <RefreshCw size={11} />
                    {loadingModels ? "拉取中..." : "刷新模型"}
                  </button>
                )}
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(vendorModels.length > 0
                  ? vendorModels
                  : selectedVendorObj?.curatedModels ?? []
                )
                  .slice(0, 8)
                  .map((m) => {
                    const isActive = effectiveModelId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`c-chip ${isActive ? "active" : ""}`}
                        style={{
                          height: "auto",
                          padding: "5px 9px",
                          fontSize: 11.5,
                          borderColor: isActive ? "var(--ink)" : undefined,
                          background: isActive ? "#18181b" : "#fafafa",
                          color: isActive ? "#ffffff" : "var(--ink-2)",
                        }}
                        onClick={() => onModelOverrideChange(m.id)}
                      >
                        <span>{m.name}</span>
                        {m.contextWindow ? (
                          <span className="mono" style={{ opacity: 0.75, fontSize: 10.5 }}>
                            {formatCtx(m.contextWindow)}
                          </span>
                        ) : null}
                        {m.supportsVision ? (
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 2,
                              fontSize: 10.5,
                              opacity: 0.9,
                            }}
                            title="支持多模态画布视觉审计"
                          >
                            <Eye size={10} />
                            视觉
                          </span>
                        ) : null}
                        {m.badge ? (
                          <span className="mono" style={{ fontSize: 10, opacity: 0.8 }}>
                            #{m.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
              </div>

              {/* Reasoning Effort Segmented Selector (e.g. DeepSeek-V4.1-Flash / V4-Pro) */}
              {activeModelMeta?.supportedEffortLevels &&
                activeModelMeta.supportedEffortLevels.length > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span
                      style={{
                        fontSize: 11.5,
                        color: "var(--ink-3)",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                    >
                      <Sparkles size={11} />
                      推理深度：
                    </span>
                    {activeModelMeta.supportedEffortLevels.map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={`c-chip ${effort === lvl ? "active" : ""}`}
                        style={{
                          height: 24,
                          padding: "0 8px",
                          fontSize: 11,
                          background: effort === lvl ? "#efefef" : "transparent",
                          borderColor: effort === lvl ? "var(--ink)" : undefined,
                        }}
                        onClick={() => onEffortChange(lvl)}
                      >
                        {EFFORT_LABELS[lvl]}
                      </button>
                    ))}
                  </div>
                )}

              <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
                协议：<span className="mono">{selectedVendorObj?.protocol}</span> · 可自定义新模型 ID、兼容网关或填入临时密钥（仅内存不落盘）：
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <input
                  className="input mono"
                  placeholder={`模型 ID (默认 ${selectedVendorObj?.defaultModel ?? ""})`}
                  value={modelOverride}
                  onChange={(e) => onModelOverrideChange(e.target.value)}
                />
                <input
                  className="input mono"
                  placeholder="Base URL (默认官方网关)"
                  value={baseUrlOverride}
                  onChange={(e) => onBaseUrlOverrideChange(e.target.value)}
                />
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="password"
                  className="input mono"
                  placeholder={
                    selectedVendorObj?.apiKeyConfigured
                      ? `${selectedVendorObj.envApiKey} 已在服务端就绪（留空复用）`
                      : `填入 ${selectedVendorObj?.envApiKey ?? "API_KEY"}...`
                  }
                  value={sessionApiKey}
                  onChange={(e) => onSessionApiKeyChange(e.target.value)}
                />
                <button
                  type="button"
                  className="plan-btn plan-btn-primary"
                  style={{ whiteSpace: "nowrap", flexShrink: 0 }}
                  onClick={() => setOpenPopover(null)}
                >
                  确定
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* White Input Card + Fused Bottom Tray (MiiMiao-style) */}
      <div
        className={`composer-shell ${isDraggingFile ? "drag-over" : ""}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="input-card">
          {datasheetImage && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 10px",
                margin: "0 0 8px",
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                fontSize: 12,
              }}
            >
              <img
                src={datasheetImage.dataUrl}
                alt={datasheetImage.label}
                style={{ width: 32, height: 32, objectFit: "cover", borderRadius: 4 }}
              />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                已附器件规格书截图：<strong>{datasheetImage.label}</strong>
              </span>
              <button
                type="button"
                onClick={() => onDatasheetImageChange?.(null)}
                style={{
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  padding: 2,
                  color: "var(--ink-3)",
                }}
                aria-label="移除规格书截图"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <textarea
            className="composer-textarea"
            rows={2}
            value={prompt}
            disabled={disabled}
            placeholder={
              placeholder ??
              "描述你的硬件改版诉求，或直接粘贴 (⌘V) / 拖入芯片规格书截图..."
            }
            onPaste={handlePaste}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (prompt.trim() && !disabled) {
                  setOpenPopover(null);
                  onSubmit();
                }
              }
            }}
          />

          <div className="composer-bottom">
            <div className="composer-left-tools">
              {onDatasheetImageChange && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: "none" }}
                    onChange={handleFileChange}
                  />
                  <button
                    type="button"
                    className={`composer-icon-btn ${datasheetImage ? "active" : ""}`}
                    onClick={() => fileInputRef.current?.click()}
                    title="上传或直接粘贴 (⌘V) / 拖入芯片规格书截图"
                    aria-label="添加芯片规格书截图"
                  >
                    <Plus size={15} />
                  </button>
                </>
              )}
            </div>

            <div className="composer-right-tools">
              <button
                type="button"
                className={`composer-model-btn ${openPopover === "model" ? "active" : ""}`}
                onClick={() => setOpenPopover(openPopover === "model" ? null : "model")}
              >
                <span>{vendorLabel}</span>
                <ChevronDown size={13} />
              </button>

              <button
                type="button"
                className="send-btn"
                aria-label="发送指令"
                disabled={disabled || !prompt.trim()}
                onClick={() => {
                  setOpenPopover(null);
                  onSubmit();
                }}
              >
                <ArrowUp size={17} />
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Tray: File/Project Context + Execution Policy */}
        <div className="composer-tray">
          <div className="composer-tray-group">
            {isLiveBound ? (
              <button
                type="button"
                className={`tray-btn tray-live ${openPopover === "project" ? "active" : ""}`}
                onClick={() => setOpenPopover(openPopover === "project" ? null : "project")}
                title={projectPath}
              >
                <span className="tray-live-dot" />
                <span className="mono">
                  {compactEmbed ? shortLiveName : `已直连：${shortLiveName}`}
                </span>
                <ChevronDown size={12} />
              </button>
            ) : (
              <button
                type="button"
                className={`tray-btn ${openPopover === "project" ? "active" : ""}`}
                onClick={() => setOpenPopover(openPopover === "project" ? null : "project")}
                title={projectPath}
              >
                <FolderOpen size={13} />
                <span className="mono">{shortProject}</span>
                <ChevronDown size={12} />
              </button>
            )}

            <button
              type="button"
              className={`tray-btn tray-policy ${executionPolicy === "read_only" ? "readonly" : ""} ${openPopover === "policy" ? "active" : ""}`}
              onClick={() => setOpenPopover(openPopover === "policy" ? null : "policy")}
            >
              <Shield size={13} />
              <span>{POLICY_LABELS[executionPolicy]}</span>
              <ChevronDown size={12} />
            </button>
          </div>

          {isLiveBound && onAttachLiveEda && (
            <button
              type="button"
              className="tray-btn"
              disabled={attachingLiveEda || disabled}
              onClick={onAttachLiveEda}
              title="从当前嘉立创EDA窗口重新读取画布与 BOM"
            >
              <RefreshCw size={11} className={attachingLiveEda ? "spin" : undefined} />
              <span>{attachingLiveEda ? "同步中..." : "重新同步"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
