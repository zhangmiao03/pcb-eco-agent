# eco-bench 全球 10 家模型厂商同版本实测汇总

> 自动生成于 `2026-12-14T15:07:03.004Z`｜共归档 **2** 份实测记录（含确定性基线）。

## 一、确定性内核基线（Zero API Key 复现）

- **版本 / Commit**：`v0.1.0` (`742ac7c`)
- **5 案例通过率**：**5/5**
- **分压公式误差**：**0.8264%** (< 1.0%)
- **安全门禁精准度**：**100%**
- **复现命令**：`pnpm pcb-eco bench --vendor deterministic`

## 二、全球 10 家模型厂商实测矩阵

| # | 模型厂商 | 模型版本 | Commit | 5 案例通过率 | 6 脚精准映射 | 分压误差 (<1%) | 安全门禁 | 平均耗时 | 证据文件 |
|---|---|---|---|---|---|---|---|---:|---|
| 1 | OpenAI | `gpt-4o-mini` (待测) | — | 待配置 `OPENAI_API_KEY` | — | — | — | — | — |
| 2 | Anthropic | `claude-3-5-sonnet-latest` (待测) | — | 待配置 `ANTHROPIC_API_KEY` | — | — | — | — | — |
| 3 | Google | `gemini-2.5-flash` (待测) | — | 待配置 `GEMINI_API_KEY` | — | — | — | — | — |
| 4 | DeepSeek | `deepseek-chat` | `cdb1b38` | ✅ **5/5** | ✅ 6/6 | `0.8264%` | 100% | 862 ms | `deepseek.json` |
| 5 | 阿里云（通义千问 Qwen） | `qwen-plus` (待测) | — | 待配置 `DASHSCOPE_API_KEY` | — | — | — | — | — |
| 6 | 智谱 AI（GLM） | `glm-4-plus` (待测) | — | 待配置 `ZHIPU_API_KEY` | — | — | — | — | — |
| 7 | 月之暗面（Kimi） | `moonshot-v1-8k` (待测) | — | 待配置 `MOONSHOT_API_KEY` | — | — | — | — | — |
| 8 | MiniMax | `MiniMax-Text-01` (待测) | — | 待配置 `MINIMAX_API_KEY` | — | — | — | — | — |
| 9 | 字节跳动（豆包 Doubao） | `doubao-1-5-pro-32k-250115` (待测) | — | 待配置 `ARK_API_KEY` | — | — | — | — | — |
| 10 | Mistral AI | `mistral-large-latest` (待测) | — | 待配置 `MISTRAL_API_KEY` | — | — | — | — | — |
