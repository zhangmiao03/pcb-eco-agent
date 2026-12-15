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

`pcb-eco-agent` 采用 **「Web 双视角工作台 + 确定性 Agent Harness 底座 + 本地 `LCEDA-Pro` 桌面桥接」** 架构，并提供 **嘉立创EDA伴侣扩展（`.eext` 内嵌侧栏）+ 标准 Agent Skill 与 `pcb-eco` CLI**：

- **解耦设计（杜绝大模型算术与坐标幻觉）**：
  - **大模型推理层**：精读新旧 Datasheet、推理电气等效与引脚映射、规划结构化 ECO 方案（JSON Schema 强约束）；
  - **确定性工程内核**：E24/E96 标准阻值与反馈分压公式验算（理论误差 `<1%`）、锁定区图元 0 漂移校验、`SCH_Source*` 原理图写入与双屏障等待、`PCB_Document` 局部围栏同步与 `rollbackCommandGroup` 事务回滚、`SCH_Drc`/`PCB_Drc.checkDetailed`/`format validate` 闭环复验。
- **双模式运行**：
  - **本地一键复现模式（大赛评审默认）**：单命令启动本地 Harness 与 Web 工作台，直连本机 `LCEDA-Pro` 桌面端，零私有云依赖；
  - **外部 AI 开放协同模式**：其他 AI Agent（Claude Code / Codex / Cursor / Antigravity）通过安装 `skills/pcb-eco-agent/SKILL.md` 即可直接调用 `pcb-eco` CLI 完成 BOM 诊断、三端核对、分压计算与安全改图。
- **双视角界面**：
  - **极简复刻视角**：面向开源复刻者/创客，一键选择「基础库降本 / 缺货复活 / 国产平替」，输出可读改动与降本清单；
  - **专业 ECO 审计视角**：面向硬件工程师与评审，完整展示 Datasheet 依据、外围公式推导、画布高亮定位、锁定区零漂移报告与事务回滚日志。

详细架构与接口边界见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 三、目录结构

```text
pcb-eco-agent/
├── apps/
│   └── web/                  # Web 双视角交互工作台（极简视图 + 专业 ECO 审计 + DFM 审板）
├── packages/
│   ├── core/                 # 领域模型、电路公式引擎、JLCPCB DFM 审板内核、4 类可插拔拓扑适配器、10 厂商 Harness
│   ├── eda-bridge/           # LCEDA-Pro 桌面桥接（含串口锁）、.eprj3/.eprj2 解析、动态立创搜库+磁盘缓存、投产打包
│   ├── eda-extension/        # 嘉立创EDA专业版伴侣插件（v0.1.2 .eext 内嵌侧栏 + 选区直连）
│   └── cli/                  # pcb-eco 命令行工具、模块化 Harness 引擎、工作台服务与 eco-bench 评测套件
├── skills/
│   └── pcb-eco-agent/        # Agent Skill 定义（SKILL.md v0.4.0，教外部 AI 直接调用 pcb-eco CLI）
├── benchmarks/
│   ├── cases/                # 3 个正常工程 + 2 个异常边界验收样例与实测记录
│   ├── real-world-showcase/  # 真实公开复杂板 + 24V 工业网关实战展示工程
│   └── results/              # eco-bench 同版本多厂商实测归档
├── docs/
│   ├── ARCHITECTURE.md       # 系统架构与 LCEDA-Pro 实测接口边界
│   ├── ACCEPTANCE_MATRIX.md  # 立项目标验收对照表（含真实开源板验证与 10 家模型矩阵）
│   └── ROADMAP.md            # 分阶段研发与公测路线图
└── scripts/                  # 本地环境探测与 LCEDA-Pro 实测探针脚本
```

## 四、项目当前状态（如实标注）

> 当前处于 **Phase 3+ 完整闭环与真实开源复杂板实战阶段（M1–M4 + DFM 工艺审板 + `.eprj2/.eprj3` 双格式解析 + 动态立创搜库 + 4 类多拓扑适配器 + `.eext v0.1.2` 伴侣侧栏 + 2 块真实开源/官方复杂板全链路实测 + 61 / 61 自动化测试全绿）**，以下状态随每次真实 Commit 同步更新：

- [x] 完成立项架构设计、目标验收矩阵与 Monorepo 初始化
- [x] 完成本机 `LCEDA-Pro v4.1.128`（macOS arm64，半离线模式）全链路探针实测
- [x] 实现确定性电路公式引擎（含立创基础库反馈分压求解）、10 家全球模型厂商统一 JSON Schema Harness 路由（`packages/core/src/llm-harness.ts`）、`.eprj3` 离线/在线解析器、BOM 诊断与「禁止耐压降级」护栏
- [x] **Case 01（正常）真机验收通过**：`pcb-eco apply` 原地将 16 颗 / 13 种扩展库阻容收敛为立创基础库（`9.1% → 81.8%`，省 ¥260），拦截 3 颗高耐压电容，6 颗锁定件 `0 mil` 漂移，DRC 0 新增，`format validate` 0 错误
- [x] **Case 02（正常）真机验收通过**：`pcb-eco eco-l2` 在实测触发 `REPLACE_REJECTED` 后自动完成 `TPS54331DR (8 脚, Vref=0.8V) → SY8113BADC (6 脚, Vref=0.6V)` 跨型号改版，重算基础库分压电阻 `R1=100kΩ(C25803)/R2=22kΩ(C31850)`（输出 `3.3273V`，误差 `0.83%`），自动重连 6 脚、8 颗锁定件 `0 mil` 漂移、局部布线 10 段使飞线归零（`0 → 0`）、`format validate` 0 错误
- [x] **Case 03（正常）真机验收通过**：`pcb-eco derive` 从同一母版（13 颗器件）自动派生「国产现货降本版（换 `SY8113BADC`、`92.3%` 基础库、飞线 0）」与「宽温/耐压加固版（自动拒降级 `+85℃` 芯片、升级 5 颗欠耐压/扩展件为 25V/50V 基础库、`92.3%` 基础库）」，双变体三端 `13/13/13` 100% 一致、锁定区 `0 mil` 漂移、`format validate` 0 错误
- [x] **Case 04（异常）真机验收通过**：24V 工况尝试替换 18V 耐压 `SY8113BADC` 时门禁前拦截，源 `.eprj3` SHA-256 100% 零改动
- [x] **Case 05（异常）真机验收通过**：模拟锁定器件进入 `U1` 封装禁区（`36.1 mil < 140 mil`）后自动触发 `rollbackCommandGroup` 回滚并输出坐标级改板建议，源工程零改动
- [x] **通用零 Spec L2 跨型号重构 + 多模态 Datasheet 提取（真机验收通过）**：无需任何手写 `eco-spec.json`，`resolveUniversalL2Input` 通过 `SCH_Netlist.getNetlist("JLCEDA")`（`pinInfoMap`）自动追踪 Buck 主控、上下分压电阻、`Vin/Vout` 轨压与锁定外设，并通过 `LIB_Device + LIB_Symbol.getGeometry` 与多模态 `eco_extract_datasheet_spec`（支持 Web 端「附手册截图」）直提任意立创 C 编号引脚与基准电压。已在自建 **18 颗器件 24V 工业 RS485 网关（无 `eco-spec.json`）** 上实测将 `TPS54331DR (8P)` 跨型号重构为国产 `SCT2430STER (C509397, 9P ESOP-8, 40V, +125℃)`：重连 7 脚（含 `Pin 7 GND` + `Pin 9 EP->GND`），重算基础库分压 `39kΩ(C23153) / 7.5kΩ(C23234)`（输出 `4.96V`，误差 `0.8%`），锁定 12 颗外设 `0 mil` 漂移，飞线 `0 -> 0`，三端 `18/18/18` 一致，`format validate` 0 错误
- [x] **Agent Skill + `pcb-eco` 开放命令集**：新增 `live --inspect/--highlight/--clear`、`verify`、`divider`、`diagnose --live`、`eco-l2 --live --dry-run` 等命令并配套 `skills/pcb-eco-agent/SKILL.md`，让外部 AI Agent 直接调用无需配置 MCP
- [x] **嘉立创 SMT 一键投产下单包**：通过 `pcb_ManufactureData` 静默接口一键导出原生 UTF-16LE（`FF FE` BOM）制表符分隔 `JLCPCB_BOM.csv`、`JLCPCB_CPL.csv`（mm）、`JLCPCB_Gerber.zip`、新手零门槛 FR-4 下单参数卡与直达嘉立创 PCB/SMT/商城配单 URL（支持 `pcb-eco export-smt` / Web 工作台一键触发）
- [x] **嘉立创EDA实时窗口直连 + 画布高亮 + 多模态视觉审计 + SSE 流式纠偏**：Web 工作台一键「直连当前 EDA 窗口」只读挂载 `嘉立创EDA(专业版)`，支持 `generateIndicatorMarkers` 画布高亮、**`DeepSeek-V4.1-Flash`（1M · 视觉 · `effort: low/high/max`）**多模态视觉 `HardwareAudit/v1` 与 Token 级 SSE 流式输出（`thought.delta` / `message.delta`）及运行中实时纠偏（Steer）
- [x] **嘉立创EDA专业版伴侣插件（`.eext v0.1.2` 内嵌侧栏）+ 极简工作台**：新增 `packages/eda-extension`（工作台首页支持一键下载 `.eext`），可在嘉立创EDA顶部菜单通过 `SYS_IFrame` 直接呼出 `?embed=eda` 窄侧栏并实时同步画布选区（`SCH_SelectControl` / `PCB_SelectControl`）；Web 工作台支持直接粘贴/拖入手册截图（悬浮缩略预览）、`DFM 审板` 标签页与会话清理/删除
- [x] **嘉立创生产前 DFM 审板 × 动态搜库 × 4 类多拓扑替换 × `.eprj2` 支持（真实复杂板实测通过）**：
  - 规则审板 (`pcb-eco dfm`)：覆盖板框 `100×100mm` 界限、铜层与板厚、最小线宽/孔径/焊环、盘中孔与双面贴片加价预警；
  - 动态立创搜库 (`pcb-eco search`)：直连 `LCEDA-Pro` 器件库并剔除 `C99xxxxxxx` 社区伪编号 + 本地磁盘 7 天缓存；
  - 可插拔多拓扑替换 (`pcb-eco topology`)：支持 **Buck / LDO / RS485·CAN·UART / 功率 MOSFET** 4 类拓扑安全门禁；
  - **2 块真实外部工程压力测试通过**：① [`Auroranchen/-PCB` 蓝桥杯 STM32G431 开发板](https://github.com/Auroranchen/-PCB)（`.eprj2` 10 页原理图 / 116 颗器件三端 100% 一致，检出 `115.0×90.0mm` 超尺寸与 `0.050mm` 窄焊环，34 颗泛用阻容收敛基础库省 ¥80）；② [`easyeda/using-easyeda-cli-to-design-pcb-with-ai`](https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai) 官方 4 层 LED 矩阵板（294/295 颗，识别 4 层叠层、`96.5×49.5mm`、Bottom 唯一器件 `U6` 双面贴片加价 +¥50，并定位 `U4 ME6211` LDO）。
- [x] **`eco-bench` 多厂商统一评测套件**：`pnpm bench --vendor <deterministic|all|vendor>` 已打通，确定性基线 5/5 与 DeepSeek 真机 5/5 实测均已归档至 `benchmarks/results/SUMMARY.md`
- [ ] 使用各厂商真实 API Key 跑满全球 10 家模型厂商同版本实测记录 + 录屏演示视频（Phase 4）

### 快速体验（当前已可运行命令）

```bash
pnpm install && pnpm build && pnpm test
# 1) Case 01 离线诊断 & 真机 L1 事务改图
pnpm pcb-eco diagnose --project benchmarks/cases/case-01-smt-basic-costdown/project --target smt-costdown
pnpm pcb-eco apply --project benchmarks/cases/case-01-smt-basic-costdown/project --out-project /tmp/case01-out --target smt-costdown
# 1b) 嘉立创 DFM 工艺审板 / 立创动态搜库 / 多拓扑器件识别（支持 .eprj3 与 .eprj2）
pnpm pcb-eco dfm --project benchmarks/real-world-showcase/stm32g431-lanqiao-devboard/stm32g431-lanqiao.eprj2
pnpm pcb-eco search --query "10k 0805" --basic --live
pnpm pcb-eco topology --project benchmarks/real-world-showcase/easyeda-prompt-badge-4layer/project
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
# 5) 一键启动 Web 双视角工作台（极简复刻视角 + 专业 ECO 审计视角 + .eext 侧栏后端）
pnpm workbench   # 浏览器访问 http://127.0.0.1:3180
# 6) 查看/安装 Agent Skill 与开放 CLI 命令（供 Claude Code / Codex / Antigravity 直接调用）
pnpm skill:install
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
