# Changelog

## v0.1.2 (2026-12-15)
- 彻底消除弹窗拖动卡顿：移除 `iframe/index.html` 内的第二层跨域 `<iframe>`，直接通过 `/api/v1/embed-assets` 在嘉立创单层扩展弹窗内直接挂载 React 工作台（零 OOPIF 进程、同进程渲染），并在嵌入模式下关闭多余阴影与过渡动画
- 打开时自动调用 `SYS_IFrame.modifyIFrame` 贴右停靠（`410×680`），避免挡住原理图中央区域；顶栏新增一键 `靠左 / 靠右` 瞬移切换与 `独立窗` 浏览器弹出按钮
- `headerMenus` 支持在未安装独立浏览器时直接使用，并优化扩展面板与主工程分离交互体验

## v0.1.1 (2026-12-15)
- 修复嘉立创EDA专业版 `V4.1.x` 中 `127.0.0.1` 被 Electron 内部协议路由拦截导致侧栏白屏的问题，统一切换为 `http://localhost:3180` 放行通道
- 配合工作台服务新增 `Cross-Origin-Resource-Policy: cross-origin` 与 `Cross-Origin-Embedder-Policy: require-corp` 响应头及 `service: "pcb-eco-agent"` 健康检查校验，彻底解决 COEP 严格模式下的跨域 iframe 渲染空白问题
- 为 `headerMenus` 补齐 `blank` 空白编辑页入口，并在内联页面新增 6 秒超时保底提示与「在系统浏览器打开」按钮

## v0.1.0 (2026-12-14)
- 首次发布嘉立创EDA专业版伴侣侧栏扩展包（`.eext`）
- 注册 `home` / `sch` / `pcb` 顶部菜单，支持选区读取（`SCH_SelectControl` / `PCB_SelectControl`）、侧栏嵌入（`?embed=eda`）及一键清除画布高亮标记
