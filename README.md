# Toolbox Next · Windows

Windows 桌面端效率工具箱（Electron + React + TypeScript）。`Ctrl+Alt+T` 呼出主窗，`Ctrl+Alt+N` 快速添加待办；内置待办、规划、习惯、反思、思考、积分、饮食与餐照管理，以及 Google Drive 跨端同步。

[架构与同步](docs/architecture.md) · [数据合并契约](contract/sync-contract.md) · [Drive 协议](contract/drive/sync-contract.md)

## 开发与验证

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:electron
npm start
```

- `npm run build`：编译主进程、沙箱 Preload 和 React 界面到 `apps/host/dist/`。
- `npm run test:electron`：使用临时 `userData` 在真实 Electron 中验证宿主、待办核心交互与专注 HUD。

## 目录结构

- `apps/host`：Electron 宿主（窗口、IPC、快捷键、通知、DPAPI 凭据、插件管理、Drive 同步调度与更新器）。
- `packages/sdk`：TypeScript 插件契约、`HOST_API_LEVEL` 与 `PluginActionBus`。
- `packages/ui`：共享 React 组件与 Tailwind v4 主题令牌。
- `plugins/todo`：内置待办插件（含饮食与餐照子模块 `src/meals`）。

## 打包与发布

```sh
npm run dist:win   # 检查、测试、构建并生成 release-next/ToolboxNext-Setup.exe
npm run dist:zip   # 构建免安装压缩包
```

发布构建通过 `tools/provision-google.mjs` 从 `TOOLBOX_INSTALLED_CLIENT_FILE` 或 `%LOCALAPPDATA%\ToolboxNext-Dev\GoogleDrive\windows-oauth.dpapi` 注入 OAuth 客户端（项目 `toolbox-reader-517412`），禁止提交凭据。

更新源为 `haaharden/toolbox-desktop` 的 GitHub Release（标签 `desktop-vX.Y.Z`，附安装包及 `latest.yml`）。
