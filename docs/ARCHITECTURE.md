# 系统架构设计（ARCHITECTURE）

## 1. 设计原则：大模型只做「语义推理与方案规划」，确定性内核管住「公式、坐标与事务」

在硬件工程改版场景中，直接让 LLM 裸算分压阻值或裸写原理图/PCB 坐标极易出现算术幻觉与封装干涉，也会导致不同模型厂商的表现剧烈波动。本项目的核心架构是 **Deterministic Agent Harness（确定性工程护栏底座）**：

```mermaid
flowchart TB
    subgraph Surfaces["多形态交互入口"]
        WebUI["Web 双视角工作台\n(极简复刻视角 / 专业 ECO 审计视角)"]
        CLI["CLI & eco-bench\n(一键改版 + 10 厂商基准评测)"]
        MCP["MCP Server & Agent Skill\n(供第三方及官方画板 Agent 集成)"]
    end

    subgraph Harness["Agent Harness 核心编排层 (packages/core)"]
        Router["多模型统一路由\n(10 家全球厂商 JSON Schema 强约束)"]
        Planner["供应链诊断 & Datasheet 语义推理"]
        MathEngine["确定性电路公式引擎\n(反馈分压/E24-E96 拟合/耐压降额/热耗散)"]
        Fence["ECO 局部围栏与锁定审计器\n(快照 / 非改区 0 漂移 / 几何碰撞检测)"]
        StateMachine["闭环事务状态机\n(Plan -> Dry-Run -> Write -> Verify -> Commit/Rollback)"]
    end

    subgraph Bridge["EDA 桥接层 (packages/eda-bridge)"]
        LocalCLI["LCEDA-Pro CLI Bridge\n(open / invoke / format validate)"]
        LocalMCP["LCEDA-Pro MCP HTTP/stdio\n(本地复现 / 云端跨域协同桥接)"]
        Resolver["双层器件与手册解析器\n(Tier1: LIB_Device 原生 | Tier2: 在线/离线快照)"]
    end

    subgraph Desktop["嘉立创EDA专业版桌面客户端 (v4.1.118+, HALF_OFFLINE)"]
        SCH["SCH_Source* 源数据 API\n(+ waitForPersistReady / waitForAllDocsConsistent)"]
        PCB["PCB_Document.importChanges(uuid, true)\n+ beginCommandGroup / rollbackCommandGroup"]
        DRC["SCH_Drc / PCB_Drc.checkDetailed\n+ generateIndicatorMarkers + ManufactureData"]
    end

    WebUI --> Harness
    CLI --> Harness
    MCP --> Harness
    Harness --> Bridge
    LocalCLI --> Desktop
    LocalMCP --> Desktop
    Resolver --> Desktop
```

---

## 2. 本地一键复现 vs 云端协作双模式

嘉立创EDA网页版编辑器不开放 CLI，仅桌面客户端（`LCEDA-Pro v4.1.70+`）支持本地桥接与 `.eprj3` 双向同步；同时 `LCEDA-Pro v4.1.128` 原生提供了 `--mcp http --port 3030 --token <t> --cors <origin>`。

| 运行模式 | 适用场景 | 拓扑链路 | 关键保障 |
|---|---|---|---|
| **Local-First（大赛评审默认）** | 评委与开源用户本地一键运行、离线测试集复现 | `本地 Web / .eext 内嵌侧栏 (?embed=eda)` → `本地 Harness` → `LCEDA-Pro CLI / --mcp stdio` | 零私有云依赖、支持在嘉立创EDA软件内部 `SYS_IFrame` 直接呼出侧栏、100% 确定性复现 |
| **Cloud Harness + Local Bridge（团队/商业化扩展）** | 跨团队 BOM 审批、企业共享替料库、赛后生态合作 | `云端 Web 工作台 & Cloud Harness` → `浏览器/本地 --mcp http` → `工程师本机 LCEDA-Pro` | 工程源文件不出本机，云端沉淀已验证替料知识库与多人 ECO 审计记录 |

---

## 3. ECO 局部围栏（Local ECO Fence）事务状态机

非 Pin-to-Pin 芯片替料最容易翻车的环节是：**`importChanges` 后 PCB 留下断头走线和未连飞线（Ratlines），或大封装撞上已锁定的安装孔/邻近器件**。我们采用 6 阶段事务闭环：

1. **Snapshot & Lock（改前快照与围栏锁定）**
   - 复制 `.eprj3` 源目录至事务快照目录；记录围栏外全部图元（器件、过孔、安装孔、板框、非受影响走线）坐标哈希表；
   - 计算受影响器件及其重算外围阻容的最小包围盒 + 安全边距，形成 `ECO Local Fence`。
2. **Deterministic Verification（改前确定性预检）**
   - 依据 Datasheet 核验替代料输入耐压、输出电流、压差、工作温区（严守规则：**任意硬指标越限即直接中止，源工程 0 改动**）；
   - 由公式引擎计算新反馈分压电阻（如 $V_{out} = V_{ref}(1 + R_1/R_2)$），在立创基础库 `Basic Part` E24/E96 序列中搜索误差 $<1\%$ 的最优组合。
3. **Schematic Source Refactor（原理图精准重构）**
   - 1:1 兼容器件（L1 扩展库收敛）：直接调用 `SCH_SourcePrimitiveComponent.replace`；
   - 非 Pin-to-Pin 器件（L2 跨型号替换）：`removePinWires` → `remove` → `add` → `SCH_SourcePin.getGeometry` → 更新外围阻容与重连导线；
   - 严格等待双屏障：`SCH_SourceDocument.waitForPersistReady` + `SCH_Document.waitForAllDocsConsistent`。
4. **PCB Transactional Local Sync（PCB 事务级围栏同步）**
   - 开启命令组：`groupId = PCB_Document.beginCommandGroup("eco-tx")`；
   - 静默导入变更：`PCB_Document.importChanges(schematicUuid, true)`；
   - 在 `ECO Local Fence` 内做封装几何防干涉检查（与锁定安装孔/周边器件 Courtyard 重叠判定）→ 清理受影响焊盘旧废线 → 局部对齐与短距重连直至 `PCB_Document.getRatlines()` 归零。
5. **Closed-Loop Verification（三重闭环复验）**
   - 校验围栏外锁定区图元坐标 **0 漂移**；
   - 运行 `SCH_Drc.check` + `PCB_Drc.checkDetailed`（显式捕获 `INCOMPLETE_RESULT` 绝不误放行）+ `LCEDA-Pro format validate`；
   - 校验原理图、PCB、BOM 三端位号与网络 100% 一致。
6. **Commit or Rollback（固化或全量回滚）**
   - 全部断言通过 → `commitCommandGroup(groupId)` + `generateIndicatorMarkers` 画布高亮变更点 + 导出 ECO 变更单与生产包；
   - 任意断言失败 → 立即执行 `rollbackCommandGroup(groupId)` + 恢复 `.eprj3` 源快照 + 输出冲突坐标与人工改板建议。

---

## 4. `LCEDA-Pro v4.1.128` 实测接口边界记录（持续更新）

以下结论均基于本机 `JLCEDA Pro 4.1.128.eafc08c8`（macOS arm64，`HALF_OFFLINE`）实测：

| 接口 | 实测结论 | 设计对策 |
|---|---|---|
| `LIB_Device.getByLcscIds` / `search` | ✅ 可用。直接返回 `JLCPCB Part Class`（`Basic Part`/`Extended Part`）、官方 `Datasheet` URL 与结构化电气参数 | 作为 Tier 1 主检索通道；因不含实时库存/单价，由 Tier 2 在线查询 + 离线快照补齐 |
| `LIB_Device.batchSearchDevices` | ⚠️ `v4.1.128` 实测抛 `unexpected batch-search response shape: "result.lists" is not an array` | 不强依赖该接口，改用 `getByLcscIds` + `search` 并发批查，保留兼容探测 |
| `PCB_Dfm.checkDfm` | ❌ 文档明确标注仅私有化构建可用 | 不依赖；DFM/干涉校验基于 `PCB_Drc.checkDetailed` + 图元几何计算自研 |
| `PCB_Document.importChanges(uuid, true)` | ✅ 支持 `force: true` 无头静默导入，导入后须回读图元与网表确认 | 写入流程强制回读校验 |
| `PCB_Document.beginCommandGroup` / `rollbackCommandGroup` | ✅ 实测通过：修改器件坐标至 `(9999, 9999)` 后回滚恢复原坐标 `40.175`（浮点尾差 `~4e-13`） | 事务管理器串行执行；锁定区 0 漂移断言采用 `<= 1e-6 mil` 数值容差 |
| `PCB_Drc.checkDetailed` | ✅ 实测通过；存在检查失败规则时抛 `INCOMPLETE_RESULT` | 捕获 `INCOMPLETE_RESULT` 视为未通过，拒绝误放行 |
| `DMT_Project.createProject(..., "eprj3")` | ✅ 实测通过；新建工程会异步生成默认 `Schematic1/P1.esch2` 与 `PCB1.epcb2`，若不等同步就再调 `createBoard()` 会导致 `原理图名称不唯一` | 创建后轮询 `getAllSchematicsInfo()` 等待默认图页就绪，禁止盲目重复建板 |
| `format validate` | ✅ `P1.esch2` 实测 `formatOk: true, error: 0`；默认空 `PCB1.epcb2` 报 `SCHEMA_REQUIRED: 4`（空板框/画布基元缺省） | 针对 `.esch2` 与完整 `.epcb2` 工程做严格校验并记录基线差异 |
| `DMT_EditorControl.generateIndicatorMarkers` / `removeIndicatorMarkers` | ✅ 实测通过：可在当前打开的原理图（`0.01inch`）或 PCB（`mil`）画布上绘制非破坏性高亮圆/矩形指示框并自动缩放定位，支持一键清除 | 支撑 `eco_highlight_live_canvas` 与工作台「在嘉立创画布高亮标出」联动，0 改动源文件 |
| `DMT_EditorControl.getCurrentRenderedAreaImage` | ✅ 实测通过：返回当前画布渲染区域 `image/png` `Blob`（在 22 颗器件原理图上实测输出 `180.7 KB` 清晰 PNG） | 支撑 Live GUI 画布快照预览与 `DeepSeek-V4.1-Flash` 多模态视觉 `HardwareAudit/v1` |
| `SCH_PrimitiveComponent.getAll("part")` | ✅ 实测通过（须先 `openDocument(pageUuid)` 激活图页，且 `ISCH_PrimitiveComponent.getState_*` 为同步 getter） | 支撑 `live-gui-bridge.ts` 只读挂载 `origin: "user"` 窗口并在 `finally` 中恢复原激活标签页 |
| `PCB_ManufactureData.getBomFile` / `getPickAndPlaceFile` / `getGerberFile` / `*OrderUrl` | ✅ 实测通过：须先激活 PCB；`csv` 导出为带 `FF FE` BOM 的 UTF-16LE 制表符文本；`getPcbOrderUrl` / `getSmtComponentsOrderUrl` / `getComponentsOrderUrl` 静默返回嘉立创预传下单页 URL（注意 `getManufactureData()` 仅私有部署可用，不依赖） | 支撑 `manufacture-exporter.ts`、`eco_export_smt_pack`、`pcb-eco export-smt` 与工作台「投产下单包」面板 |
| `SCH_Netlist.getNetlist("JLCEDA")` + `LIB_Symbol.getGeometry` | ✅ 实测通过：`2.0.0` 网表 `components` 为对象字典且引脚连接位于 `pinInfoMap`（非 `pins`）；`LIB_Symbol.getGeometry(symbolUuid, libraryUuid)` 可无需打开编辑器标签页直接返回任意立创 C 编号完整引脚表（含 9 脚 `ESOP-8` 散热焊盘 `EP`） | 支撑 `universal-l2-resolver.ts` 零 `eco-spec.json` 自动追踪 Buck 主控、FB 分压电阻、`Vin/Vout` 轨压与多引脚自重构 |

---

## 5. 会话式 Agent Harness 状态机与交付协议

Web 工作台采用三栏式 **Agent Harness 交付架构**（左侧可折叠任务会话栏 + 中央交错式思考/工具/计划审批对话流 + 右侧可拖拽产物检视侧栏 `DocPanel`），前后端遵循严格契约：

1. **资源与可恢复状态机**：`Conversation -> Message / Run -> RunEvent (SSE) -> Approval -> Immutable Artifact`。
   - `Run` 状态流转：`queued -> running -> waiting_approval -> running -> reviewing -> completed | blocked | rolled_back | failed`。
2. **每 Run 冻结 MCP 工具合同（`tools_allow`）与 Fail-Closed 供应商边界**：
   - 每个 `Run` 启动时冻结精确的 **10 个** MCP 工具白名单（`eco_diagnose_eprj3`、`eco_solve_feedback_divider`、`eco_plan_and_apply_l2`、`eco_apply_l1_costdown`、`eco_derive_variants`、`eco_verify_three_way`、`eco_inspect_live_eda`、`eco_highlight_live_canvas`、`eco_export_smt_pack`、`eco_extract_datasheet_spec`）；
   - 模型可见性与密钥就绪态严格解耦：若用户选择未配置 API Key 的模型厂商，Harness 直接显式阻断并说明原因，**绝不静默回退到其他模型供应商**；通过 `GET /api/v1/vendors/:id/models` 动态拉取各厂商最新模型（默认启用 `DeepSeek-V4.1-Flash` 1M 多模态模型并支持 `effort: low|high|max`），并通过 OpenAI 兼容 SSE 流式协议（`stream: true` + `stream_options.include_usage`）向前端推送 `thought.delta` 与 `message.delta`。
3. **`ExecutionPlan/v1` 审批暂停与恢复（Pause & Resume）**：
   - 涉及 `.eprj3` 改图的高风险操作默认生成含红绿 Diff 预览与锁定区清单的 `ExecutionPlan/v1`，发出 `approval.required` 事件并暂停；用户批准后通过 `POST /api/v1/runs/:id/resume` 恢复同一 `Run`。
4. **`HardwareAudit/v1` SHA-256 绑定独立交付核对**：
   - 不以「模型输出了文本」当作完成。所有交付必须经过绑定当前 `.eprj3` 目录 SHA-256 指纹的独立核对器，逐项检验三端一致性（`SCH=PCB=BOM`）、锁定区 `0 mil` 漂移、反馈分压误差 `<1%` 以及异常拒改/回滚时的源工程零篡改。
5. **吸收 OpenCode / Pi (`pi-agent-core`) / DeepSeek 开源工程最佳实践的 Harness v2 内核**（`packages/core/src/{agent-loop.ts, harness-guards.ts, llm-tool-adapter.ts}`、`packages/cli/src/session-store.ts`）：
   - **可组合 `runAgentLoop` 钩子内核（借鉴 Pi）**：将 ReAct 主循环抽离至 `@pcb-eco/core`，通过 `transformContext` / `beforeToolCall` / `afterToolCall` / `getSteeringMessages` 解耦权限、审批挂起与运行中实时纠偏（`POST /api/v1/runs/:id/steer`）；
   - **追加式 JSONL 树形会话与分支派生（借鉴 Pi）**：持久化至 `.pcb-eco-data/sessions.jsonl`（带 `entry_id / parent_id` 血缘），支持一键 `POST /api/v1/conversations/:id/fork` 派生独立硬件变体探索分支；
   - **死循环保护、上下文裁剪与权限规则引擎（借鉴 OpenCode）**：`DoomLoopDetector` 拦截重复相同工具调用、`truncateToolOutput` + `pruneContextMessages` 防止小上下文模型（如 8k）爆窗、`evaluateToolPermission` 区分只读放行 / 写入审批 / 会话级授权；
   - **思维链连续性、KV 前缀缓存优化与有界重试（借鉴 DeepSeek + Anthropic）**：保持 `system` 提示词 100% 静态并按字典序稳定排列工具 Schema（实测 DeepSeek 多轮分支对话 KV 缓存命中达 **71%**），在同轮多工具推理中保留 `reasoning_content` 并在跨轮自动剥离，为 Anthropic 注入 `cache_control: ephemeral`，仅对无副作用的只读 LLM 请求执行 429/5xx 指数退避重试。
