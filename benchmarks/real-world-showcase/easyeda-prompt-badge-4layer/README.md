# 嘉立创官方 4 层 LED 矩阵板 `prompt-badge-4layer`（真实 `.eprj3` 工程实测）

- **上游开源仓库**：[`easyeda/using-easyeda-cli-to-design-pcb-with-ai`](https://github.com/easyeda/using-easyeda-cli-to-design-pcb-with-ai)（`board/rev3-4layer`）
- **工程目录**：`project/`

## `pcb-eco` 实测结果摘要

1. **三端与缺漏审计 (`pcb-eco verify`)**：`SCH = 294 / PCB = 295 / BOM = 294`，精准发现 PCB 底层多出一颗孤立位号 `U6`。
2. **嘉立创生产前 DFM 审板 (`pcb-eco dfm`)**：
   - `4 层` · `96.5 × 49.5 mm` · 板厚 `1.60 mm` · 最小线宽 `5.0 mil` · 最小过孔 `0.305 mm`（焊环 `0.108 mm`）。
   - 贴片分布 `Top 294 颗 / Bottom 1 颗`，精准定位底层仅 `U6` 一颗器件触发**双面 SMT 钢网与换线加价风险（`+¥50`）**，总计工艺提示/加价 `¥100`（`0` 项结构阻断）。
3. **拓扑自动识别 (`pcb-eco topology`)**：自动检出 `U4`（`ME6211C33M5G-N` / `C82942`，LDO 线性稳压器，5 引脚）。
