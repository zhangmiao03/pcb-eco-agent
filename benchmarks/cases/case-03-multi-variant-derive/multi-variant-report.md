# Case 03：同源母版多变体自动派生 ECO 对照报告

- **Run ID**：`derive-1797218114239`
- **同源母版**：`/Users/zhangmiao/.gemini/antigravity/scratch/pcb-eco-agent/benchmarks/cases/case-03-multi-variant-derive/project`
- **生成时间**：2026-12-14T03:15:14.239Z

## 一、母版 vs 双派生变体横向对比

| 指标 | 原始母版 (Base) | 变体 A：国产现货降本版 | 变体 B：宽温/耐压加固版 |
|---|---|---|---|
| 主降压芯片 (U1) | TPS54331DR (`C9865`, TI) | **SY8113BADC** (`C78989`, 国产) | **TPS54331DR** (`C9865`, 保留 +125℃) |
| 基础库占比 (Basic Part) | 9/13 (69.2%) | **12/13 (92.3%)** | **12/13 (92.3%)** |
| 扩展库唯一料号数 | 4 种 | **1 种** | **1 种** |
| 三端一致性 (SCH=PCB=BOM) | ✅ 13/13/13 | ✅ 13/13/13 | ✅ 13/13/13 |
| 锁定区坐标漂移 (vs 母版) | 基准 | ✅ 0 漂移 (0 mil) | ✅ 0 漂移 (0 mil) |
| 源文件 `format validate` | ✅ 0 错误 | ✅ 0 错误 | ✅ 0 错误 |

## 二、各变体决策与关键改动摘要

### 国产现货降本版 (variant-domestic-stock)
- 输出目录：`/Users/zhangmiao/.gemini/antigravity/scratch/pcb-eco-agent/benchmarks/cases/case-03-multi-variant-derive/variant-domestic-stock`
- 主电源芯片替换为国产 SY8113BADC (C78989)，重算基础库分压电阻 C25803/C31850（误差 0.8264%）
- L1 同步收敛 3 颗扩展库器件至立创基础库
- PCB 局部围栏重连 10 段，未连接飞线 0 条

### 宽温高耐压加固版 (variant-wide-temp-margin)
- 输出目录：`/Users/zhangmiao/.gemini/antigravity/scratch/pcb-eco-agent/benchmarks/cases/case-03-multi-variant-derive/variant-wide-temp-margin`
- 保留原工业级宽温芯片 TPS54331DR (+125℃)，自动拦截降级替换 SY8113BADC：高温工作上限不达标: 候选器件 85℃ < 目标 125℃
- 自动将 5 颗欠耐压/扩展库器件原位升级为高耐压基础库（含 10V/16V 电容升级为 25V/50V 基础库）
- 12V 母线电容耐压降额隐患全部消除

