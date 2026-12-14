---
name: pcb-eco-agent
description: >-
  Run supply-chain BOM reconciliation, cross-datasheet peripheral recalculation,
  and transactional local ECO refactoring on JLCEDA Pro (.eprj3) hardware projects.
  Use as a post-design finishing step to convert Extended Library / out-of-stock
  components into JLCPCB Basic Part / domestic in-stock / wide-temp hardened
  variants with zero locked-zone drift and automatic DRC/collision rollback.
---

# pcb-eco-agent Skill

面向 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+` / `.eprj3`）** 的「硬件工程供应链齐套与多变体 ECO 重构 Agent」。可直接接入 Claude Code、Antigravity、Cursor 或嘉立创官方 Agent（通过 CLI 或标准 MCP Server）。

## Prerequisites

1. 本机运行 **嘉立创EDA专业版（`LCEDA-Pro v4.1.118+`）** 客户端（`HALF_OFFLINE` 模式），允许执行 `SCH_Source*` / `PCB_Document` CLI 脚本。
2. 目标工程为 `.eprj3` 文件夹格式（自动在 `SYS_FileSystem.getProjectsPaths()` 允许目录下隔离暂存，不触碰用户正在打开的 GUI 会话）。
3. Node.js `>= 20` 与 `pnpm >= 10`（已完成 `pnpm install && pnpm build`）。

## Option A: MCP Server Integration (Recommended for Agents)

在任意支持 MCP 的宿主（Claude Desktop / Claude Code / Antigravity / 第三方 Agent）中配置：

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

### Registered MCP Tools

| Tool Name | Read-Only | Purpose |
|---|---|---|
| `eco_diagnose_eprj3` | Yes | 解析 `.eprj3` BOM、立创 `Basic/Extended Part` 占比、SMT 换料费节省估算与耐压/温区风险 |
| `eco_verify_three_way` | Yes | 核验 `SCH = PCB = BOM` 三端位号 100% 一致性与锁定区 `0 mil` 坐标漂移 |
| `eco_solve_feedback_divider` | Yes | 确定性求解立创基础库 E24/E96 分压电阻组合（`Vout = Vref × (1 + R1/R2)`，理论误差 `< 1%`） |
| `eco_apply_l1_costdown` | No | 事务级 L1 批量降本/耐压升级改图（`replace` → `importChanges` → 0 漂移审计 → DRC → `format validate` → 失败自动 `rollbackCommandGroup`） |
| `eco_plan_and_apply_l2` | No (or `dryRun: true`) | 跨型号非 Pin-to-Pin 电源芯片 ECO（含 1.2x 耐压与温区硬门禁、反馈电阻重算、原理图重连、PCB 局部飞线清零、空间干涉回滚） |
| `eco_derive_variants` | No | 从同一母版 `.eprj3` 派生「国产现货降本版」与「宽温/耐压加固版」双变体工程 |

Resource: `pcb-eco://vendors`（全球 10 家模型厂商配置清单）。
Prompt: `eco_workflow_guide`（安全 ECO 标准作业流程）。

## Option B: CLI Commands

```bash
# 1. BOM 供应链与耐压/温区诊断（只读，不改动工程）
pnpm pcb-eco diagnose --project benchmarks/cases/case-01-smt-basic-costdown/project --target smt-costdown

# 2. L1 事务级基础库降本改图（输出新工程目录，保留原工程）
pnpm pcb-eco apply \
  --project benchmarks/cases/case-01-smt-basic-costdown/project \
  --out-project /tmp/out-costdown \
  --target smt-costdown

# 3. L2 跨型号非 Pin-to-Pin 电源芯片 ECO（支持 --vendor 指定 10 家模型厂商之一）
pnpm pcb-eco eco-l2 \
  --project benchmarks/cases/case-02-power-non-p2p-eco/project \
  --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json \
  --out-project /tmp/out-sy8113 \
  --vendor deterministic

# 4. 同源母版多变体派生（国产现货降本版 + 宽温耐压加固版）
pnpm pcb-eco derive \
  --project benchmarks/cases/case-03-multi-variant-derive/project \
  --spec benchmarks/cases/case-03-multi-variant-derive/eco-spec.json \
  --out-dir /tmp/out-variants

# 5. 异常安全门禁复现（24V 越限拒改 & 空间干涉回滚）
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project \
  --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --override-vin 24
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project \
  --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --simulate-collision
```

## Mandatory Engineering Guardrails

1. **先诊断再改图**：始终先执行 `eco_diagnose_eprj3`（L1）或 `eco_plan_and_apply_l2(..., dryRun: true)`（L2），向用户展示预期 BOM Diff、公式验算误差与风险项。
2. **绝不绕过电气硬门禁**：`Vin_max < 1.2 × circuitMaxVinV`、电容耐压降级、温区上限不足（如 `+85℃` 替换 `+125℃`）必须由确定性内核直接阻断，保持原 `.eprj3` SHA-256 零改动。
3. **非破坏性输出**：优先指定 `outputProjectPath` / `outDir`，改图后务必调用 `eco_verify_three_way` 核验三端一致与锁定区 `0 mil` 漂移。
