---
name: pcb-eco-agent
description: >-
  Run supply-chain BOM reconciliation, JLCPCB pre-manufacturing DFM audits,
  dynamic LCSC catalog lookup, multi-topology (Buck/LDO/RS485/MOSFET) safety
  refactoring, live JLCEDA Pro GUI board inspection and canvas highlighting,
  transactional 0-mil drift ECOs, and one-click JLCPCB SMT production pack
  exports on JLCEDA Pro (.eprj3 files or live open GUI windows) via `pcb-eco` CLI.
---

# pcb-eco-agent Skill (v0.4.1)

面向 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+` / `.eprj3` 及实时打开工程窗口）** 的「硬件工程供应链齐套、DFM 工艺审板与多变体 ECO 重构 Agent」。安装本 Skill 后，任意外部 AI Agent（Claude Code、Codex、Cursor、Antigravity、OpenCode 等）在协助用户操作嘉立创EDA时，可以直接通过 `pcb-eco` CLI 调用确定的供应链审计、DFM 审板、动态搜库、分压/热耗门禁、画布标红、零漂移改图与一键 SMT 投产能力，无需配置任何 MCP Server。

## Install This Skill (One-Line Symlink)

```bash
mkdir -p ~/.agents/skills && ln -sfn "<repo-root>/skills/pcb-eco-agent" ~/.agents/skills/pcb-eco-agent
```

也可以在仓库根目录运行 `pnpm skill:install` 打印包含本机绝对路径的安装与调用命令。

## CLI Command Reference (Direct Invocation for External Agents)

> 在仓库内可用 `pnpm pcb-eco <command> ...`，在任意工作目录可直接运行 `node "<repo-root>/packages/cli/dist/index.js" <command> ...`。

| Command | Mode | Purpose |
|---|---|---|
| `pcb-eco live --inspect [--session <id>] [--json]` | 只读 · 实时窗口 | 直连当前打开的嘉立创EDA窗口，读取实时 BOM、选中位号 `selectedDesignators`、PCB 飞线与 DRC |
| `pcb-eco live --highlight <U1,C2> [--canvas schematic\|pcb] [--level warn\|error]` | 非破坏标注 · 实时窗口 | 在当前原理图/PCB画布用指示框标红/黄高亮风险位号；`pcb-eco live --clear` 一键清除 |
| `pcb-eco dfm (--live \| --project <eprj3>) [--json]` | 只读 · 工艺审板 | 检查板框 >100×100mm、层数/板厚、线宽 `<3.5/5mil`、过孔 `<0.15/0.3mm`、**盘中孔**、双面贴片加价、板边距离与飞线 |
| `pcb-eco search --query "<kw>" [--footprint 0805] [--basic] [--live] [--json]` | 只读 · 动态选型 | 联动本地验证基础库 + 磁盘缓存 + 实时 `LIB_Device.search`，自动剔除社区伪编号 `C99xxxxxxx`，优先返回 `Basic Part` |
| `pcb-eco quote --project <eprj3> [--live] [--json]` | 只读 · 实时核价 | 拉取立创 SMT 真实阶梯单价、实时库存与 `1/5/50` 片替换前后成本差额（含优享库识别与磁盘缓存） |
| `pcb-eco topology --project <eprj3> [--json]` | 只读 · 拓扑识别 | 自动扫描板上的 Buck / LDO / RS485·CAN·USB 接口收发器 / MOSFET 可替换器件清单 |
| `pcb-eco diagnose (--live \| --project <eprj3>) [--target smt-costdown\|domestic-stock\|wide-temp-margin] [--json]` | 只读 · BOM 审计 | 评估立创 `Basic Part` 占比、SMT 换料费与电容耐压/宽温告警 |
| `pcb-eco verify (--live \| --project <eprj3>) [--base <eprj3>] [--locked U1,U2] [--json]` | 只读 · 三端核对 | 核验 `SCH = PCB = BOM` 三端一致、飞线数，以及相对 `--base` 的锁定区 `0 mil` 漂移 |
| `pcb-eco divider --vout <V> --vref <V> [--footprint 0603] [--max-error 1] [--json]` | 纯确定性计算 | 从立创基础库 E24/E96 电阻中精确求解分压组合（`Vout = Vref × (1 + R1/R2)`，理论误差 `< 1%`） |
| `pcb-eco eco-l2 (--live \| --project <eprj3>) (--candidate <C-ID> \| --spec <json>) [--dry-run] [--out-project <dir>]` | 推演或隔离改图 | 零 Spec 实时网表发现 + 跨型号非 P2P 电源芯片 ECO（1.2x 耐压、温区门禁、分压重算、重连与碰撞回滚） |
| `pcb-eco apply --project <eprj3> --out-project <dir> [--target smt-costdown] [--live]` | 隔离 `.eprj3` 写入 | 事务级 L1 批量基础库降本/耐压升级改图 + `0 mil` 审计 + DRC + 失败自动回滚 |
| `pcb-eco derive --project <eprj3> --spec <eco-spec.json> --out-dir <dir>` | 隔离 `.eprj3` 写入 | 从同一母版派生「国产现货降本版」与「宽温/耐压加固版」双变体工程 |
| `pcb-eco export-smt [--project <eprj3>] --out-dir <dir> [--json]` | 导出下单包 | 一键导出嘉立创原生 UTF-16LE `JLCPCB_BOM.csv`、`JLCPCB_CPL.csv`、`JLCPCB_Gerber.zip`、FR-4 参数单与下单直达链接 |

## Pre-Production SOP (Recommended Workflow for Agents)

1. **供应链 + DFM 双检**：运行 `pcb-eco diagnose --live` + `pcb-eco dfm --live`，一次找出扩展库换料费与打样加价/盘中孔/线宽过孔问题。
2. **动态选基础库替代**：用 `pcb-eco search --query "10uF 25V" --footprint 0805 --basic` 检索真实基础库 C 编号。
3. **跨型号替料先干跑门禁**：用 `pcb-eco topology --project <eprj3>` 识别 Buck/LDO/接口/MOSFET，再用 `pcb-eco eco-l2 --live --candidate C509397 --dry-run` 核验电气安全门禁与分压。
4. **安全改图 + 复验 + 导出下单包**：执行 `apply`/`eco-l2` → `pcb-eco verify` → `pcb-eco export-smt`。
