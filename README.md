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
│   ├── cli/                  # pcb-eco 命令行工具 & eco-bench 多模型基准评测套件
│   └── mcp-server/           # 标准 MCP Server（供第三方及官方画板 Agent 集成）
├── skills/
│   └── pcb-eco-agent/        # Agent Skill 定义（SKILL.md）
├── benchmarks/
│   └── cases/                # 3 个正常工程 + 2 个异常边界验收样例与实测记录
├── docs/
│   ├── ARCHITECTURE.md       # 系统架构与 LCEDA-Pro 实测接口边界
│   ├── ACCEPTANCE_MATRIX.md  # 立项目标验收对照表（含 10 家模型厂商矩阵）
│   └── ROADMAP.md            # 分阶段研发与公测路线图
└── scripts/                  # 本地环境探测与 LCEDA-Pro 实测探针脚本
```

## 四、项目当前状态（如实标注）

> 当前处于 **Phase 1（确定性内核与诊断引擎阶段）**，以下状态随每次真实 Commit 同步更新：

- [x] 完成立项架构设计、目标验收矩阵与 Monorepo 初始化
- [x] 完成本机 `LCEDA-Pro v4.1.128`（macOS arm64，半离线模式）全链路探针实测（`pnpm probe:eda` 17s 跑通：`LIB_Device.getByLcscIds` → `SCH_Source*` 放置/引脚几何/`replace` 替料 → `waitForPersistReady` → `PCB_Document.importChanges(uuid, true)` → `beginCommandGroup`/`rollbackCommandGroup` 事务回滚 → `PCB_Drc.checkDetailed` → `P1.esch2` `format validate` 0 错误）
- [x] 实现确定性电路公式引擎、规格解析器、`.eprj3` 多文档（`DEVICE` 继承 + `SCH_PAGE` + `PCB`）离线/在线双层解析器、BOM 齐套与耐压防降级诊断引擎及 `pcb-eco diagnose` CLI
- [x] 构建并端到端真机跑通首个真实 `.eprj3` 基准工程 `benchmarks/cases/case-01-smt-basic-costdown`（`pcb-eco apply` 实测把 16 颗 / 13 种扩展库阻容原地替换为立创基础库，基础库占比 `9.1% → 81.8%`，参考节省 ¥260 换料费；同时触发「禁止耐压降级」护栏拦截 3 颗高耐压电容；锁定区 6 颗 `0 mil` 漂移，`SCH_Drc` 0 新增，`PCB_Drc.checkDetailed` 0 新增，`format validate` 0 错误）
- [ ] 实现多模型统一 Harness 路由与 L2 非 Pin-to-Pin 电源芯片替料（Case 02–05）
- [ ] 构建 Web 双视角工作台与 Skill/MCP（Phase 3）
- [ ] 完成 10 家全球模型厂商 `eco-bench` 同版本横向实测与演示视频（Phase 4）

### 快速体验（当前已可运行命令）

```bash
pnpm install && pnpm build && pnpm test
# 1) 离线零依赖运行 Case 01 诊断（自动读取随仓 device-snapshot.json）
pnpm pcb-eco diagnose --project benchmarks/cases/case-01-smt-basic-costdown/project --target smt-costdown
# 2) 真机执行 L1 事务级改图 + 锁定区 0 漂移校验 + DRC/format validate 闭环验收（需嘉立创EDA专业版半离线模式运行）
pnpm pcb-eco apply \
  --project benchmarks/cases/case-01-smt-basic-costdown/project \
  --out-project benchmarks/cases/case-01-smt-basic-costdown/output-costdown \
  --target smt-costdown
```

完整验收标准与实时进度请查看 [docs/ACCEPTANCE_MATRIX.md](./docs/ACCEPTANCE_MATRIX.md)。

## 五、环境前置要求（开发中）

- Node.js `>= 20` 与 `pnpm >= 9`
- **嘉立创EDA专业版桌面客户端 `v4.1.118+`**（已实测基于 `v4.1.128`，建议开启**半离线模式 `HALF_OFFLINE`** 以支持 `.eprj3` 双向同步与在线立创库查询）

## 开源协议

本项目采用 [MIT License](./LICENSE) 开源。

---

`#嘉立创EDA AI生态热身赛`
