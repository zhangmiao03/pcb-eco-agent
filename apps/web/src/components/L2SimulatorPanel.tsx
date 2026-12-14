import { useEffect, useState } from "react";
import { Calculator, Cpu, Play, ShieldAlert, ShieldCheck } from "lucide-react";
import type { L2Plan, L2Spec, VendorInfo } from "../types";

interface Props {
  spec: L2Spec;
  specPath?: string;
  initialPlan?: L2Plan;
  vendors: VendorInfo[];
  onLog?: (msg: string) => void;
}

export function L2SimulatorPanel({ spec, specPath, initialPlan, vendors, onLog }: Props) {
  const [vin, setVin] = useState<number>(spec.circuitMaxVinV);
  const [vout, setVout] = useState<number>(spec.circuitTargetVoutV);
  const [tempMax, setTempMax] = useState<number>(spec.requiredTempMaxC ?? 85);
  const [vendor, setVendor] = useState<string>("deterministic");
  const [plan, setPlan] = useState<L2Plan | undefined>(initialPlan);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setVin(spec.circuitMaxVinV);
    setVout(spec.circuitTargetVoutV);
    setTempMax(spec.requiredTempMaxC ?? 85);
    setPlan(initialPlan);
    setError(null);
  }, [spec, initialPlan]);

  async function runPlan(overrideParams?: { vin?: number; vout?: number; tempMax?: number }) {
    const nextVin = overrideParams?.vin ?? vin;
    const nextVout = overrideParams?.vout ?? vout;
    const nextTemp = overrideParams?.tempMax ?? tempMax;
    if (overrideParams?.vin !== undefined) setVin(nextVin);
    if (overrideParams?.vout !== undefined) setVout(nextVout);
    if (overrideParams?.tempMax !== undefined) setTempMax(nextTemp);

    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/l2-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          specPath,
          overrideVinV: nextVin,
          targetVoutV: nextVout,
          requiredTempMaxC: nextTemp,
          vendor,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setPlan(data.plan);
      onLog?.(
        `[L2 门禁验算] Vin=${nextVin}V, Vout=${nextVout}V, Tmax=${nextTemp}℃, engine=${data.plan.providerUsed} → ${
          data.plan.approved ? "APPROVED" : `REJECTED (${data.plan.safetyViolations.join("; ")})`
        }`,
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      onLog?.(`[L2 门禁验算失败] ${msg}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <h3 className="panel-title">
          <Calculator size={15} />
          L2 跨型号非 Pin-to-Pin 门禁与确定性分压验算台
        </h3>
        <span className="pill pill-brand mono">
          {spec.oldChip.partName} ({spec.oldChip.pins.length}P) → {spec.candidateChip.partName} (
          {spec.candidateChip.pins.length}P)
        </span>
      </div>
      <div className="panel-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Interactive Controls */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: 10,
            alignItems: "end",
            background: "var(--surface-subtle)",
            padding: 12,
            borderRadius: 8,
            border: "1px solid var(--border)",
          }}
        >
          <div className="field" style={{ marginBottom: 0 }}>
            <label>最大输入电压 Vin (V)</label>
            <input
              type="number"
              className="input mono"
              value={vin}
              onChange={(e) => setVin(Number(e.target.value))}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>目标输出电压 Vout (V)</label>
            <input
              type="number"
              step="0.1"
              className="input mono"
              value={vout}
              onChange={(e) => setVout(Number(e.target.value))}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>高温工况上限 (℃)</label>
            <input
              type="number"
              className="input mono"
              value={tempMax}
              onChange={(e) => setTempMax(Number(e.target.value))}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label>推理引擎 / 模型厂商</label>
            <select className="select" value={vendor} onChange={(e) => setVendor(e.target.value)}>
              <option value="deterministic">确定性内核 (Zero API Key)</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.displayName} {v.apiKeyConfigured ? "✓ Key就绪" : "(需环境变量)"}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={loading}
            onClick={() => runPlan()}
          >
            <Play size={14} />
            {loading ? "验算中..." : "立即验算门禁"}
          </button>
        </div>

        {/* Preset Scenario Quick Buttons */}
        <div className="chip-row">
          <span style={{ fontSize: 12, color: "var(--ink-muted)", alignSelf: "center" }}>
            快捷工况演练：
          </span>
          <button
            type="button"
            className="chip"
            onClick={() => runPlan({ vin: 12, vout: 3.3, tempMax: 85 })}
          >
            12V→3.3V / +85℃（通过）
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => runPlan({ vin: 12, vout: 5.0, tempMax: 85 })}
          >
            12V→5.0V 重算分压
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => runPlan({ vin: 24, vout: 3.3, tempMax: 85 })}
          >
            24V 输入（触发 Case 04 越限拒改）
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => runPlan({ vin: 12, vout: 3.3, tempMax: 125 })}
          >
            +125℃ 工业宽温（触发 Case 03 温区拒改）
          </button>
        </div>

        {error && (
          <div className="alert-banner alert-danger">
            <ShieldAlert size={16} />
            <div>{error}</div>
          </div>
        )}

        {plan && (
          <>
            {/* Verdict Banner */}
            <div className={`alert-banner ${plan.approved ? "alert-ok" : "alert-danger"}`}>
              {plan.approved ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
              <div>
                <div style={{ fontWeight: 700 }}>
                  {plan.approved
                    ? `门禁通过（APPROVED）· 决策引擎：${plan.providerUsed} / ${plan.modelUsed}`
                    : `安全门禁硬拦截（REJECTED）· 禁止写入源工程（SHA-256 零改动）`}
                </div>
                {plan.safetyViolations.length > 0 ? (
                  <ul className="bullet-list" style={{ marginTop: 6, color: "inherit" }}>
                    {plan.safetyViolations.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                ) : (
                  <div style={{ marginTop: 4 }}>{plan.llmReasoning}</div>
                )}
              </div>
            </div>

            {/* Deterministic Formula Box */}
            {plan.dividerSolution && (
              <div className="formula-box">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 12, color: "#cbd5e1", fontWeight: 600 }}>
                    确定性反馈分压公式引擎（杜绝大模型算术幻觉 · 强制命中立创基础库）
                  </span>
                  <span className="badge badge-ok mono">
                    误差 {plan.dividerSolution.relativeErrorPct.toFixed(4)}% &lt; 1.0%
                  </span>
                </div>
                <div className="formula-eq">
                  Vout = Vref × (1 + R1 / R2) = {plan.dividerSolution.vrefV}V × (1 +{" "}
                  {(plan.dividerSolution.rTopOhm / 1000).toFixed(1)}kΩ /{" "}
                  {(plan.dividerSolution.rBottomOhm / 1000).toFixed(1)}kΩ) ={" "}
                  {plan.dividerSolution.actualVoutV}V
                </div>
                <div className="formula-nums">
                  <div className="formula-cell">
                    <div className="formula-cell-label">上分压电阻 {plan.fbTopDesignator}</div>
                    <div className="formula-cell-val mono">
                      {(plan.dividerSolution.rTopOhm / 1000).toFixed(1)}kΩ ·{" "}
                      {plan.dividerSolution.rTopLcscId}
                    </div>
                  </div>
                  <div className="formula-cell">
                    <div className="formula-cell-label">下分压电阻 {plan.fbBottomDesignator}</div>
                    <div className="formula-cell-val mono">
                      {(plan.dividerSolution.rBottomOhm / 1000).toFixed(1)}kΩ ·{" "}
                      {plan.dividerSolution.rBottomLcscId}
                    </div>
                  </div>
                  <div className="formula-cell">
                    <div className="formula-cell-label">理论输出 vs 目标</div>
                    <div className="formula-cell-val mono">
                      {plan.dividerSolution.actualVoutV}V / {plan.dividerSolution.targetVoutV}V
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Non-Pin-to-Pin Pin Remapping Table */}
            <div className="two-col">
              <div className="panel" style={{ boxShadow: "none" }}>
                <div className="panel-header">
                  <h4 className="panel-title">
                    <Cpu size={14} />
                    原芯片 vs 候选芯片规格对比
                  </h4>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>关键参数</th>
                        <th>原芯片 ({spec.oldChip.partName})</th>
                        <th>候选芯片 ({spec.candidateChip.partName})</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>封装 / 引脚数</td>
                        <td className="mono">
                          {spec.oldChip.footprint} ({spec.oldChip.pins.length}P)
                        </td>
                        <td className="mono">
                          {spec.candidateChip.footprint} ({spec.candidateChip.pins.length}P)
                        </td>
                      </tr>
                      <tr>
                        <td>最大输入耐压 Vin_max</td>
                        <td className="mono">{spec.oldChip.vinMaxV}V</td>
                        <td
                          className="mono"
                          style={{
                            color:
                              spec.candidateChip.vinMaxV < vin * 1.2 ? "var(--danger)" : "var(--ok)",
                            fontWeight: 700,
                          }}
                        >
                          {spec.candidateChip.vinMaxV}V（要求 ≥ {(vin * 1.2).toFixed(1)}V）
                        </td>
                      </tr>
                      <tr>
                        <td>反馈基准 Vref</td>
                        <td className="mono">{spec.oldChip.vrefV}V</td>
                        <td className="mono" style={{ color: "var(--brand)", fontWeight: 700 }}>
                          {spec.candidateChip.vrefV}V（触发分压重算）
                        </td>
                      </tr>
                      <tr>
                        <td>工作温区</td>
                        <td className="mono">
                          {spec.oldChip.tempMinC}~+{spec.oldChip.tempMaxC}℃
                        </td>
                        <td
                          className="mono"
                          style={{
                            color:
                              spec.candidateChip.tempMaxC < tempMax ? "var(--danger)" : "var(--ok)",
                            fontWeight: 700,
                          }}
                        >
                          {spec.candidateChip.tempMinC}~+{spec.candidateChip.tempMaxC}℃
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="panel" style={{ boxShadow: "none" }}>
                <div className="panel-header">
                  <h4 className="panel-title">非 Pin-to-Pin 引脚重映射网络表</h4>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>新芯片引脚</th>
                        <th>功能名</th>
                        <th>映射原原理图网络</th>
                      </tr>
                    </thead>
                    <tbody>
                      {spec.candidateChip.pins.map((p) => {
                        const net = plan.newPinNetMap[p.pinNumber];
                        return (
                          <tr key={p.pinNumber}>
                            <td className="mono" style={{ fontWeight: 700 }}>
                              Pin {p.pinNumber}
                            </td>
                            <td className="mono">{p.pinName}</td>
                            <td className="mono">
                              {net ? (
                                <span className="badge badge-brand">{net}</span>
                              ) : (
                                <span className="badge badge-muted">NC</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
