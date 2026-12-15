# Changelog

## v0.1.1 (2026-12-15)
- 修复嘉立创EDA专业版 `V4.1.x` 中 `127.0.0.1` 被 Electron 内部协议路由拦截导致侧栏白屏的问题，统一切换为 `http://localhost:3180` 放行通道
- 配合工作台服务新增 `Cross-Origin-Resource-Policy: cross-origin` 与 `Cross-Origin-Embedder-Policy: require-corp` 响应头及 `service: "pcb-eco-agent"` 健康检查校验，彻底解决 COEP 严格模式下的跨域 iframe 渲染空白问题
- 为 `headerMenus` 补齐 `blank` 空白编辑页入口，并在内联页面新增 6 秒超时保底提示与「在系统浏览器打开」按钮

## v0.1.0 (2026-12-14)
- 首次发布嘉立创EDA专业版伴侣侧栏扩展包（`.eext`）
- 注册 `home` / `sch` / `pcb` 顶部菜单，支持选区读取（`SCH_SelectControl` / `PCB_SelectControl`）、侧栏嵌入（`?embed=eda`）及一键清除画布高亮标记
