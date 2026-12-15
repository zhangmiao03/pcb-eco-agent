# PCB ECO Agent — 嘉立创EDA专业版伴侣插件 (`.eext`)

本扩展为 `pcb-eco-agent` 的轻量级桌面端伴侣入口：
- 顶部菜单注册 **PCB ECO Agent**（打开 AI 侧栏工作台 / 诊断选中器件 / 清除画布高亮标记）
- 通过 `SYS_IFrame.openIFrame` 在嘉立创EDA内部打开单列窄版侧栏（`http://localhost:3180/?embed=eda`）
- 核心供应链扫描、跨芯片安全门禁、`SCH_Netlist` 零 Spec 解析与三端改图全部由本地 Harness 与 `LCEDA-Pro` CLI 确定性执行

## 安装与使用

1. 打开 **嘉立创EDA(专业版)** → `高级 (A)` → `扩展管理器...` → `导入扩展`，选择 `.eext` 文件
2. 在扩展管理器的已安装详情面板切到 **`配置`** 标签，勾选 **「允许外部交互」** 与 **「显示在顶部菜单」**
3. 终端运行 `pnpm workbench` 启动本地 `:3180` 工作台（需响应 `http://localhost:3180`），即可在嘉立创顶部菜单点击 **PCB ECO Agent → 打开 AI 侧栏工作台**
