import { CheckCircle2, Clock, Globe, Terminal } from "lucide-react";
import type { BenchmarkScorecard, VendorInfo } from "../types";

interface Props {
  vendors: VendorInfo[];
  benchmarks: BenchmarkScorecard[];
}

export function VendorMatrixPanel({ vendors, benchmarks }: Props) {
  const byVendor = new Map<string, BenchmarkScorecard>();
  for (const b of benchmarks) {
    byVendor.set(b.vendor, b);
  }

  const verifiedCount = vendors.filter((v) => {
    const b = byVendor.get(v.id);
    return b && b.passedCases === b.totalCases && b.totalCases > 0;
  }).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="hero-card">
        <div>
          <h2 className="hero-title">全球 10 家模型厂商同版本兼容性实测矩阵（eco-bench）</h2>
          <p className="hero-sub">
            同一作品版本 + 同一套 5 案例测试集（3 正常 + 2 异常），统一 JSON Schema 输出协议 +
            确定性公式/电气门禁内核兜底。
          </p>
        </div>
        <div className="status-pills">
          <span className="pill pill-brand">已注册厂商：10 / 10</span>
          <span className={`pill ${verifiedCount > 0 ? "pill-ok" : "pill-warn"}`}>
            已实测归档：{verifiedCount} / 10
          </span>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            <Globe size={15} />
            10 家全球模型厂商接入与实测状态
          </h3>
          <span className="pill mono">benchmarks/results/*.json</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>模型厂商</th>
                <th>协议栈</th>
                <th>默认模型</th>
                <th>环境变量</th>
                <th>5 案例通过率</th>
                <th>公式误差</th>
                <th>平均延迟</th>
              </tr>
            </thead>
            <tbody>
              {vendors.map((v, idx) => {
                const score = byVendor.get(v.id);
                return (
                  <tr key={v.id}>
                    <td className="mono">{idx + 1}</td>
                    <td style={{ fontWeight: 700 }}>{v.displayName}</td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {v.protocol}
                    </td>
                    <td className="mono">{score?.model ?? v.defaultModel}</td>
                    <td className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                      {v.envApiKey}{" "}
                      {v.apiKeyConfigured ? (
                        <span className="badge badge-ok">已配置</span>
                      ) : (
                        <span className="badge badge-muted">未配置</span>
                      )}
                    </td>
                    <td>
                      {score ? (
                        <span
                          className={`badge ${
                            score.passedCases === score.totalCases ? "badge-ok" : "badge-warn"
                          }`}
                        >
                          <CheckCircle2 size={12} />
                          {score.passedCases}/{score.totalCases}
                        </span>
                      ) : (
                        <span className="badge badge-muted">
                          <Clock size={12} />
                          待运行 eco-bench
                        </span>
                      )}
                    </td>
                    <td className="mono">
                      {score?.dividerErrorPct !== undefined
                        ? `${score.dividerErrorPct.toFixed(4)}%`
                        : "—"}
                    </td>
                    <td className="mono">
                      {score?.avgLatencyMs !== undefined ? `${score.avgLatencyMs} ms` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            <Terminal size={15} />
            一键复现 <code className="mono">eco-bench</code> 评测命令
          </h3>
        </div>
        <div className="panel-body">
          <pre className="code-block">{`# 零 API Key 确定性基线评测（验证 5/5 案例全链路断言）
pnpm pcb-eco bench --vendor deterministic

# 指定单家厂商实测（示例：DeepSeek / OpenAI / Qwen / Google / Anthropic）
DEEPSEEK_API_KEY=sk-xxx pnpm pcb-eco bench --vendor deepseek

# 自动扫描当前已配置环境变量的全部厂商并生成汇总报告 + 更新 ACCEPTANCE_MATRIX.md
pnpm pcb-eco bench --vendor all`}</pre>
        </div>
      </div>
    </div>
  );
}
