# 研发与冲冠路线图（ROADMAP）

> 赛程窗口：`2026-12-03` – `2027-02-12`（距截止 60 天）｜配套传播活动截止：`2027-01-15`｜官方专用 Agent 预计开放：`2026-12-20` 前

---

## Phase 0：仓库初始化与 `LCEDA-Pro` 读写探针（12.14 – 12.15）
- [x] 建立公开 GitHub 仓库 `zhangmiao03/pcb-eco-agent`、Monorepo 骨架与验收基准文档
- [x] 完成 `scripts/probe-lceda.mjs` 实机探针：验证 `doctor`、`mode query`、`LIB_Device.getByLcscIds`、独立 `.eprj3` 工程的 `SCH_Source*` 写入/`replace` + 落盘屏障 + `P1.esch2` `format validate`（0 错误）
- [x] 验证 `PCB_Document.importChanges(uuid, true)`、`beginCommandGroup` / `rollbackCommandGroup` 实机回滚与 `PCB_Drc.checkDetailed` 闭环

## Phase 1：确定性内核与供应链诊断引擎（12.14 – 12.22）
- [x] `packages/core`：实现确定性电路公式引擎（LDO/DC-DC 反馈分压 + E24/E96 拟合、安全裕量检查）、中英文电气规格解析器、27 颗实测立创基础库索引与 BOM 分级诊断引擎（含「禁止耐压降级」护栏）+ 单元测试（`vitest` 6/6）
- [x] `packages/eda-bridge` & `packages/cli`：实现 `.eprj3` 离线多文档解析器、Tier 1（`LIB_Device`）/ Tier 2（离线快照）双层解析器、`pcb-eco diagnose` CLI 与首个真实 `.eprj3` 工程 `case-01-smt-basic-costdown`
- [x] `packages/core`：实现 10 家全球模型厂商统一 JSON Schema Harness 路由（`packages/core/src/llm-harness.ts`）与确定性门禁内核
- [x] **12/20 节点校准**：精简去除冗余自建 `packages/mcp-server`，收敛为「嘉立创EDA `.eext v0.1.2` 内嵌侧栏 + 纯净 `skills/pcb-eco-agent/SKILL.md` v0.4.0 + `pcb-eco` CLI」架构，供外部 AI Agent 直接调用

## Phase 2：原理图重构 + ECO 局部围栏 PCB 事务引擎（12.14 完成）
- [x] 实现原理图 L1（1:1 `replace` + 回退原位复原）与 L2（非 Pin-to-Pin 拆线/换件/引脚几何重连 + 外围基础库分压阻容更新）执行器
- [x] 实现 `.eprj3` 事务快照、围栏外图元坐标 0 漂移审计器、PCB 局部围栏几何干涉检测与顶层局部布线（飞线归零）
- [x] 实现三重闭环复验（`SCH_Drc` + `PCB_Drc.checkDetailed` + `format validate`）与自动回滚
- [x] 打通全部 5 大验收样例（Case 01–05）并固化真实 `.eprj3` 产物与离线快照（15/15 自动化测试全绿）

## Phase 3：Web 双视角工作台 + `.eext` 伴侣侧栏 + DFM/多拓扑 + 开源复杂板实测（已完成）
- [x] `apps/web` & `packages/cli/src/workbench-server.ts`：上线融合底部托盘工作台、截图粘贴/拖拽与悬浮预览、实时窗口直连 + 视觉审计 + SSE 流式纠偏、`DFM 审板` 专属面板与一键 SMT 投产打包
- [x] `packages/eda-extension` & `skills/pcb-eco-agent/SKILL.md`：发布 **`pcb-eco-agent_v0.2.0.eext`**（支持零依赖离线原生模式 + `:3180` 本地增强模式、当面画布 L1/L2 直改与一键撤回、512px 自定义图标，已提交嘉立创 EDA 扩展广场审核）与 `SKILL.md v0.4.0`（开放 `diagnose`/`dfm`/`search`/`topology`/`verify`/`divider`/`eco-l2` 命令）
- [x] `packages/core` & `packages/eda-bridge`：补齐嘉立创生产前 DFM 审板、动态立创搜库（过滤伪 ID + 7 天磁盘缓存）、立创实时库存/阶梯价查询与搜库直放 Agent 工具、4 类多拓扑适配器（Buck/LDO/接口/MOSFET）、CLI 串行互斥锁与 `.eprj2` 原生解析（全仓自动化测试 `65/65` 全绿）
- [x] `packages/cli/src/bench.ts`：实现 `eco-bench` 多厂商统一评测套件（确定性基线 `5/5` 与 DeepSeek `5/5` 已归档至 `benchmarks/results/SUMMARY.md`）
- [x] **真实开源/官方复杂板实测通过**：完成蓝桥杯 STM32G431 开发板（`.eprj2`，116 颗 10 页）与嘉立创官方 4 层 LED 矩阵板（`.eprj3`，294/295 颗）全链路压力测试
- [ ] **01/15 前**：发布带 `#嘉立创EDA AI生态热身赛` 的实操对比视频参加「全民传播有礼」，收集社区真实试用反馈与 Issue

## Phase 4：10 家模型厂商 `eco-bench` 满额实测与终审交付（01.16 – 02.10）
- [ ] 冻结正式发布版本号（如 `v1.0.0`），运行 `eco-bench` 完成全部 10 家全球模型厂商在同一版本、同一 5 案例上的可复现测试与日志归档
- [ ] 补齐 `docs/ACCEPTANCE_MATRIX.md` 全部运行证据、中文安装复现指南与含异常回滚实录的高清演示视频
- [ ] 截止前留足 48 小时安全缓冲完成官网作品提交与二次复核
