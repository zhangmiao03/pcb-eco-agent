# 目标验收对照表（ACCEPTANCE MATRIX）

本表严格对齐「嘉立创EDA AI驱动硬件开发工具生态热身赛」提交的立项目标，每项均绑定可自动化复核的运行证据。随着开发推进逐项勾选并附上真实实测日志路径。

---

## 一、核心能力模块验收清单

| 编号 | 立项核心目标 | 量化验收标准 | 当前状态 | 证据路径 |
|---|---|---|---|---|
| **M1** | 供应链与裕量分级诊断 | 识别 `.eprj3` 全部 BOM 器件的立创 C 编号、`Basic/Extended Part` 类别、电气规格与耐压/温区裕量隐患，输出结构化诊断 JSON | `[x] 已实现并实测` | `packages/core/src/bom-diagnoser.ts`、`packages/eda-bridge/src/eprj3-reader.ts`、`benchmarks/cases/case-01-smt-basic-costdown/diagnose-report.md` |
| **M2** | 跨手册推理与确定性公式验算 | 解析新旧 Datasheet 核验耐压/电流/压差/使能逻辑与引脚映射；确定性公式引擎输出反馈分压阻值（拟合基础库 E24/E96，理论误差 `< 1%`） | `[x] 已实现并实测` | `packages/core/src/formula-engine.ts`、`packages/core/src/llm-harness.ts`、`benchmarks/cases/case-02-power-non-p2p-eco/l2-eco-report.md` |
| **M3** | ECO 局部围栏与事务级三端改图 | 支持 1:1 `replace` 与非 Pin-to-Pin 原理图重连、双屏障等待、`importChanges(uuid, true)`、锁定区 0 漂移、局部飞线归零与异常 `rollbackCommandGroup` 回滚 | `[x] 已实现并实测` | `packages/eda-bridge/src/eco-executor.ts`、`packages/eda-bridge/src/l2-eco-executor.ts`、`benchmarks/cases/case-05-err-pcb-collision/case-05-report.md` |
| **M4** | 闭环复验、双视角交付与 Skill/扩展 | 自动复跑 `SCH_Drc`/`PCB_Drc.checkDetailed`/`format validate`；画布 `generateIndicatorMarkers` 高亮；输出 DFM 审板 + ECO 变更单 + `.eext v0.2.0`（离线原生/联机双模式 + 实时画布 L1/L2 直改撤回） + `pcb-eco` Skill/CLI + `eco-bench` | `[x] 已实现并实测` | `apps/web/`、`packages/core/src/dfm-auditor.ts`、`packages/core/src/topology-plugins.ts`、`packages/eda-bridge/src/live-canvas-copilot.ts`、`packages/eda-bridge/src/live-catalog-search.ts`、`packages/eda-extension/`、`skills/pcb-eco-agent/SKILL.md`、`packages/cli/src/bench.ts` |

---

## 二、5 大可运行测试案例验收表（3 正常 + 2 异常）

| 案例 ID | 场景 | 输入工程 | 硬性通过断言 | 状态 |
|---|---|---|---|---|
| **Case 01（正常）** | 开源工程 SMT 基础库批量降本 | `benchmarks/cases/case-01-smt-basic-costdown`（22 颗实测器件，含 20 颗扩展库） | 扩展库收敛至 `Basic Part`；量化输出换料费节省；ERC/DRC 0 新增违例；锁定区坐标 0 漂移；`format validate` 通过 | `[x] 端到端真机验收通过`（基础库 `9.1% → 81.8%`，省 ¥260，锁定区 6 颗 `0 mil` 漂移，`eco-report.md`） |
| **Case 02（正常）** | 电源芯片缺货非 Pin-to-Pin 跨型号改版 | `benchmarks/cases/case-02-power-non-p2p-eco`（TI `TPS54331DR` 8 脚 $V_{ref}=0.8\text{V}$ → 矽力杰 `SY8113BADC` 6 脚 $V_{ref}=0.6\text{V}$） | 自动重算并替换外围反馈电阻（误差 `< 1%`）；原理图重连正确；PCB 局部围栏飞线清零（`ratlines === 0`）；`format validate` 通过 | `[x] 端到端真机验收通过`（`REPLACE_REJECTED` → 6 脚自动重连、`R1=C25803/R2=C31850` 误差 `0.83%`、8 颗锁定区 `0 mil` 漂移、局部布线 10 段飞线归零，`l2-eco-report.md`） |
| **Case 03（正常）** | 同源母版多变体派生 | `benchmarks/cases/case-03-multi-variant-derive`（13 颗实测器件母版） | 从同一母版派生「国产现货版」与「宽温/耐压加固版」两套 `.eprj3`；原理图/PCB/BOM 三端 100% 一致；输出完整 ECO 单 | `[x] 端到端真机验收通过`（变体 A 换 `SY8113BADC` 飞线 0；变体 B 保 `+125℃` 主控并升级 5 颗欠耐压/扩展件为 25V/50V 基础库；双变体三端 `13/13/13` 100% 一致、`0 mil` 漂移，`multi-variant-report.md`） |
| **Case 04（异常）** | 电气规格越限拦截 | `benchmarks/cases/case-04-err-spec-violation`（24V 工况拟替换 18V 耐压 `SY8113BADC`） | Agent 依据手册硬指标准确拒改；原 `.eprj3` 全部文件 SHA-256 哈希 0 改动；输出越限参数与手册依据 | `[x] 端到端真机验收通过`（`18V < 24V × 1.2 = 28.8V` 门禁前拦截、SHA-256 100% 零改动，`case-04-report.md`） |
| **Case 05（异常）** | PCB 局部空间干涉自动回滚 | `benchmarks/cases/case-05-err-pcb-collision`（新封装与锁定器件物理重叠） | 检出几何干涉；触发 `rollbackCommandGroup` + 快照回滚；原工程 0 损坏；输出冲突坐标与改板建议 | `[x] 端到端真机验收通过`（检出间距 `36.1 mil < 140 mil` 触发 `rollbackCommandGroup` 回滚、SHA-256 100% 零改动，`case-05-report.md`） |

---

## 二B、真实外部开源/官方复杂板压力测试（`real-world-showcase`）

| 工程 ID | 来源与规模 | 验证重点 | 实测结果摘要 |
|---|---|---|---|
| **蓝桥杯 STM32G431 开发板** | [`Auroranchen/-PCB`](https://github.com/Auroranchen/-PCB)（`.eprj2` SQLite，10 页原理图，116 颗器件） | `.eprj2` 多页解析 + `Basic Part` 收敛 + 超 `100×100mm` 矩形板框与过孔焊环 DFM | ✅ `SCH/PCB/BOM = 116/116/116`；基础库 `13.8% → 43.1%`（省 `¥80`）；检出 `115.0×90.0mm`（`+¥30`）与 `0.050mm` 过孔焊环阻断 |
| **嘉立创官方 4 层 LED 矩阵板** | [`easyeda/using-easyeda-cli-to-design-pcb-with-ai`](https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai)（`.eprj3`，4 层板，294/295 颗器件） | 4 层叠层识别 + 双面贴片最小成本预警 + 三端一致性核查 + LDO 拓扑识别 | ✅ 识别 `4 层`（`96.5×49.5mm`）、底层唯一器件 `U6` 双面贴片加价（`+¥50`）、`U4` LDO 拓扑与 PCB 孤立位号 `U6` |

---

## 三、全球 10 家模型厂商同版本兼容性实测矩阵（`eco-bench`）

规则要求：**使用同一作品版本、同一组测试样例**实测通过，每家厂商注明模型名称、版本、运行命令与日志路径。

| # | 模型厂商 | 目标模型与版本 | 5 案例通过率 | 公式误差 `<1%` | 异常拒改/回滚 | 运行记录 |
|---|---|---|---|---|---|---|
| 1 | OpenAI | 待冻结版本实测 | — | — | — | 待运行 |
| 2 | Anthropic | 待冻结版本实测 | — | — | — | 待运行 |
| 3 | Google | 待冻结版本实测 | — | — | — | 待运行 |
| 4 | DeepSeek | `deepseek-chat`（同版本 `cdb1b38` 真机实测） | ✅ **5/5** | ✅ `0.8264%` (`C25803/C31850`) | ✅ 100%（24V 拒改 + 125℃ 拦截 + 干涉回滚） | `benchmarks/results/deepseek.json` |
| 5 | 阿里云（通义千问 Qwen） | 待冻结版本实测 | — | — | — | 待运行 |
| 6 | 智谱 AI（GLM） | 待冻结版本实测 | — | — | — | 待运行 |
| 7 | 月之暗面（Kimi） | 待冻结版本实测 | — | — | — | 待运行 |
| 8 | MiniMax | 待冻结版本实测 | — | — | — | 待运行 |
| 9 | 字节跳动（豆包 Doubao） | 待冻结版本实测 | — | — | — | 待运行 |
| 10 | Mistral AI | 待冻结版本实测 | — | — | — | 待运行 |
