# Toolbox Next · Windows

Windows 上的 Electron 效率工具箱。`Ctrl+Alt+T` 呼出主窗，`Ctrl+Alt+N` 聚焦快速添加待办。打开「待办」可管理任务、积分、习惯、反思、饮食和餐照。

在「待办 → 饮食」按天查看记录。同一天的餐次按时间从左到右排列，窗口较窄时自动换行。点击一餐打开详情，再点击图片放大。待办详情可以选择「手机闹钟级强提醒」，同步后由手机按闹钟方式提醒。

## 安装与同步

Toolbox Next 0.1.6 使用 `ToolboxNext-Setup.exe` 安装。已安装 Toolbox Next 的用户可直接升级，继续使用 `%APPDATA%\ToolboxNext` 及原账号设置。饮食已并入「待办」，数据保存在 `plugins\todo\data\meals` 下。升级后请核对餐次和照片，保留原始文件。首次从其他应用迁入本机数据时，请先按下节导入，再运行安装包。

首次连接时打开「全局设置 → 云同步 → 连接 Google Drive」。核对两端显示的邮箱。也可在电脑邮箱菜单和手机云同步的账号选项中查看跨端核对码。勾选同步分组并确认合并。两端均由「待办」插件提供待办与积分、习惯与反思、饮食与照片三组。未开启的组不传输业务数据。

同一账号下，应用仍可读取已授权的普通私人 `Toolbox` 目录。若看到「数据已同步，云端明细待更新」，该组业务记录已经提交，明细稍后重试。Dot 餐照分析需在手机另行开启，并将 Dot 云端任务设为每小时运行一次。

[使用与恢复](docs/drive.md) · [架构与发布准备](docs/architecture.md) · [跨端协议和样本](contract/drive/sync-contract.md) · [Dot 交接](docs/dot.md)

## 从旧应用首次导入本机数据

此步骤仅适用于尚未创建 Toolbox Next 数据目录的设备。已有 Toolbox Next 数据时直接升级，跳过导入。

使用 Windows 免安装包时，请先完整解压。首次启动前可双击 `Import-and-start.cmd`，按 Y 导入并启动。需要 Node.js 24 或以上版本。只想从云端恢复时直接运行 `ToolboxNext.exe`。使用新版期间请退出旧版，避免新旧应用同时修改同一组数据。

关闭新旧应用，保留源目录。用 Node.js 24 或以上版本在本仓库根目录执行 `node tools/import-local-data.mjs`，默认仅预览。核对来源、目标、文件数和总字节数，确认后运行 `node tools/import-local-data.mjs --apply`。

- 默认从 `%APPDATA%\@toolbox\host` 读取，导入到 `%APPDATA%\ToolboxNext`。如需指定路径，两次命令都附上 `--source "<来源绝对路径>" --target "<目标绝对路径>"`。目标父目录须已存在，目标自身必须尚未创建。指定其他目标不会改变应用实际使用的数据目录。
- 导入待办、习惯、规划、反思、想法和积分等业务文件。账号、凭据和设备设置需重新配置。
- 如有未完成事务或文件校验失败，先在来源应用中处理并正常退出。工具不会覆盖已有目标。导入后先核对数据，再按需连接 Drive。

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

清单声明 `activateOnStartup` 或提供云同步适配器的启用插件会随应用启动。其他启用插件在首次打开页面、调用 RPC 或执行其跨插件动作时激活。关闭插件开关会停止插件，保留数据和凭证。

## 发布和更新

在 Windows 上执行 `npm run dist:zip` 可构建免安装压缩包。此命令只打包程序、首次使用说明和可选的本机迁移工具，跳过 NSIS 安装器。用户数据仍保存在独立的应用目录里。

发布者在 Google Cloud 项目 `toolbox-reader-517412` 中配置桌面应用 OAuth 客户端。`apps/host/src/main/google-project.json` 保存公开项目标识。构建时由 `tools/provision-google.mjs` 读取 `TOOLBOX_INSTALLED_CLIENT_FILE` 指向的配置，Windows 正式构建也可使用本机 `%LOCALAPPDATA%\ToolboxNext-Dev\GoogleDrive\windows-oauth.dpapi`。不要提交凭据。

`npm run dist:win` 在检查、测试与构建后，生成 `release-next/ToolboxNext-Setup.exe` 及 `release-next/win-unpacked/ToolboxNext.exe`。

宿主工作区为 `@toolbox/next`，`appId=com.self.toolbox.next`，`productName=ToolboxNext`。插件随宿主一起发布。默认更新源是 `haaharden/toolbox-desktop` 的 GitHub Release。正式版使用 `desktop-vX.Y.Z` 格式的标签，本版为 `desktop-v0.1.6`。附上安装包和同版本的 `latest.yml`，更新器按清单校验安装包 SHA-512。可在「插件管理」中检查更新。
