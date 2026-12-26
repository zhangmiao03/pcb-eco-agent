<p align="center">
  <img src="./packages/eda-extension/images/logo.png" width="96" height="96" alt="PCB ECO Agent Logo" />
</p>

<h1 align="center">PCB ECO Agent</h1>

<p align="center">
  <strong>面向嘉立创EDA(专业版)的硬件供应链齐套、当面画布改图与多变体 ECO 重构 Agent</strong>
</p>

<p align="center">
  <a href="https://github.com/zhangmiao03/pcb-eco-agent/releases/tag/v0.2.0"><img src="https://img.shields.io/badge/Release-v0.2.0-10b981?style=flat-square" alt="Release v0.2.0" /></a>
  <a href="https://jlc-ext.com/"><img src="https://img.shields.io/badge/JLCEDA_Pro_Extension-v0.2.0_(.eext)-2563eb?style=flat-square" alt="JLCEDA Extension v0.2.0" /></a>
  <img src="https://img.shields.io/badge/Automated_Tests-65%2F65_Passing-16a34a?style=flat-square" alt="65/65 Passing" />
  <img src="https://img.shields.io/badge/Model_Vendors-10_Registered-6366f1?style=flat-square" alt="10 Model Vendors" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-slate?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center">
  参赛赛道：<strong>嘉立创EDA AI驱动硬件开发工具生态热身赛（AI Agent 赛道）</strong> ｜ 话题标签：<code>#嘉立创EDA AI生态热身赛</code>
</p>

---

## 一、为什么做 PCB ECO Agent？

在硬件打样、小批量 SMT 贴片与开源板卡复刻中，工程师和创客最常被卡死在**「从画完板到能顺利下单生产」的最后一公里**：

1. **缺货 / 停产卡死整单贴片**：开源板或老工程只要有 2–3 颗 IC 在立创商城断货或库存告急，整张 BOM 就无法一站式 SMT；
2. **扩展库换料费推高打样成本**：大量普通 0402/0603 阻容与分立器件未收敛到立创基础库（`Basic Part`），每多 1 种扩展料就要多付 ¥20 换料费；
3. **跨型号非 Pin-to-Pin 替料极易漏改**：普通 1:1 器件替换遇到引脚数不同或基准电压 $V_{ref}$ 变化的芯片会直接失败（`REPLACE_REJECTED`），人工翻 Datasheet、重算反馈分压并同步改原理图/PCB 动辄耗费数小时至数天；
4. **改板怕改坏 & 下单前踩 DFM 坑**：缺少受控事务围栏，改一颗电源芯片容易碰移周边已布好线的关键器件，或因板框超 `100×100mm`、单颗底层器件双面贴片、窄焊环被工厂打回加价。

**PCB ECO Agent** 直接运行在 **嘉立创EDA(专业版) 桌面端内嵌侧栏（`.eext`） + 本地 Web 双视角工作台 + 开放 `pcb-eco` CLI / Agent Skill** 之上，将「**查库存与基础库 → 跨手册安全门禁与确定性分压重算 → 当面画布 L1/L2 直改与一键撤回 → DFM 审板与一键导出嘉立创投产下单包**」打通为可审计、可回滚的工程闭环。

---

## 二、产品实拍与核心体验

### 1. 实时直连嘉立创EDA画布：当面 L1 降本 / L2 换芯 / 点击位号定位 / DFM 审板

![Web 双视角工作台与嘉立创EDA实时副驾驶](./docs/images/workbench-live-copilot.png)

### 2. 非 Pin-to-Pin 跨型号电源改版：确定性分压重算 + `HardwareAudit/v1` 证据链

![L2 跨型号电源改版专业审计视角](./docs/images/workbench-l2-audit.png)

### 3. 嘉立创EDA专业版内嵌侧栏（`.eext v0.2.0`）：空画布基础库快放 & 一键体验真实示范板

<p align="center">
  <img src="./docs/images/eda-sidebar-copilot.png" width="380" alt="嘉立创EDA专业版内嵌侧栏" />
</p>

---

## 三、嘉立创EDA扩展安装指南（双模式运行）

`pcb-eco-agent` 配套的嘉立创EDA专业版扩展 **`v0.2.0`** 已按官方 `jlc-ext.com` 全部 8 项上架规范打包并通过系统校验（已提交 **嘉立创 EDA 扩展广场** 审核中，审核通过后公开主页为 `https://jlc-ext.com/item/eda_wyoaleqk/pcb-eco-agent`）。

### 方式 A：通过 GitHub Release 手动导入（立即可用）
1. 前往 [Releases `v0.2.0`](https://github.com/zhangmiao03/pcb-eco-agent/releases/tag/v0.2.0) 下载 **`pcb-eco-agent_v0.2.0.eext`**（或本地构建 `packages/eda-extension/build/dist/pcb-eco-agent_v0.2.0.eext`）；
2. 打开 **嘉立创EDA(专业版)**（实测 `v4.1.128`，推荐开启**半离线模式 `HALF_OFFLINE`**），进入顶部菜单 **「高级 → 扩展管理器 → 导入扩展文件」** 选择 `.eext` 完成安装；
3. 点击顶部菜单 **「PCB ECO Agent → 打开 AI 侧栏工作台」** 即可呼出侧栏。

### 方式 B：通过嘉立创 EDA 扩展广场搜索安装（审核上线后支持自动更新）
- 在嘉立创EDA专业版「扩展管理器 → 扩展广场」搜索 **`PCB ECO Agent`** 一键安装，并可开启**自动更新**。

### 双模式能力对照

| 运行模式 | 环境要求 | 已提供能力 |
|---|---|---|
| **模式 1 · 零依赖开箱离线模式** | 仅安装 `.eext`，**无需 Node.js / 本地服务** | 通过原生 `eda.*` API 直接运行：原理图 BOM 基础库占比与换料费扫描、点击位号蓝圈缩放定位、扩展库橙圈高亮与跨页清除、原理图/PCB 左右分屏对照、一键 PCB 3D 预览、空画布常用基础库快放（`AMS1117-3.3` / `10kΩ` / `100nF` / `10uF`）、一键生成嘉立创 SMT/PCB 下单链接与复制 |
| **模式 2 · 本地 AI 副驾驶增强模式** | 在扩展设置勾选「允许外部交互」，本机运行 `pnpm workbench`（`:3180`） | 无感解锁全部 AI 与真机事务能力：**当面画布一键 L1 批量降本 + 一键撤回**、**当面画布 L2 缺货跨型号换芯片 + 一键撤回**、**AI 对话实时查立创库存/阶梯报价（GFM 表格）与搜库直放**、10 家全球模型自由切换、`DeepSeek-V4.1-Flash` 手册截图多模态审图、DFM 生产前工艺审板与一键导出原生 UTF-16LE `JLCPCB_BOM.csv` / `CPL.csv` / `Gerber.zip` |

---

## 四、系统架构与「确定性内核 × 大模型推理」解耦设计

为彻底杜绝大模型在硬件改图中的**算术幻觉、坐标漂移与破坏性误改**，系统采用分层解耦 Harness 架构（详见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)）：

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 交互与生态接入层                                                         │
│  · 嘉立创EDA内嵌侧栏 (.eext v0.2.0，支持离线原生 + 本地 :3180 增强)        │
│  · Web 双视角工作台 (极简复刻视角 / 专业 ECO 审计 / DFM 审板 / SSE 纠偏)   │
│  · 外部 AI 协同 (skills/pcb-eco-agent/SKILL.md + pcb-eco 开放 CLI)        │
├─────────────────────────────────────────────────────────────────────────┤
│ Agent Harness 与多厂商模型协议层 (packages/core + packages/cli)           │
│  · 全球 10 家模型厂商统一接口 (OpenAI-Compatible / Anthropic / Gemini)    │
│  · 多模态 Datasheet 提取 + 实时立创库存报价 + 搜库直放工具 + 防死循环监督    │
├─────────────────────────────────────────────────────────────────────────┤
│ 确定性硬件工程内核 (Zero-Hallucination Deterministic Core)                 │
│  · E24/E96 立创基础库反馈分压求解 (误差 <1%) & 耐压/温区安全裕量硬门禁     │
│  · JLCPCB DFM 工艺审板 (100×100mm / 叠层 / 双面贴片 / 线宽焊环 / 盘中孔)   │
│  · 4 类可插拔拓扑适配器 (Buck / LDO / RS485·CAN·UART / 功率 MOSFET)       │
├─────────────────────────────────────────────────────────────────────────┤
│ LCEDA-Pro 真机桌面桥接层 (packages/eda-bridge，串行互斥锁)                 │
│  · 原生 .eprj3 & .eprj2 (SQLite) 解析 · SCH_Netlist 零 Spec 网表追踪       │
│  · SCH_Source* 双屏障写入 · PCB 局部围栏 + rollbackCommandGroup 事务回滚   │
│  · 当面画布 L1/L2 实时改图 + 本地备份一键撤回 · pcb_ManufactureData 投产包 │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 五、真机全链路实测与开源复杂板压测成绩

> 所有结果均在 **macOS arm64 + 嘉立创EDA专业版 `v4.1.128`（`HALF_OFFLINE`）** 实机运行并留存报告与测试断言，区分「自动化单测」「5 大基准案例」「外部真实复杂板」与「实时画布交互」如实标注。

### 1. 5 大标准验收案例（3 正常 + 2 异常安全门禁）

| 案例 ID | 测试场景 | 实测关键量化结果 | 状态 | 证据目录 |
|---|---|---|---|---|
| **Case 01（正常）** | 开源工程 SMT 基础库批量降本 | 离线事务：基础库 `9.1% → 81.8%`（省 ¥260），拦截 3 颗高耐压电容；实时画布直改：`17/17` 器件收敛至 `86.4%`（省 ¥280），PCB 同步成功且一键撤回 `17/17` 0 失败 | ✅ 真机通过 | `benchmarks/cases/case-01-smt-basic-costdown` |
| **Case 02（正常）** | 电源芯片缺货非 Pin-to-Pin 跨型号改版 | `TPS54331DR (8P, Vref=0.8V)` 触发 `REPLACE_REJECTED` 后跨型号换国产 `SY8113BADC (6P, C78989, Vref=0.6V)`：6 脚自动重连、分压重算 `R1=100kΩ(C25803)/R2=22kΩ(C31850)`（输出 `3.3273V`，误差 `0.8264%`）、8 颗锁定件 `0 mil` 漂移、局部布线 10 段飞线归零；实时画布 L2 直改 + 一键撤回 `3/3` 0 失败 | ✅ 真机通过 | `benchmarks/cases/case-02-power-non-p2p-eco` |
| **Case 03（正常）** | 同源母版一键派生双变体 | 同一 13 器件母版自动派生「国产现货降本版（`SY8113BADC`、`92.3%` 基础库、飞线 0）」与「宽温/耐压加固版（拒降 `+85℃` 芯片并升级 5 颗欠耐压件，基础库 `92.3%`）」，双变体三端 `13/13/13` 一致、`0 mil` 漂移 | ✅ 真机通过 | `benchmarks/cases/case-03-multi-variant-derive` |
| **Case 04（异常）** | 电气规格耐压越限拦截 | 24V 输入工况尝试替换 18V 耐压 `SY8113BADC` 时门禁前拦截（`18V < 24V × 1.2 = 28.8V`），原 `.eprj3` SHA-256 哈希 100% 零改动（离线与实时画布 L2 门禁均已实测） | ✅ 真机通过 | `benchmarks/cases/case-04-err-spec-violation` |
| **Case 05（异常）** | PCB 空间干涉自动回滚 | 模拟新封装进入锁定件禁区（`36.1 mil < 140 mil`）自动触发 `rollbackCommandGroup` 事务回滚，输出坐标级冲突建议，源工程零损坏 | ✅ 真机通过 | `benchmarks/cases/case-05-err-pcb-collision` |

### 2. 真实复杂板与零 Spec 跨型号重构压测（`benchmarks/real-world-showcase`）

| 工程 | 格式与规模 | 实测亮点 |
|---|---|---|
| **24V 工业 RS485 物联网网关（零 `eco-spec.json`）** | `.eprj3` · 18 颗器件 | 纯靠 `SCH_Netlist` 自动追踪 Buck 网表并直提 `C509397` 封装引脚，将 `TPS54331DR (8P)` 重构为国产 `SCT2430STER (9P ESOP-8, 40V, +125℃)`：重连 7 脚（含 `Pin 9 EP->GND`）、分压 `39kΩ(C23153)/7.5kΩ(C23234)`（输出 `4.96V`，误差 `0.8%`）、12 颗锁定件 `0 mil` 漂移、飞线 `0 → 0` |
| **[蓝桥杯 STM32G431 开发板](https://github.com/Auroranchen/-PCB)**（外部开源） | `.eprj2` (SQLite) · 10 页原理图 · 116 颗器件 | 原生解析 `.eprj2` 多页工程实现三端 `116/116/116` 一致；检出 `115.0×90.0mm` 超 `100×100mm` 界限（`+¥30`）与 `0.050mm` 窄焊环阻断；34 颗阻容可收敛基础库（`13.8% → 43.1%`，省 `¥80`） |
| **[嘉立创官方 4 层 LED 矩阵板](https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai)**（官方复杂板） | `.eprj3` · 4 层叠层 · 294/295 颗器件 | 自动识别 4 层叠层（`96.5×49.5mm`）、Bottom 唯一器件 `U6` 触发双面贴片最小成本加价预警（`+¥50`）与三端孤立位号核查，并定位 `U4 ME6211` LDO 拓扑 |

### 3. 自动化测试套件（`pnpm test`）

| 包名 | 覆盖范围 | 实测结果 |
|---|---|---|
| `@pcb-eco/core` | 电路分压/安全裕量公式引擎、BOM 诊断、10 厂商协议路由、JLCPCB DFM 审板、4 类拓扑插件 | **34 / 34** 通过 |
| `@pcb-eco/eda-bridge` | `.eprj3/.eprj2` 解析、L1/L2 事务改图、通用网表追踪、实时画布直改与撤回、投产包、动态搜库缓存 | **20 / 20** 通过 |
| `@pcb-eco/cli` | Harness 工具闭环、JSONL 会话持久化、`pcb-eco` CLI 子命令、`eco-bench` 评测器 | **9 / 9** 通过 |
| `@pcb-eco/eda-extension` | `.eext v0.2.0` 打包校验、IIFE 入口导出、`SYS_IFrame` 与画布选区桥接 | **2 / 2** 通过 |
| **合计** | `pnpm build && pnpm test` 全仓库回归 | **65 / 65 全绿** |

---

## 六、全球 10 家模型厂商接入与 `eco-bench` 同版本实测矩阵

`packages/core/src/llm-harness.ts` 已完整注册 **全球 10 家主流大模型厂商**（统一覆盖 `openai-compatible`、`anthropic`、`google-gemini` 三套原生协议与结构化 JSON Schema 校验），可通过 `pnpm bench --vendor <vendor|all|deterministic>` 在同一作品版本与同一套 5 案例上复现验证（汇总归档见 [benchmarks/results/SUMMARY.md](./benchmarks/results/SUMMARY.md)）：

| # | 模型厂商 | 协议栈 | 默认模型 | 环境变量 | 当前实测状态 |
|---|---|---|---|---|---|
| 1 | **OpenAI** | `openai-compatible` | `gpt-4o-mini` | `OPENAI_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 2 | **Anthropic** | `anthropic` | `claude-3-5-sonnet-latest` | `ANTHROPIC_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 3 | **Google** | `google-gemini` | `gemini-2.5-flash` | `GEMINI_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 4 | **DeepSeek** | `openai-compatible` | `deepseek-flash` (`DeepSeek-V4.1-Flash` / `deepseek-chat`) | `DEEPSEEK_API_KEY` | ✅ **已实测通过**：`eco-bench` **5/5**、6/6 引脚精准映射、分压误差 `0.8264%`、门禁 `100%`（平均 `862 ms`，证据见 [`deepseek.json`](./benchmarks/results/deepseek.json)）；且已实测对话调用实时立创库存工具（32/32 SKU） |
| 5 | **阿里云（通义千问 Qwen）** | `openai-compatible` | `qwen-plus` | `DASHSCOPE_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 6 | **智谱 AI（GLM）** | `openai-compatible` | `glm-4-plus` | `ZHIPU_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 7 | **月之暗面（Kimi）** | `openai-compatible` | `moonshot-v1-8k` | `MOONSHOT_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 8 | **MiniMax** | `openai-compatible` | `MiniMax-Text-01` | `MINIMAX_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 9 | **字节跳动（豆包 Doubao）** | `openai-compatible` | `doubao-1-5-pro-32k-250115` | `ARK_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| 10 | **Mistral AI** | `openai-compatible` | `mistral-large-latest` | `MISTRAL_API_KEY` | 已注册就绪（待配置 Key 实测归档） |
| — | **确定性内核基线（Zero API Key）** | `deterministic` | 本地确定性引擎 | 无需 Key | ✅ **已实测通过**：**5/5**、分压误差 `0.8264%`、门禁 `100%`（[`deterministic.json`](./benchmarks/results/deterministic.json)） |

---

## 七、快速复现指南（本地一键启动）

### 前置条件
- Node.js `>= 20` 与 `pnpm >= 9`
- **嘉立创EDA(专业版) 桌面客户端 `v4.1.118+`**（已实测 `v4.1.128`，建议开启**半离线模式 `HALF_OFFLINE`** 以支持 `.eprj3` 双向同步与在线立创库查询）

### 安装、编译与测试

```bash
git clone https://github.com/zhangmiao03/pcb-eco-agent.git
cd pcb-eco-agent
pnpm install && pnpm build && pnpm test
```

### 一键启动 Web 双视角工作台 & 伴侣插件后端

```bash
# 可选：配置任意一家已支持厂商的 API Key（以 DeepSeek 为例）
export DEEPSEEK_API_KEY="your-api-key"
pnpm workbench
# 浏览器打开 http://127.0.0.1:3180，同时自动为嘉立创EDA内嵌侧栏提供 AI 副驾驶能力
```

### 常用 CLI 一键验收命令

```bash
# 1. BOM 诊断 & L1 基础库事务降本（Case 01）
pnpm pcb-eco diagnose --project benchmarks/cases/case-01-smt-basic-costdown/project --target smt-costdown
pnpm pcb-eco apply --project benchmarks/cases/case-01-smt-basic-costdown/project --out-project /tmp/case01-out --target smt-costdown

# 2. 嘉立创 DFM 工艺审板（支持 .eprj3 & .eprj2）、动态搜库与多拓扑识别
pnpm pcb-eco dfm --project benchmarks/real-world-showcase/stm32g431-lanqiao-devboard/stm32g431-lanqiao.eprj2
pnpm pcb-eco search --query "10k 0805" --basic --live
pnpm pcb-eco topology --project benchmarks/real-world-showcase/easyeda-prompt-badge-4layer/project

# 3. 非 Pin-to-Pin 跨型号电源改版（含零 Spec 工业网关 24V 实战）
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --out-project /tmp/case02-out
pnpm pcb-eco eco-l2 --project benchmarks/real-world-showcase/industrial-24v-iot-hub/project --candidate C509397 --vendor deepseek --out-project /tmp/showcase-out

# 4. 同源母版一键派生双变体（Case 03）& 异常门禁零改动复验（Case 04 / Case 05）
pnpm pcb-eco derive --project benchmarks/cases/case-03-multi-variant-derive/project --spec benchmarks/cases/case-03-multi-variant-derive/eco-spec.json --out-dir /tmp/case03-out
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --override-vin 24
pnpm pcb-eco eco-l2 --project benchmarks/cases/case-02-power-non-p2p-eco/project --spec benchmarks/cases/case-02-power-non-p2p-eco/eco-spec.json --simulate-collision

# 5. 一键导出嘉立创 SMT 投产下单包（BOM + CPL + Gerber + 直达下单 URL）
pnpm pcb-eco export-smt --project benchmarks/cases/case-01-smt-basic-costdown/output-costdown --out-dir /tmp/smt-pack

# 6. 运行 eco-bench 多厂商同版本基准评测 & 导出 Agent Skill 给其他 AI 调用
pnpm bench --vendor deterministic
pnpm bench --vendor all
pnpm skill:install
```

---

## 八、仓库结构与核心文档

```text
pcb-eco-agent/
├── apps/
│   └── web/                  # Web 双视角工作台 + LiveCanvasCopilotDock（实时画布 L1/L2 副驾驶）
├── packages/
│   ├── core/                 # 电路公式引擎、JLCPCB DFM 审板内核、4 类拓扑插件、10 厂商模型协议路由
│   ├── eda-bridge/           # LCEDA-Pro 桌面桥接、.eprj3/.eprj2 解析、实时画布直改与撤回、动态搜库、投产包
│   ├── eda-extension/        # 嘉立创EDA专业版扩展包（v0.2.0 .eext，离线原生 + 本地增强双模式，512px 图标）
│   └── cli/                  # pcb-eco CLI、模块化 Harness 引擎、实时库存/放料工具、工作台服务与 eco-bench
├── skills/
│   └── pcb-eco-agent/        # 标准 Agent Skill（SKILL.md），让 Claude Code / Codex / Cursor / Antigravity 直接调用
├── benchmarks/
│   ├── cases/                # 3 正常 + 2 异常标准验收工程与真机报告
│   ├── real-world-showcase/  # 蓝桥杯 STM32G431 (.eprj2)、嘉立创官方 4 层板、24V 工业网关实战工程
│   └── results/              # eco-bench 同版本多厂商实测归档
├── docs/
│   ├── ARCHITECTURE.md       # 系统架构与 LCEDA-Pro 实测接口边界
│   ├── ACCEPTANCE_MATRIX.md  # 立项目标验收对照表与全链路实测记录
│   ├── ROADMAP.md            # 研发与冲冠路线图
│   └── images/               # 实机产品界面与审计截图
└── scripts/                  # 本地环境探测与 LCEDA-Pro 探针脚本
```

- 系统架构与接口边界：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- 立项目标验收对照表：[docs/ACCEPTANCE_MATRIX.md](./docs/ACCEPTANCE_MATRIX.md)
- 研发与冲冠路线图：[docs/ROADMAP.md](./docs/ROADMAP.md)
- 扩展更新日志：[packages/eda-extension/CHANGELOG.md](./packages/eda-extension/CHANGELOG.md)

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

---

`#嘉立创EDA AI生态热身赛`
