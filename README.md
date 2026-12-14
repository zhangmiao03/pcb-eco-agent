# pcb-eco-agent

> **硬件工程供应链齐套与多变体 ECO 重构 Agent**
>
> 参赛话题：`#嘉立创EDA AI生态热身赛`

面向存量与立创开源 `.eprj3` 工程的**供应链齐套诊断、跨手册外围重算、ECO 局部围栏事务改图与多变体派生 Agent**。

本仓库正在按「嘉立创EDA AI驱动硬件开发工具生态热身赛（AI Agent 赛道）」立项目标持续迭代开发，保留自启动日起的真实连续 Commit 记录。

---

## 一、解决什么真实工程问题

硬件打样、小批量 SMT 贴片与开源工程复刻过程中，工程师与创客经常在投产最后一公里被卡住：

1. **器件缺货/停产导致整单卡死**：开源工程或老项目里只要有 2–3 颗 IC 在立创商城缺货，往往整单无法一站式贴片；
2. **扩展库换料费推高打样成本**：大量普通阻容与分立器件未收敛至立创基础库（`Basic Part`），贴片换料费居高不下；
3. **跨型号替料改图极易漏改**：嘉立创内置器件替换仅支持 1:1 容差匹配，遇到非 Pin-to-Pin 或基准电压 $V_{ref}$ 不同的替代芯片会直接返回 `REPLACE_REJECTED`，人工查 Datasheet、重算反馈分压电阻并同步改原理图/PCB 动辄耗费数天；
4. **同源工程多变体派生困难**：从同一母版分别派生「SMT 极致降本版」「缺货国产平替版」「工业宽温/耐压加固版」缺乏自动化受控闭环。

## 二、核心能力与架构定位

`pcb-eco-agent` 采用 **「Web 双视角工作台 + 确定性 Agent Harness 底座 + 本地 `LCEDA-Pro` 桌面桥接」** 架构，并同步封装为标准 **CLI / Agent Skill / MCP Server**：

- **解耦设计（杜绝大模型算术与坐标幻觉）**：
  - **大模型推理层**：精读新旧 Datasheet、推理电气等效与引脚映射、规划结构化 ECO 方案（JSON Schema 强约束）；
  - **确定性工程内核**：E24/E96 标准阻值与反馈分压公式验算（理论误差 `<1%`）、锁定区图元 0 漂移校验、`SCH_Source*` 原理图写入与双屏障等待、`PCB_Document` 局部围栏同步与 `rollbackCommandGroup` 事务回滚、`SCH_Drc`/`PCB_Drc.checkDetailed`/`format validate` 闭环复验。
- **双模式运行**：
  - **本地一键复现模式（大赛评审默认）**：单命令启动本地 Harness 与 Web 工作台，直连本机 `LCEDA-Pro` 桌面端，零私有云依赖；
  - **云端协同扩展模式**：借助 `LCEDA-Pro --mcp http` 跨域安全桥接，支持云端团队供应链知识库与多人 ECO 审计协作。
- **双视角界面**：
  - **极简复刻视角**：面向开源复刻者/创客，一键选择「基础库降本 / 缺货复活 / 国产平替」，输出可读改动与降本清单；
  - **专业 ECO 审计视角**：面向硬件工程师与评审，完整展示 Datasheet 依据、外围公式推导、画布高亮定位、锁定区零漂移报告与事务回滚日志。

详细架构与接口边界见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 三、目录结构

```text
pcb-eco-agent/
├── apps/
│   └── web/                  # Web 双视角交互工作台（极简复刻 + 专业 ECO 审计）
├── packages/
│   ├── core/                 # 领域模型、确定性电路公式引擎、多模型 Harness 编排
│   ├── eda-bridge/           # LCEDA-Pro CLI / MCP 桌面桥接与事务执行器
│   ├── eda-extension/        # 嘉立创EDA专业版伴侣插件（.eext 内嵌侧栏 + 选区直连）
│   ├── cli/                  # pcb-eco 命令行工具 & eco-bench 多模型基准评测套件
│   └── mcp-server/           # 标准 MCP Server（供第三方及官方画板 Agent 集成）
├── skills/
│   └── pcb-eco-agent/        # Agent Skill 定义（SKILL.md）
├── benchmarks/
│   └── cases/                # 3 个正常工程 + 2 个异常边界验收样例与实测记录
├── benchmarks/real-world-showcase/ # 零手写 eco-spec 的真实场景展示工程（24V 工业网关）
├── docs/
│   ├── ARCHITECTURE.md       # 系统架构与 LCEDA-Pro 实测接口边界
│   ├── ACCEPTANCE_MATRIX.md  # 立项目标验收对照表（含 10 家模型厂商矩阵）
│   └── ROADMAP.md            # 分阶段研发与公测路线图
└── scripts/                  # 本地环境探测与 LCEDA-Pro 实测探针脚本
```

## 四、项目当前状态（如实标注）

> 当前处于 **Phase 3+ 工程与 Harness 完整闭环阶段（M1–M4 + 通用零 Spec L2 跨型号替换 + 多模态手册提取 + Live GUI 直连 + 嘉立创 SMT 一键投产包 + 48 / 48 自动化测试与 5 / 5 验收全绿）**，以下状态随每次真实 Commit 同步更新：

- [x] 完成立项架构设计、目标验收矩阵与 Monorepo 初始化
- [x] 完成本机 `LCEDA-Pro v4.1.128`（macOS arm64，半离线模式）全链路探针实测
- [x] 实现确定性电路公式引擎（含立创基础库反馈分压求解）、10 家全球模型厂商统一 JSON Schema Harness 路由（`packages/core/src/llm-harness.ts`）、`.eprj3` 离线/在线解析器、BOM 诊断与「禁止耐压降级」护栏
- [x] **Case 01（正常）真机验收通过**：`pcb-eco apply` 原地将 16 颗 / 13 种扩展库阻容收敛为立创基础库（`9.1% → 81.8%`，省 ¥260），拦截 3 颗高耐压电容，6 颗锁定件 `0 mil` 漂移，DRC 0 新增，`format validate` 0 错误
- [x] **Case 02（正常）真机验收通过**：`pcb-eco eco-l2` 在实测触发 `REPLACE_REJECTED` 后自动完成 `TPS54331DR (8 脚, Vref=0.8V) → SY8113BADC (6 脚, Vref=0.6V)` 跨型号改版，重算基础库分压电阻 `R1=100kΩ(C25803)/R2=22kΩ(C31850)`（输出 `3.3273V`，误差 `0.83%`），自动重连 6 脚、8 颗锁定件 `0 mil` 漂移、局部布线 10 段使飞线归零（`0 → 0`）、`format validate` 0 错误
- [x] **Case 03（正常）真机验收通过**：`pcb-eco derive` 从同一母版（13 颗器件）自动派生「国产现货降本版（换 `SY8113BADC`、`92.3%` 基础库、飞线 0）」与「宽温/耐压加固版（自动拒降级 `+85℃` 芯片、升级 5 颗欠耐压/扩展件为 25V/50V 基础库、`92.3%` 基础库）」，双变体三端 `13/13/13` 100% 一致、锁定区 `0 mil` 漂移、`format validate` 0 错误
- [x] **Case 04（异常）真机验收通过**：24V 工况尝试替换 18V 耐压 `SY8113BADC` 时门禁前拦截，源 `.eprj3` SHA-256 100% 零改动
- [x] **Case 05（异常）真机验收通过**：模拟锁定器件进入 `U1` 封装禁区（`36.1 mil < 140 mil`）后自动触发 `rollbackCommandGroup` 回滚并输出坐标级改板建议，源工程零改动
- [x] **通用零 Spec L2 跨型号重构 + 多模态 Datasheet 提取（真机验收通过）**：无需任何手写 `eco-spec.json`，`resolveUniversalL2Input` 通过 `SCH_Netlist.getNetlist("JLCEDA")`（`pinInfoMap`）自动追踪 Buck 主控、上下分压电阻、`Vin/Vout` 轨压与锁定外设，并通过 `LIB_Device + LIB_Symbol.getGeometry` 与多模态 `eco_extract_datasheet_spec`（支持 Web 端「附手册截图」）直提任意立创 C 编号引脚与基准电压。已在自建 **18 颗器件 24V 工业 RS485 网关（无 `eco-spec.json`）** 上实测将 `TPS54331DR (8P)` 跨型号重构为国产 `SCT2430STER (C509397, 9P ESOP-8, 40V, +125℃)`：重连 7 脚（含 `Pin 7 GND` + `Pin 9 EP->GND`），重算基础库分压 `39kΩ(C23153) / 7.5kΩ(C23234)`（输出 `4.96V`，误差 `0.8%`），锁定 12 颗外设 `0 mil` 漂移，飞线 `0 -> 0`，三端 `18/18/18` 一致，`format validate` 0 错误
- [x] **标准 MCP Server + Agent Skill**：`packages/mcp-server` 注册 **10 个**强类型 MCP 工具（`eco_diagnose_eprj3`、`eco_verify_three_way`、`eco_solve_feedback_divider`、`eco_apply_l1_costdown`、`eco_plan_and_apply_l2`、`eco_derive_variants`、`eco_inspect_live_eda`、`eco_highlight_live_canvas`、`eco_export_smt_pack`、`eco_extract_datasheet_spec`）及 `pcb-eco://vendors` 资源，同步升级 `skills/pcb-eco-agent/SKILL.md`
- [x] **嘉立创 SMT 一键投产下单包**：通过 `pcb_ManufactureData` 静默接口一键导出原生 UTF-16LE（`FF FE` BOM）制表符分隔 `JLCPCB_BOM.csv`、`JLCPCB_CPL.csv`（mm）、`JLCPCB_Gerber.zip`、新手零门槛 FR-4 下单参数卡与直达嘉立创 PCB/SMT/商城配单 URL（支持 `pcb-eco export-smt` / MCP / Web 工作台一键触发）
- [x] **嘉立创EDA实时窗口直连 + 画布高亮 + 多模态视觉审计 + SSE 流式纠偏**：Web 工作台一键「直连当前 EDA 窗口」只读挂载 `嘉立创EDA(专业版)`，支持 `generateIndicatorMarkers` 画布高亮、**`DeepSeek-V4.1-Flash`（1M · 视觉 · `effort: low/high/max`）**多模态视觉 `HardwareAudit/v1` 与 Token 级 SSE 流式输出（`thought.delta` / `message.delta`）及运行中实时纠偏（Steer）
- [x] **嘉立创EDA专业版伴侣插件（`.eext` 内嵌侧栏）+ 极简工作台**：新增 `packages/eda-extension`（打包产物 `pcb-eco-agent_v0.1.0.eext`，工作台首页支持一键下载 `GET /api/v1/eda/extension.eext`），可在嘉立创EDA顶部菜单通过 `SYS_IFrame` 直接呼出 `?embed=eda` 窄侧栏并读取画布选区（`SCH_SelectControl` / `PCB_SelectControl`）；Web 工作台默认切换为清晰「极简视图」、空画布直连自动降噪、动态上下文追问与 Markdown 排版报告
- [x] **`eco-bench` 多厂商统一评测套件**：`pnpm bench --vendor <deterministic|all|vendor>` 已打通，确定性基线 5/5 与 DeepSeek 真机 5/5 实测均已归档至 `benchmarks/results/SUMMARY.md`
- [ ] 使用各厂商真实 API Key 跑满全球 10 家模型厂商同版本实测记录 + 开源广场真实老工程公测 + 录屏演示视频（Phase 4）

### 快速体验（当前已可运行命令）

```bash
pnpm install && pnpm build && pnpm test
# 1) Case 01 离线诊断 & 真机 L1 事务改图
pnpm pcb-eco diagnose --project benchmarks/cases/case-01-smt-basic-costdown/project --target smt-costdown
pnpm pcb-eco apply --project benchmarks/cases/case-01-smt-basic-costdown/project --out-project /tmp/case01-out --target smt-costdown
# 2) Case 02 & 零 Spec 任意立创料号跨型号电源改版（支持 10 家模型 --vendor <vendor>）
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --out-project /tmp/case02-out
pnpm pcb-eco eco-l2 --project benchmarks/real-world-showcase/industrial-24v-iot-hub/project --candidate C509397 --vendor deepseek --out-project /tmp/showcase-out
# 3) Case 03 真机同源母版一键派生双变体（国产现货版 + 宽温耐压加固版）
pnpm pcb-eco derive --project benchmarks/cases/case-03-multi-variant-derive/project --spec benchmarks/cases/case-03-multi-variant-derive/eco-spec.json --out-dir /tmp/case03-out
# 4) Case 04 异常：24V 耐压越限零改动拦截 & Case 05 异常：PCB 空间干涉自动回滚
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --override-vin 24
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --simulate-collision
# 4b) 一键导出嘉立创 SMT 投产下单包（BOM + CPL + Gerber + 下单直达 URL）
pnpm pcb-eco export-smt --project benchmarks/cases/case-01-smt-basic-costdown/output-costdown --out-dir /tmp/smt-pack
# 5) 一键启动 Web 双视角工作台（极简复刻视角 + 专业 ECO 审计视角）
pnpm workbench   # 浏览器访问 http://127.0.0.1:3180
# 6) 启动标准 Stdio MCP Server（供 Claude Code / Antigravity / 嘉立创官方 Agent 集成）
pnpm mcp
# 7) 运行 eco-bench 多厂商同版本基准评测（确定性基线或指定全球 10 家模型厂商）
pnpm bench --vendor deterministic
pnpm bench --vendor all
```

完整验收标准与实时进度请查看 [docs/ACCEPTANCE_MATRIX.md](./docs/ACCEPTANCE_MATRIX.md)。

## 五、环境前置要求（开发中）

- Node.js `>= 20` 与 `pnpm >= 9`
- **嘉立创EDA专业版桌面客户端 `v4.1.118+`**（已实测基于 `v4.1.128`，建议开启**半离线模式 `HALF_OFFLINE`** 以支持 `.eprj3` 双向同步与在线立创库查询）

## 开源协议

本项目采用 [MIT License](./LICENSE) 开源。

---

`#嘉立创EDA AI生态热身赛`
