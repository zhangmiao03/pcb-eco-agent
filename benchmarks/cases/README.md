# 验收基准样例集（benchmarks/cases）

按立项书承诺，本目录存放 **3 个正常工程样例 + 2 个异常边界样例**（均为真实 `.eprj3` 工程与随仓附带的离线 Datasheet/供应链快照，确保评委零外部依赖 100% 复现）：

1. `case-01-smt-basic-costdown/` — 开源板 SMT 扩展库批量降本（15+ 扩展库阻容/分立件收敛为 `Basic Part`）
2. `case-02-power-non-p2p-eco/` — 电源芯片缺货非 Pin-to-Pin 跨型号改版（自动重算外围反馈分压电阻误差 `<1%` + 局部围栏飞线清零）
3. `case-03-multi-variant-derive/` — 同源母版派生「国产现货版」与「宽温/耐压加固版」两套变体
4. `case-04-err-spec-violation/` — 异常案例：电气规格越限拦截（原 `.eprj3` 哈希 0 改动）
5. `case-05-err-pcb-collision/` — 异常案例：PCB 局部空间干涉自动回滚（`rollbackCommandGroup` + 冲突坐标输出）

> 当前状态：Phase 0 目录规划已完成，各样例真实 `.eprj3` 工程将在 Phase 1–2 陆续提交。
