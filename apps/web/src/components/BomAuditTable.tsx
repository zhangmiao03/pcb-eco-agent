import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { apiUrl } from "../apiBase";
import type {
  BomDiagnosticItem,
  BomDiagnosticReport,
  BomPriceDeltaReport,
  BomReplacementDiffRow,
} from "../types";

interface Props {
  report: BomDiagnosticReport;
  compact?: boolean;
  liveEdaConnected?: boolean;
  onLocateDesignator?: (designator: string) => void;
  onTriggerJlcOrder?: (mode: "smt" | "components" | "pcb") => void;
  orderingJlc?: boolean;
}

const ACTION_LABELS: Record<BomDiagnosticItem["action"], { label: string; cls: string }> = {
  L1_BASIC_CONVERGE: { label: "L1 基础库收敛", cls: "badge-brand" },
  MARGIN_UPGRADE: { label: "耐压/温区升级", cls: "badge-ok" },
  L2_CROSS_MODEL_ECO: { label: "L2 跨型号 ECO", cls: "badge-warn" },
  MANUAL_REVIEW: { label: "安全门禁拦截", cls: "badge-danger" },
  KEEP_BASIC: { label: "已基础库", cls: "badge-muted" },
};

function fmtStock(count?: number): string {
  if (count === undefined || !Number.isFinite(count)) return "—";
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(Math.round(count));
}

function fmtCny(val?: number): string {
  if (val === undefined || !Number.isFinite(val)) return "—";
  if (val < 0.01) return `¥${val.toFixed(4)}`;
  if (val < 1) return `¥${val.toFixed(3)}`;
  return `¥${val.toFixed(2)}`;
}

export function BomAuditTable({
  report,
  compact,
  liveEdaConnected,
  onLocateDesignator,
  onTriggerJlcOrder,
  orderingJlc,
}: Props) {
  const [filter, setFilter] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [boardQty, setBoardQty] = useState<"qty1" | "qty5" | "qty50">("qty5");
  const [pricing, setPricing] = useState<BomPriceDeltaReport | null>(null);
  const [loadingPrice, setLoadingPrice] = useState(false);

  async function fetchPricing(live = true, signal?: AbortSignal) {
    setLoadingPrice(true);
    try {
      const resp = await fetch(apiUrl("/api/v1/pricing/quote"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: report.items, live }),
        signal,
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as BomPriceDeltaReport;
      setPricing(data);
    } catch {
      // Ignore abort / offline error
    } finally {
      setLoadingPrice(false);
    }
  }

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchPricing(true, ctrl.signal);
    return () => ctrl.abort();
  }, [report]);

  const diffByDesignator = useMemo(() => {
    const map = new Map<string, BomReplacementDiffRow>();
    for (const r of pricing?.rows ?? []) {
      map.set(r.designator, r);
    }
    return map;
  }, [pricing]);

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

  const bucket = pricing?.totals[boardQty];

  return (
    <div className="panel">
      <div className="panel-header">
        <h3 className="panel-title">
          <Wrench size={15} />
          BOM 供应链齐套、实时核价与前后差异（共 {report.items.length} 颗）
        </h3>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="pill mono">{report.resolverMode}</span>
          <button
            type="button"
            className="c-chip"
            style={{ height: 24, padding: "0 8px", fontSize: 11 }}
            disabled={loadingPrice}
            onClick={() => void fetchPricing(true)}
            title="从嘉立创 SMT 公开库刷新最新阶梯单价与实时库存"
          >
            <RefreshCw size={11} className={loadingPrice ? "spin" : ""} />
            {loadingPrice ? "核价中..." : "刷新实时立创价"}
          </button>
        </div>
      </div>
      <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Live JLCPCB Cost Delta Strip */}
        <div
          style={{
            border: "1px solid var(--border-light)",
            borderRadius: 10,
            background: "#fafafa",
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-1)" }}>
                立创实时阶梯核价 · 替换前后总价对比
              </span>
              {pricing && (
                <span className="mono" style={{ fontSize: 11, color: "var(--ink-3)" }}>
                  ({pricing.pricedSkuCount}/{pricing.requestedSkuCount} SKU 命中实时价 · 1 USD={pricing.fxRateUsdToCny} CNY)
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {(
                [
                  { id: "qty1", label: "1 片" },
                  { id: "qty5", label: "5 片打样" },
                  { id: "qty50", label: "50 片小批量" },
                ] as const
              ).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  className={`chip ${boardQty === q.id ? "active" : ""}`}
                  style={{ padding: "2px 8px", fontSize: 11 }}
                  onClick={() => setBoardQty(q.id)}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          {bucket ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
                fontSize: 12.5,
              }}
            >
              <div className="mono" style={{ color: "var(--ink-2)" }}>
                替换前：器件 ¥{bucket.oldPartsCny.toFixed(2)} + 换料费 ¥{bucket.oldFeederCny}{" "}
                <span style={{ color: "var(--ink-3)" }}>→</span> 替换后：
                <strong>
                  器件 ¥{bucket.newPartsCny.toFixed(2)} + 换料费 ¥{bucket.newFeederCny}
                </strong>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className={`badge mono ${bucket.totalSavedCny > 0 ? "badge-ok" : "badge-muted"}`}>
                  预计直降 ¥{bucket.totalSavedCny.toFixed(2)}
                </span>
                {liveEdaConnected && onTriggerJlcOrder && (
                  <button
                    type="button"
                    className="plan-btn plan-btn-primary"
                    style={{
                      fontSize: 11.5,
                      padding: "4px 10px",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                    }}
                    disabled={orderingJlc}
                    onClick={() => onTriggerJlcOrder("smt")}
                  >
                    <ExternalLink size={12} />
                    {orderingJlc ? "生成下单页..." : "嘉立创内 SMT 核价下单"}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
              {loadingPrice
                ? "正在同步嘉立创 SMT 公开器件库实时单价与库存..."
                : "暂未获取到实时单价，保留确定性 SMT 换料费差额估算。"}
            </div>
          )}
        </div>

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
                <th>原器件（料号 / 单价 / 库存）</th>
                <th>策略动作</th>
                <th>推荐目标（前后对比）</th>
                <th>判定依据 / 裕量校验</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const badge = ACTION_LABELS[item.action];
                const diff = diffByDesignator.get(item.designator);
                const oldQ = diff?.oldQuote;
                const newQ = diff?.newQuote;

                return (
                  <tr key={item.designator}>
                    <td className="mono" style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                      {liveEdaConnected && onLocateDesignator ? (
                        <button
                          type="button"
                          onClick={() => onLocateDesignator(item.designator)}
                          title={`在嘉立创EDA画布中选中并缩放定位到 ${item.designator}`}
                          style={{
                            border: 0,
                            background: "transparent",
                            padding: 0,
                            cursor: "pointer",
                            color: "var(--brand)",
                            fontWeight: 700,
                            fontFamily: "inherit",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          <Crosshair size={11} />
                          {item.designator}
                        </button>
                      ) : (
                        item.designator
                      )}
                    </td>
                    <td className="mono" style={{ whiteSpace: "nowrap" }}>
                      {item.footprint ?? "—"}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{item.name}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                        {item.lcscId ?? "无 C 编号"} · {oldQ?.libraryType ?? item.partClass}
                      </div>
                      {oldQ && (
                        <div className="mono" style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 2 }}>
                          {fmtCny(oldQ.unitPrice1Cny)}/pcs · 库存 {fmtStock(oldQ.stockCount)}
                        </div>
                      )}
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
                        <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
                          <ArrowRight size={13} color="var(--brand)" style={{ marginTop: 3, flexShrink: 0 }} />
                          <div>
                            <div style={{ fontWeight: 600, color: "var(--brand)" }}>
                              {item.recommendedName}
                            </div>
                            <div className="mono" style={{ fontSize: 11.5, color: "var(--ok)" }}>
                              {item.recommendedLcscId} · {newQ?.libraryType ?? item.recommendedPartClass ?? "Basic Part"}
                            </div>
                            {newQ && (
                              <div className="mono" style={{ fontSize: 11, color: "var(--ink-2)", marginTop: 2 }}>
                                {fmtCny(newQ.unitPrice1Cny)}/pcs · 库存 {fmtStock(newQ.stockCount)}
                              </div>
                            )}
                            {diff && diff.diffBadges.length > 0 && (
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 3 }}>
                                {diff.diffBadges.map((b) => (
                                  <span key={b} className="badge badge-ok" style={{ fontSize: 10.5, padding: "1px 6px" }}>
                                    {b}
                                  </span>
                                ))}
                              </div>
                            )}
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
                    没有匹配的 BOM 器件记录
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
