import { useMemo, useState } from "react";
import { ArrowRight, ShieldAlert, CheckCircle2, Wrench } from "lucide-react";
import type { BomDiagnosticItem, BomDiagnosticReport } from "../types";

interface Props {
  report: BomDiagnosticReport;
  compact?: boolean;
}

const ACTION_LABELS: Record<BomDiagnosticItem["action"], { label: string; cls: string }> = {
  L1_BASIC_CONVERGE: { label: "L1 基础库收敛", cls: "badge-brand" },
  MARGIN_UPGRADE: { label: "耐压/温区升级", cls: "badge-ok" },
  L2_CROSS_MODEL_ECO: { label: "L2 跨型号 ECO", cls: "badge-warn" },
  MANUAL_REVIEW: { label: "安全门禁拦截", cls: "badge-danger" },
  KEEP_BASIC: { label: "已基础库", cls: "badge-muted" },
};

export function BomAuditTable({ report, compact }: Props) {
  const [filter, setFilter] = useState<string>("ALL");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: report.items.length };
    for (const item of report.items) {
      map[item.action] = (map[item.action] ?? 0) + 1;
    }
    return map;
  }, [report.items]);

  const filtered = useMemo(() => {
    return report.items.filter((item) => {
      if (filter !== "ALL" && item.action !== filter) return false;
      if (query.trim()) {
        const q = query.trim().toLowerCase();
        const hay = [
          item.designator,
          item.lcscId,
          item.name,
          item.recommendedLcscId,
          item.recommendedName,
          item.footprint,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [report.items, filter, query]);

  return (
    <div className="panel">
      <div className="panel-header">
        <h3 className="panel-title">
          <Wrench size={15} />
          BOM 供应链齐套与电气裕量明细（共 {report.items.length} 颗）
        </h3>
        <span className="pill mono">{report.resolverMode}</span>
      </div>
      <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="filter-bar">
          <div className="chip-row">
            {[
              { id: "ALL", label: `全部 (${counts.ALL ?? 0})` },
              { id: "L1_BASIC_CONVERGE", label: `L1 基础库收敛 (${counts.L1_BASIC_CONVERGE ?? 0})` },
              { id: "MARGIN_UPGRADE", label: `耐压升级 (${counts.MARGIN_UPGRADE ?? 0})` },
              { id: "L2_CROSS_MODEL_ECO", label: `L2 跨型号 (${counts.L2_CROSS_MODEL_ECO ?? 0})` },
              { id: "MANUAL_REVIEW", label: `门禁拦截/人工 (${counts.MANUAL_REVIEW ?? 0})` },
              { id: "KEEP_BASIC", label: `已基础库 (${counts.KEEP_BASIC ?? 0})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`chip ${filter === tab.id ? "active" : ""}`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {!compact && (
            <input
              className="input"
              style={{ width: 220 }}
              placeholder="搜索位号 / C编号 / 封装..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>位号</th>
                <th>封装</th>
                <th>原器件（料号 / 类别）</th>
                <th>策略动作</th>
                <th>推荐目标（基础库）</th>
                <th>判定依据 / 裕量校验</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const badge = ACTION_LABELS[item.action];
                return (
                  <tr key={item.designator}>
                    <td className="mono" style={{ fontWeight: 700 }}>
                      {item.designator}
                    </td>
                    <td className="mono">{item.footprint ?? "—"}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{item.name}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                        {item.lcscId ?? "无 C 编号"} · {item.partClass}
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${badge.cls}`}>
                        {item.action === "MANUAL_REVIEW" ? (
                          <ShieldAlert size={12} />
                        ) : (
                          <CheckCircle2 size={12} />
                        )}
                        {badge.label}
                      </span>
                    </td>
                    <td>
                      {item.recommendedLcscId ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <ArrowRight size={13} color="var(--brand)" />
                          <div>
                            <div style={{ fontWeight: 600, color: "var(--brand)" }}>
                              {item.recommendedName}
                            </div>
                            <div className="mono" style={{ fontSize: 11.5, color: "var(--ok)" }}>
                              {item.recommendedLcscId} · {item.recommendedPartClass ?? "Basic Part"}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: "var(--ink-muted)" }}>保持原器件</span>
                      )}
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      {item.marginViolations.length > 0 && (
                        <div style={{ color: "var(--danger)", fontWeight: 600, marginBottom: 3 }}>
                          {item.marginViolations.join("；")}
                        </div>
                      )}
                      <div style={{ color: "var(--ink-secondary)", fontSize: 12.5 }}>
                        {item.reasons.join("；")}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", color: "var(--ink-muted)", padding: 24 }}>
                    当前筛选条件下无匹配器件
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
