# Toolbox Desktop

Windows 上的 Electron 效率工具箱。顶栏打开已启用的插件，`Ctrl+Alt+T` 呼出主窗。内置的 DeskTodo 提供待办、规划、思考和积分。用 `Ctrl+Alt+N` 聚焦快速添加待办。

## 构建和启动

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:electron
npm start
```

`npm run build` 将主进程、沙箱 Preload 和 React 界面编译到 `apps/host/dist/`。`npm run test:electron` 使用临时用户目录，在真实 Electron 中验证窗口、插件生命周期、RPC、样式及 DeskTodo 的交互和数据持久化。

## 插件入口和样式

- `packages/sdk` 提供 TypeScript 插件契约、`HOST_API_LEVEL` 和 `PluginActionBus`。
- `packages/ui` 提供共享 React 组件和主题令牌。宿主、共享组件和插件 UI 共用一遍 Tailwind v4 编译，无需插件专用样式表。
- `apps/host` 提供窗口和沙箱 IPC，管理插件启停、快捷键、凭证和通知，不实现插件业务。

新增插件时，在 `plugins/*` 下添加 workspace。参考 `plugins/todo`，将元数据以及主进程和界面入口作为独立的包导出，再分别加入宿主的 `src/main/registry.ts` 和 `src/renderer/registry.ts`。主进程入口默认导出 `DesktopPluginMain`，界面默认导出接收 `PluginUIProps` 的组件。插件可以通过 `getBadge()` 和 `emit('badge', value)` 提供顶栏徽标。

启用的插件在首次打开页面、调用 RPC 或执行其跨插件动作时激活。清单声明 `activateOnStartup` 的启用插件会随应用启动。关闭插件开关会停止插件，保留数据和凭证。

## 用户数据和跨端同步

打开「全局设置 → 云同步 → 连接 Google Drive」。同一设备只登录一次，核对要合并的内容再确认。电脑支持待办与积分、习惯与反思、阅读。饮食与照片在 Android 设备间同步。各组可以独立关闭，不需要 GitHub 私库或个人令牌。软件更新仍使用原 GitHub Release 源。

升级后需重新授权。首次确认前可按组选择只读迁入旧库。普通私人目录使用 `drive.file`，旧隐藏区仅在迁入时按需授权。餐照交给 Dot 和阅读收件都需单独开启。真实账号的识图和自动写回需先按[试运行说明](docs/dot.md)验证。

参阅[迁移、恢复和插件接入](docs/drive.md)与[跨端协议和样本](contract/drive/sync-contract.md)。

v0.3 沿用 v0.2 的 `settings.json`、`window.json`、`<userData>/plugins/todo/data` 与 `<userData>/secrets/todo`。插件启用开关迁移至 `plugins-state.json`，旧文件不会被删除。Todo 同步继续以 `contract/sync-contract.md` 和 `contract/golden/` 为跨端契约。

## 发布和更新

`npm run dist:win` 构建 `release/ToolboxDesktop-Setup.exe` 与 `release/win-unpacked/ToolboxDesktop.exe`。内置插件随宿主一同发布，不单独安装或热更新。在「插件管理」中点击「检查更新」，从「全局设置」配置的 GitHub 仓库（默认 `haaharden/toolbox-desktop`）获取最新宿主 Release。
