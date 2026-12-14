# ECO 工程变更与闭环验收报告

- **Run ID**：`eco-1797217234281`
- **事务状态**：✅ 已提交固化（COMMITTED）
- **改版目标**：`smt-costdown`
- **输入工程**：`/Users/zhangmiao/.gemini/antigravity/scratch/pcb-eco-agent/benchmarks/cases/case-01-smt-basic-costdown/project`
- **输出工程**：`/Users/zhangmiao/.gemini/antigravity/scratch/pcb-eco-agent/benchmarks/cases/case-01-smt-basic-costdown/output-costdown`
- **生成时间**：2026-12-14T03:00:34.281Z

## 一、改版前后量化对照

| 指标 | 改版前（Before） | 改版后（After） | 变化 |
|---|---:|---:|---|
| BOM 器件总数 | 22 | 22 | 保持一致 |
| 基础库器件数（Basic Part） | 2 (9.1%) | 18 (81.8%) | +16 颗 (+72.7%) |
| 扩展库唯一料号数（Extended SKU） | 16 | 3 | -13 种 |
| 预估节省 SMT 扩展库换料费 | ¥0 | **¥260** | 按参考标准 ¥20/种 |

## 二、三重闭环复验与锁定区审计

| 校验项 | 改前基线 | 改后结果 | 结论 |
|---|---:|---:|---|
| 锁定区坐标零漂移（容差 ≤ 1e-6 mil） | 锁定 6 颗 | 漂移 0 颗（最大 0 mil） | ✅ PASS |
| 原理图 ERC/DRC（`SCH_Drc`） | 3 条 | 3 条（Δ=0） | ✅ PASS (0 新增) |
| PCB DRC（`PCB_Drc.checkDetailed`） | 1 条 | 0 条（Δ=-1） | ✅ PASS (0 新增) |
| 未连接飞线（`getRatlines`） | 0 条 | 0 条（Δ=0） | ✅ PASS (0 新增) |
| 源文件格式校验（`format validate`） | — | 0 错误 | ✅ PASS |

## 三、已执行替换明细（共 16 颗）

| 位号 | 原立创编号 | 原器件 | 新立创编号（Basic） | 新器件 | 写入方式 | PCB 位置漂移 (mil) |
|---|---|---|---|---|---|---:|
| R1 | C859094 | RC0603FR-0710KP | **C25804** | 0603WAF1002T5E | `source-replace-fallback` | 0.000000 |
| R2 | C859094 | RC0603FR-0710KP | **C25804** | 0603WAF1002T5E | `source-replace-fallback` | 0.000000 |
| R3 | C2989263 | TC0350B5101T5F | **C23186** | 0603WAF5101T5E | `source-replace-fallback` | 0.000000 |
| R4 | C2989263 | TC0350B5101T5F | **C23186** | 0603WAF5101T5E | `source-replace-fallback` | 0.000000 |
| R5 | C3016318 | SCR0603F4K7 | **C23162** | 0603WAF4701T5E | `source-replace-fallback` | 0.000000 |
| R6 | C3016318 | SCR0603F4K7 | **C23162** | 0603WAF4701T5E | `source-replace-fallback` | 0.000000 |
| R7 | C49238115 | ADD03K1001FT | **C21190** | 0603WAF1001T5E | `source-replace-fallback` | 0.000000 |
| R8 | C1854848 | CRCW0603100KFHEAP | **C25803** | 0603WAF1003T5E | `source-replace-fallback` | 0.000000 |
| R9 | C18186126 | TC0350B1000T5F | **C22775** | 0603WAF1000T5E | `source-replace-fallback` | 0.000000 |
| R10 | C49653044 | GR0603F220RT5G00 | **C22962** | 0603WAF2200T5E | `source-replace-fallback` | 0.000000 |
| R11 | C5139660 | ABD03K105JT | **C22935** | 0603WAF1004T5E | `source-replace-fallback` | 0.000000 |
| R12 | C53425172 | RI0603L000JT | **C21189** | 0603WAF0000T5E | `source-replace-fallback` | 0.000000 |
| R13 | C55260182 | RMC1/16SK222FTH | **C25879** | 0402WGF2201TCE | `source-replace-fallback` | 0.000000 |
| R14 | C7058563 | RP0402BRD073K3L | **C25890** | 0402WGF3301TCE | `source-replace-fallback` | 0.000000 |
| C3 | C54824972 | 2F01MC105X3M9D0 | **C15849** | CL10A105KB8NNNC | `source-replace` | 0.000000 |
| C5 | C56174824 | 2F01MC104X2M7D0 | **C1525** | CL05B104KO5NNNC | `source-replace` | 0.000000 |

## 四、安全护栏拦截与待人工/L2 决策项（共 4 颗）

| 位号 | 原立创编号 | 原器件 | 动作类别 | 拦截/保留说明 |
|---|---|---|---|---|
| C1 | C25728636 | VJ0603Y104KXBCW1BC | `MANUAL_REVIEW` | 存在同规格基础库 C14663 (50V)，但低于原件耐压要求 (100V)，触发「禁止耐压降级」安全护栏拦截 |
| C2 | C25728636 | VJ0603Y104KXBCW1BC | `MANUAL_REVIEW` | 存在同规格基础库 C14663 (50V)，但低于原件耐压要求 (100V)，触发「禁止耐压降级」安全护栏拦截 |
| C4 | C710990 | GRM21BC8YA106ME11L | `MANUAL_REVIEW` | 存在同规格基础库 C15850 (25V)，但低于原件耐压要求 (35V)，触发「禁止耐压降级」安全护栏拦截 |
| U2 | C82942 | ME6211C33M5G-N | `L2_CROSS_MODEL_ECO` | 扩展库有源芯片/半导体，需结合 Datasheet 核验是否可进行 L2 跨型号现货/国产替料 |
