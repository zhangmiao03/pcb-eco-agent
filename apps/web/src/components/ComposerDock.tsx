import { useState } from "react";
import {
  ArrowUp,
  Blocks,
  Cpu,
  FolderOpen,
  Plus,
  ShieldCheck,
} from "lucide-react";
import type {
  HarnessExecutionPolicy,
  StarterScenario,
  VendorInfo,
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
  baseUrlOverride: string;
  onBaseUrlOverrideChange: (url: string) => void;
  sessionApiKey: string;
  onSessionApiKeyChange: (key: string) => void;
  vendors: VendorInfo[];
  frozenTools: string[];
  starters: StarterScenario[];
  disabled?: boolean;
  placeholder?: string;
  onSubmit: () => void;
}

const POLICY_LABELS: Record<HarnessExecutionPolicy, string> = {
  plan_approval: "计划与批准",
  auto_execute: "自动执行",
  read_only: "仅只读诊断",
};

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
  baseUrlOverride,
  onBaseUrlOverrideChange,
  sessionApiKey,
  onSessionApiKeyChange,
  vendors,
  frozenTools,
  starters,
  disabled,
  placeholder,
  onSubmit,
}: Props) {
  const [openPopover, setOpenPopover] = useState<"project" | "policy" | "model" | "mcp" | null>(
    null,
  );

  const selectedVendorObj = vendors.find((v) => v.id === vendor);
  const vendorLabel =
    vendor === "deterministic"
      ? "确定性工程内核"
      : selectedVendorObj?.displayName.split("（")[0] ?? vendor;

  const shortProject = projectPath
    ? projectPath.split("/").slice(-2).join("/")
    : "未绑定 .eprj3";

  return (
    <div className="composer-wrap">
      {/* Popover: Project Path Switcher */}
      {openPopover === "project" && (
        <div className="popover-card">
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
            绑定目标嘉立创EDA工程 (.eprj3)
          </div>
          <input
            className="input mono"
            value={projectPath}
            onChange={(e) => onProjectPathChange(e.target.value)}
            placeholder="/path/to/project.eprj3"
          />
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
        <div className="popover-card" style={{ width: 320 }}>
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

      {/* Popover: Model & BYOK Selector (MiiMiao Provider Boundary) */}
      {openPopover === "model" && (
        <div className="popover-card">
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
            选择推理模型（遵循 Fail-Closed 边界，未配密钥不静默回退）
          </div>
          <div
            style={{
              maxHeight: 210,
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
            <div style={{ borderTop: "1px solid var(--border-light)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 11.5, color: "var(--ink-3)" }}>
                协议：<span className="mono">{selectedVendorObj?.protocol}</span> · 可覆盖模型/网关或填临时密钥（不落盘）：
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <input
                  className="input mono"
                  placeholder={`模型 (默认 ${selectedVendorObj?.defaultModel ?? ""})`}
                  value={modelOverride}
                  onChange={(e) => onModelOverrideChange(e.target.value)}
                />
                <input
                  className="input mono"
                  placeholder={`Base URL (默认官方网关)`}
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
                  onClick={() => setOpenPopover(null)}
                >
                  确定
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Popover: Frozen MCP Tool Contract */}
      {openPopover === "mcp" && (
        <div className="popover-card" style={{ width: 360 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
            每 Run 冻结 MCP 工具合同 (tools_allow)
          </div>
          <div style={{ fontSize: 11.5, color: "var(--ink-3)", marginBottom: 8 }}>
            创建 Run 时冻结精确工具清单，未知工具或越界路径直接 Fail-Closed：
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {frozenTools.map((t) => (
              <div
                key={t}
                className="mono"
                style={{
                  fontSize: 12,
                  padding: "4px 8px",
                  background: "#f7f7f7",
                  borderRadius: 6,
                }}
              >
                ✓ {t}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Rounded Input Card */}
      <div className="input-card">
        <div className="composer-context-bar">
          <button
            type="button"
            className="project-pill"
            onClick={() => setOpenPopover(openPopover === "project" ? null : "project")}
            title={projectPath}
          >
            <FolderOpen size={13} />
            <span className="mono">{shortProject}</span>
          </button>
          <span style={{ fontSize: 11.5, color: "var(--ink-4)" }}>
            点击可切换工程或粘贴本地 .eprj3 路径
          </span>
        </div>

        <textarea
          className="composer-textarea"
          rows={2}
          value={prompt}
          disabled={disabled}
          placeholder={
            placeholder ??
            "描述你的硬件改版诉求，例如：把扩展库阻容收敛为基础库、TPS54331 缺货换国产现货并重算 3.3V 分压、测试 24V 输入门禁..."
          }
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
          <div className="composer-chips">
            <button
              type="button"
              className={`c-chip ${openPopover === "policy" ? "active" : ""}`}
              onClick={() => setOpenPopover(openPopover === "policy" ? null : "policy")}
            >
              <Plus size={13} />
              {POLICY_LABELS[executionPolicy]}
            </button>

            <span className="c-chip active" title="高风险硬件改图强制执行 SHA-256 绑定独立交付审核">
              <ShieldCheck size={13} color="var(--ok)" />
              独立核对: 强制
            </span>

            <button
              type="button"
              className={`c-chip ${openPopover === "model" ? "active" : ""}`}
              onClick={() => setOpenPopover(openPopover === "model" ? null : "model")}
            >
              <Cpu size={13} />
              {vendorLabel}
            </button>

            <button
              type="button"
              className={`c-chip ${openPopover === "mcp" ? "active" : ""}`}
              onClick={() => setOpenPopover(openPopover === "mcp" ? null : "mcp")}
            >
              <Blocks size={13} />
              MCP ({frozenTools.length})
            </button>
          </div>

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
  );
}
