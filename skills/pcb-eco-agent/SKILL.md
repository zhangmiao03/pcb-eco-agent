---
name: pcb-eco-agent
description: >-
  Run supply-chain BOM reconciliation, live JLCEDA Pro GUI board inspection and
  canvas highlighting, zero-spec cross-datasheet Buck refactoring, transactional
  0-mil drift ECOs, and one-click JLCPCB SMT production pack exports on JLCEDA
  Pro (.eprj3 files or live open GUI windows) using the `pcb-eco` CLI.
---

# pcb-eco-agent Skill (v0.3.0)

面向 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+` / `.eprj3` 及实时打开工程窗口）** 的「硬件工程供应链齐套与多变体 ECO 重构 Agent」。安装本 Skill 后，任意外部 AI Agent（Claude Code、Codex、Cursor、Antigravity、OpenCode 等）在协助用户操作嘉立创EDA时，可以直接通过 `pcb-eco` CLI 调用确定的供应链审计、电阻分压计算、画布风险标红、零漂移改图与一键 SMT 投产能力，无需配置任何 MCP Server。

## Prerequisites

1. 本机运行 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+`）** 客户端（建议开启 `HALF_OFFLINE` 半离线模式），支持无头 `.eprj3` 事务改图及当前用户 GUI 窗口只读协同。
2. 支持两类工程入口：
   - **实时打开工程（`--live` 或 `--live-session <sessionId>`）**：无需询问磁盘路径，直接扫描当前嘉立创窗口 BOM / PCB 飞线 / `SCH_Netlist`、在画布高亮标红风险位号，并执行零 Spec L2 推演。
   - **本地 `.eprj3` 目录（`--project <path>`）**：支持完整只读诊断、三端核对与隔离暂存事务改图（含 `0 mil` 漂移审计与失败自动回滚）。
3. Node.js `>= 20` 与 `pnpm >= 10`（已完成 `pnpm install && pnpm build`）。

## Install This Skill (One-Line Symlink)

```bash
mkdir -p ~/.agents/skills && ln -sfn "<repo-root>/skills/pcb-eco-agent" ~/.agents/skills/pcb-eco-agent
```

也可以在仓库根目录运行 `pnpm skill:install` 打印包含本机绝对路径的安装与调用命令。

## CLI Command Reference (Direct Invocation for External Agents)

> 在仓库内可用 `pnpm pcb-eco <command> ...`，在任意工作目录可直接运行 `node "<repo-root>/packages/cli/dist/index.js" <command> ...`。

| Command | Mode | Purpose |
|---|---|---|
| `pcb-eco live --inspect [--session <id>] [--json]` | 只读 · 实时窗口 | 直连当前用户打开的嘉立创EDA窗口，读取实时 BOM、选中位号 `selectedDesignators`、PCB 飞线与 DRC |
| `pcb-eco live --highlight <U1,C2> [--canvas schematic\|pcb] [--level warn\|error]` | 非破坏标注 · 实时窗口 | 在当前原理图/PCB画布用指示框标红/黄高亮风险位号；`pcb-eco live --clear` 一键清除 |
| `pcb-eco diagnose (--live \| --project <eprj3>) [--target smt-costdown\|domestic-stock\|wide-temp-margin] [--rail-voltage 5] [--json]` | 只读 · 实时或本地 | 评估立创 `Basic Part` 占比、SMT 换料费与电容耐压/宽温告警 |
| `pcb-eco verify (--live \| --project <eprj3>) [--base <eprj3>] [--locked U1,U2] [--json]` | 只读 · 实时或本地 | 核验 `SCH = PCB = BOM` 三端一致、飞线数，以及相对 `--base` 的锁定区 `0 mil` 漂移 |
| `pcb-eco divider --vout <V> --vref <V> [--footprint 0603] [--max-error 1] [--json]` | 纯确定性计算 | 从立创基础库 E24/E96 电阻中精确求解分压组合（`Vout = Vref × (1 + R1/R2)`，理论误差 `< 1%`） |
| `pcb-eco eco-l2 (--live \| --project <eprj3>) (--candidate <C-ID> \| --spec <json>) [--dry-run] [--out-project <dir>]` | 推演或隔离改图 | 零 Spec 实时网表发现 + 跨型号非 P2P 电源芯片 ECO（1.2x 耐压、温区门禁、分压重算、重连与碰撞回滚） |
| `pcb-eco apply --project <eprj3> --out-project <dir> [--target smt-costdown] [--live]` | 隔离 `.eprj3` 写入 | 事务级 L1 批量基础库降本/耐压升级改图 + `0 mil` 审计 + DRC + 失败自动回滚 |
| `pcb-eco derive --project <eprj3> --spec <eco-spec.json> --out-dir <dir>` | 隔离 `.eprj3` 写入 | 从同一母版派生「国产现货降本版」与「宽温/耐压加固版」双变体工程 |
| `pcb-eco export-smt [--project <eprj3>] --out-dir <dir> [--json]` | 导出下单包 | 一键导出嘉立创原生 UTF-16LE `JLCPCB_BOM.csv`、`JLCPCB_CPL.csv`、`JLCPCB_Gerber.zip`、FR-4 参数单与下单直达链接 |
| `pcb-eco serve [--port 3180]` | 本地工作台 | 启动 Web 工作台与嘉立创 `.eext` 插件后端（`/api/v1/embed-assets`） |

## Live-Board Collaborative SOP (Recommended Workflow for Agents)

当用户已经在嘉立创EDA专业版里画了一块板子并向 Agent 求助时：

1. **先盘点实时画板**：
   ```bash
   pnpm pcb-eco live --inspect --json
   pnpm pcb-eco diagnose --live --target smt-costdown
   ```
   拿到当前工程名、实时 BOM、当前选区 `selectedDesignators`、PCB 飞线与基础库占比。
2. **画布视觉标红**：
   将找出的扩展库器件或耐压不足电容高亮到用户画布：
   ```bash
   pnpm pcb-eco live --highlight C1,U1 --canvas schematic --level error
   ```
3. **跨型号替代先过硬门禁（Dry-Run）**：
   若用户要替换电源芯片（如传入候选 `C509397`），先对实时画板执行无损推演：
   ```bash
   pnpm pcb-eco eco-l2 --live --candidate C509397 --dry-run
   ```
   工具会从实时原理图网表追溯 Buck 拓扑、核验 `Vin_max >= 1.2 × circuitMaxVinV` 与温区并求解 `< 1%` 基础库分压电阻；纯算分压可用 `pnpm pcb-eco divider --vout 5.0 --vref 0.8`。
4. **安全落盘改图 + 三端核对**：
   若需要实际改写原理图/PCB，提示用户在嘉立创保存/导出 `.eprj3` 目录后，指定独立输出目录执行改图并复验三端一致性与零漂移：
   ```bash
   pnpm pcb-eco apply --project <src-eprj3> --out-project <out-eprj3> --target smt-costdown
   pnpm pcb-eco verify --project <out-eprj3> --base <src-eprj3>
   ```
5. **一键收尾投产**：
   ```bash
   pnpm pcb-eco export-smt --project <out-eprj3> --out-dir /tmp/smt-pack
   ```

## Mandatory Engineering Guardrails

1. **先诊断再改图**：始终先执行只读实时体检或 `--dry-run`，绝不盲改用户正在打开的 GUI 画布。
2. **绝不绕过电气硬门禁**：`Vin_max < 1.2 × circuitMaxVinV`、电容耐压降级、温区上限不足（如 `+85℃` 替换 `+125℃`）必须由确定性内核直接阻断，保持原 `.eprj3` SHA-256 零改动。
3. **非破坏性输出**：执行写入命令时始终指定独立 `--out-project` / `--out-dir`，并在完成后用 `pcb-eco verify` 核验三端一致与锁定区 `0 mil` 漂移。
