---
name: pcb-eco-agent
description: >-
  Run supply-chain BOM reconciliation, live JLCEDA Pro GUI board inspection and
  canvas highlighting, zero-spec cross-datasheet Buck refactoring, transactional
  0-mil drift ECOs, and one-click JLCPCB SMT production pack exports on JLCEDA
  Pro (.eprj3 or live open windows). Pairs with LCEDA-Pro --mcp as a specialized
  supply-chain & physics-safety Dual-MCP partner.
---

# pcb-eco-agent Skill (v0.2.0)

面向 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+` / `.eprj3` 及实时打开工程窗口）** 的「硬件工程供应链齐套与多变体 ECO 重构 Agent」。可作为 **独立 Skill + 双模 MCP（Stdio + Streamable HTTP）** 直接接入 Claude Code、Codex、Cursor、Antigravity 以及嘉立创官方 Agent，与 `LCEDA-Pro --mcp` 原生画图工具协同工作。

## Prerequisites

1. 本机运行 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+`）** 客户端（`HALF_OFFLINE` 模式），支持无头 `.eprj3` 事务改图及当前用户 GUI 窗口实时直连。
2. 支持两类工程入口：
   - **本地 `.eprj3` 目录**：支持完整只读诊断与隔离暂存事务改图（含 `0 mil` 漂移审计与失败自动回滚）。
   - **实时打开工程（`useLiveEda: true` 或 `liveSessionId`）**：无需询问磁盘路径，直接扫描当前用户窗口 BOM / PCB 飞线 / `SCH_Netlist`、在画布高亮标红风险位号，并导出生产下单包。
3. Node.js `>= 20` 与 `pnpm >= 10`（已完成 `pnpm install && pnpm build`）。

## Option A: Dual-Mode MCP Server Integration (Recommended)

`pcb-eco-agent` v0.2.0 同时支持 **Streamable HTTP MCP** 与 **Stdio MCP**：

### 1) Streamable HTTP MCP（推荐：复用本地 `:3180` 工作台，或独立 `--http` 启动）

随工作台 `pnpm workbench` 默认挂载在 `http://localhost:3180/mcp`（或执行 `pnpm mcp:http` 独立启动在 `:3181`）：

```json
{
  "mcpServers": {
    "pcb-eco-agent-http": {
      "url": "http://localhost:3180/mcp"
    }
  }
}
```

### 2) Stdio MCP（Claude Code / Codex / Antigravity / Cursor 本地子进程）

运行 `pnpm mcp:config` 可直接输出本机绝对路径配置：

```json
{
  "mcpServers": {
    "pcb-eco-agent": {
      "command": "node",
      "args": ["<repo-root>/packages/mcp-server/dist/index.js"]
    }
  }
}
```

### 3) Dual-MCP Synergy（与嘉立创官方 `LCEDA-Pro --mcp` 协同）

推荐在 Agent 宿主中同时挂载两个 MCP，各司其职、零冲突互补：
- **`LCEDA-Pro --mcp`**：负责通用画图原语（建工程、放元件、画线、交互编辑）。
- **`pcb-eco-agent` MCP**：负责立创基础库 BOM 收敛与换料费估算、1.2x 耐压与温区硬门禁、跨型号非 P2P 电源芯片重算与重连、`0 mil` 锁定区保护、实时画布风险标红、一键 SMT 投产下单包。

```json
{
  "mcpServers": {
    "lceda-pro": {
      "command": "/Applications/嘉立创EDA(专业版).app/Contents/MacOS/LCEDA-Pro",
      "args": ["--mcp", "stdio"]
    },
    "pcb-eco-agent": {
      "command": "node",
      "args": ["<repo-root>/packages/mcp-server/dist/index.js"]
    }
  }
}
```

### Registered MCP Tools (All 10 Tools)

| Tool Name | Read-Only | Live Board | Purpose |
|---|---|---|---|
| `eco_inspect_live_eda` | Yes | **Yes** | 直连当前用户打开的嘉立创EDA窗口，读取实时 BOM、PCB 坐标/飞线、当前选中器件与画布截图 |
| `eco_diagnose_eprj3` | Yes | **Yes** | 支持本地 `.eprj3` 或 `useLiveEda`/`liveSessionId`：评估立创 Basic/Extended 占比、SMT 换料费与耐压/温区风险 |
| `eco_verify_three_way` | Yes | **Yes** | 支持本地 `.eprj3` 或 `useLiveEda`/`liveSessionId`：核验 `SCH = PCB = BOM` 三端一致、飞线数与锁定区 `0 mil` 漂移 |
| `eco_highlight_live_canvas` | Non-destructive Overlay | **Yes** | 在用户当前嘉立创原理图/PCB画布上用指示框标红/黄高亮风险位号（并可一键清除） |
| `eco_extract_datasheet_spec` | Yes | N/A | 结合立创属性、文字摘要或手册截图提取芯片引脚、Vin/Vout/Iout/Vref/温区参数 |
| `eco_solve_feedback_divider` | Yes | N/A | 确定性求解立创基础库 E24/E96 分压电阻组合（`Vout = Vref × (1 + R1/R2)`，理论误差 `< 1%`） |
| `eco_plan_and_apply_l2` | Plan / Write | **Live Dry-Run** + Local Write | 零 Spec 实时网表发现 + 跨型号非 Pin-to-Pin 电源芯片 ECO（1.2x 耐压、温区门禁、分压重算、重连与碰撞回滚） |
| `eco_apply_l1_costdown` | Write (isolated `.eprj3`) | Export `.eprj3` first | 事务级 L1 批量基础库降本/耐压升级改图 + `0 mil` 审计 + DRC + 失败自动回滚 |
| `eco_derive_variants` | Write (isolated `.eprj3`) | Export `.eprj3` first | 从同一母版 `.eprj3` 派生「国产现货降本版」与「宽温/耐压加固版」双变体工程 |
| `eco_export_smt_pack` | Read + Export | **Yes** | 一键导出嘉立创原生 UTF-16LE `BOM`、`Pick & Place (CPL)`、`Gerber.zip`、新手参数指导单与下单直达链接 |

Resource: `pcb-eco://vendors`（全球 10 家模型厂商配置清单）。  
Prompt: `eco_workflow_guide`（含 Dual-MCP 协同作业流程）。

## Live-Board Collaborative SOP (Recommended Workflow for Agents)

当用户已经在嘉立创EDA专业版里画了一块板子并向 Agent 求助时：
1. **先盘点实时画板**：调用 `eco_inspect_live_eda(target="smt-costdown")` 或 `eco_diagnose_eprj3(useLiveEda=true)` 拿到当前工程名、实时 BOM、当前选区 `selectedDesignators` 与飞线状态。
2. **画布视觉标红**：将找出的扩展库器件或耐压不足电容传给 `eco_highlight_live_canvas`，让用户在嘉立创画布上直接看到红框定位。
3. **跨型号替代先过硬门禁**：若用户要替换电源芯片（如传入候选 `C509397`），先调用 `eco_extract_datasheet_spec`（如有手册截图/文本），再调用 `eco_plan_and_apply_l2(useLiveEda=true, candidateLcscId=..., dryRun=true)` 从实时原理图网表追溯拓扑、核验 `Vin_max >= 1.2 × circuitMaxVinV` 与温区并求解 `< 1%` 分压电阻。
4. **安全落盘改图**：若需要实际改写原理图/PCB，提示用户在嘉立创保存/导出 `.eprj3` 目录后，指定 `projectPath` 与独立的 `outputProjectPath` 执行 `eco_apply_l1_costdown` / `eco_plan_and_apply_l2` / `eco_derive_variants`，完成后立即运行 `eco_verify_three_way`。
5. **一键收尾投产**：调用 `eco_export_smt_pack` 输出可直接在嘉立创下单的 BOM / CPL / Gerber 与参数卡片。

## Option B: CLI Quick Reference

```bash
# 打印本机可复制的 Stdio / Streamable HTTP / Dual-MCP 配置与 Skill 安装命令
pnpm mcp:config

# 启动本地 Web 工作台 + Streamable HTTP MCP (http://localhost:3180/mcp) + 插件端 (/api/v1/embed-assets)
pnpm workbench --port 3180

# 单独启动 Streamable HTTP MCP 服务 (http://127.0.0.1:3181/mcp)
pnpm mcp:http

# 单独启动 Stdio MCP 服务
pnpm mcp
```

## Mandatory Engineering Guardrails

1. **先诊断再改图**：始终先执行实时只读体检或 `dryRun: true`，绝不盲改用户正在打开的 GUI 画布。
2. **绝不绕过电气硬门禁**：`Vin_max < 1.2 × circuitMaxVinV`、电容耐压降级、温区上限不足（如 `+85℃` 替换 `+125℃`）必须由确定性内核直接阻断，保持原 `.eprj3` SHA-256 零改动。
3. **非破坏性输出**：执行写入类工具时始终指定独立 `outputProjectPath` / `outDir`，并在完成后用 `eco_verify_three_way` 核验三端一致与锁定区 `0 mil` 漂移。
