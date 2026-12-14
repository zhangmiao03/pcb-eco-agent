# BOM 供应链齐套与裕量诊断报告

- **工程路径**：`/Users/zhangmiao/.gemini/antigravity/scratch/pcb-eco-agent/benchmarks/cases/case-01-smt-basic-costdown/project`
- **改版目标**：`smt-costdown`
- **解析模式**：`offline-snapshot`
- **BOM 器件总数**：22 颗（唯一料号 18 种）
- **当前基础库占比**：9.1%（Basic: 2 / Extended: 20 / Unknown: 0）
- **L1 一键基础库收敛后预计占比**：**86.4%**（可平替 17 颗 / 14 种扩展库料号）
- **预估节省 SMT 扩展库换料费**：**¥280**（按参考标准 ¥20/种计算）
- **L2 跨型号芯片替料 / 停产风险项**：1 颗（其中停产/缺货 0 颗）
- **耐压 / 宽温裕量告警项**：0 颗

## 逐位号诊断明细

| 位号 | 原立创编号 | 原器件 | 封装 | 库类别 | 建议动作 | 推荐基础库料号 | 说明 |
|---|---|---|---|---|---|---|---|
| R1 | C859094 | RC0603FR-0710KP | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C25804 (0603WAF1002T5E) | 扩展库 10kΩ (0603) 可无损收敛至立创基础库 C25804 (0603WAF1002T5E) |
| R2 | C859094 | RC0603FR-0710KP | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C25804 (0603WAF1002T5E) | 扩展库 10kΩ (0603) 可无损收敛至立创基础库 C25804 (0603WAF1002T5E) |
| R3 | C2989263 | TC0350B5101T5F | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C23186 (0603WAF5101T5E) | 扩展库 5.1kΩ (0603) 可无损收敛至立创基础库 C23186 (0603WAF5101T5E) |
| R4 | C2989263 | TC0350B5101T5F | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C23186 (0603WAF5101T5E) | 扩展库 5.1kΩ (0603) 可无损收敛至立创基础库 C23186 (0603WAF5101T5E) |
| R5 | C3016318 | SCR0603F4K7 | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C23162 (0603WAF4701T5E) | 扩展库 4.7kΩ (0603) 可无损收敛至立创基础库 C23162 (0603WAF4701T5E) |
| R6 | C3016318 | SCR0603F4K7 | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C23162 (0603WAF4701T5E) | 扩展库 4.7kΩ (0603) 可无损收敛至立创基础库 C23162 (0603WAF4701T5E) |
| R7 | C49238115 | ADD03K1001FT | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C21190 (0603WAF1001T5E) | 扩展库 1kΩ (0603) 可无损收敛至立创基础库 C21190 (0603WAF1001T5E) |
| R8 | C1854848 | CRCW0603100KFHEAP | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C25803 (0603WAF1003T5E) | 扩展库 100kΩ (0603) 可无损收敛至立创基础库 C25803 (0603WAF1003T5E) |
| R9 | C18186126 | TC0350B1000T5F | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C22775 (0603WAF1000T5E) | 扩展库 100Ω (0603) 可无损收敛至立创基础库 C22775 (0603WAF1000T5E) |
| R10 | C49653044 | GR0603F220RT5G00 | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C22962 (0603WAF2200T5E) | 扩展库 220Ω (0603) 可无损收敛至立创基础库 C22962 (0603WAF2200T5E) |
| R11 | C5139660 | ABD03K105JT | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C22935 (0603WAF1004T5E) | 扩展库 1MΩ (0603) 可无损收敛至立创基础库 C22935 (0603WAF1004T5E) |
| R12 | C53425172 | RI0603L000JT | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C21189 (0603WAF0000T5E) | 扩展库 0Ω (0603) 可无损收敛至立创基础库 C21189 (0603WAF0000T5E) |
| R13 | C55260182 | RMC1/16SK222FTH | 0402 | Extended Part | `L1_BASIC_CONVERGE` | C25879 (0402WGF2201TCE) | 扩展库 2.2kΩ (0402) 可无损收敛至立创基础库 C25879 (0402WGF2201TCE) |
| R14 | C7058563 | RP0402BRD073K3L | 0402 | Extended Part | `L1_BASIC_CONVERGE` | C25890 (0402WGF3301TCE) | 扩展库 3.3kΩ (0402) 可无损收敛至立创基础库 C25890 (0402WGF3301TCE) |
| C1 | C25728636 | VJ0603Y104KXBCW1BC | 0603 | Extended Part | `MANUAL_REVIEW` | — | 存在同规格基础库 C14663 (50V)，但低于原件耐压要求 (100V)，触发「禁止耐压降级」安全护栏拦截 |
| C2 | C25728636 | VJ0603Y104KXBCW1BC | 0603 | Extended Part | `MANUAL_REVIEW` | — | 存在同规格基础库 C14663 (50V)，但低于原件耐压要求 (100V)，触发「禁止耐压降级」安全护栏拦截 |
| C3 | C54824972 | 2F01MC105X3M9D0 | 0603 | Extended Part | `L1_BASIC_CONVERGE` | C15849 (CL10A105KB8NNNC) | 扩展库 1uF (0603) 可无损收敛至立创基础库 C15849 (CL10A105KB8NNNC) |
| C4 | C710990 | GRM21BC8YA106ME11L | 0805 | Extended Part | `L1_BASIC_CONVERGE` | C440198 (CL21A106KBYQNNE) | 扩展库 10uF (0805) 可无损收敛至立创基础库 C440198 (CL21A106KBYQNNE) |
| C5 | C56174824 | 2F01MC104X2M7D0 | 0402 | Extended Part | `L1_BASIC_CONVERGE` | C307331 (CL05B104KB5NNNC) | 扩展库 100nF (0402) 可无损收敛至立创基础库 C307331 (CL05B104KB5NNNC) |
| U1 | C6186 | AMS1117-3.3 | SOT-223 | Basic Part | `KEEP_BASIC` | — | 已命中立创基础库，保持不变 |
| U2 | C82942 | ME6211C33M5G-N | SOT-23-5 | Extended Part | `L2_CROSS_MODEL_ECO` | — | 扩展库有源芯片/半导体，需结合 Datasheet 核验是否可进行 L2 跨型号现货/国产替料 |
| LED1 | C2286 | KT-0603R | 0603 | Basic Part | `KEEP_BASIC` | — | 已命中立创基础库，保持不变 |
