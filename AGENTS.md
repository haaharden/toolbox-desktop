# Toolbox Next · Windows 项目约定

Windows 桌面端效率工具箱（Electron + React + TypeScript + Tailwind CSS）。

## 架构约定

- 宿主 `apps/host`（`@toolbox/next`）负责窗口、全局热键、通知、DPAPI 凭据、插件生命周期、RPC、`PluginActionBus`、同步调度与更新。业务合并和明细生成由各插件的 `CloudAdapter` 实现。
- 业务功能放在独立的 `plugins/*` workspace，只通过 `@toolbox/sdk` 与 `@toolbox/ui` 接入。宿主的主进程和渲染进程各有静态注册表，构建时解析插件入口，运行时按需激活服务与加载界面。
- 宿主、共享组件和插件 UI 共用一遍 Tailwind v4 编译。复用主题令牌，使用局部工具类，禁止插件引入全局 CSS。
- Windows 应用使用 `appId=com.self.toolbox.next` 和 `productName=ToolboxNext`。用户目录为 `%APPDATA%\ToolboxNext`，插件数据和 DPAPI 凭据分别位于 `<userData>/plugins/<id>/data` 与 `<userData>/secrets/<id>`。启用状态保存在 `plugins-state.json`。
- [云同步架构](docs/architecture.md)中，待办插件提供待办与积分、习惯与反思、饮食与照片三组。饮食模块位于 `plugins/todo/src/meals`，本机数据位于 `<userData>/plugins/todo/data/meals`，沿用云端分组标识 `meals`。仅传输已选择分组的业务数据。保留普通私人 Drive 目录兼容性。先提交业务数据，再导出可读明细，失败的明细单独重试。
- 跨端协议和共享样本位于 `contract/sync-contract.md`、`contract/golden/` 和 `contract/drive/`。与 `../mobile/plugins/todo/contract/` 的对应文件保持逐字节一致。
- 两端共用 Google Cloud 项目 `toolbox-reader-517412`。发布构建使用 `tools/provision-google.mjs` 和 `apps/host/src/main/google-project.json`，从 `TOOLBOX_INSTALLED_CLIENT_FILE` 或 `%LOCALAPPDATA%\ToolboxNext-Dev\GoogleDrive\windows-oauth.dpapi` 读取本机配置，禁止提交凭据。Dot 餐照分析由 Android 单独开启，云端任务每小时运行一次。
- 用 `npm run typecheck`、`npm test`、`npm run build`、`npm run test:electron` 验证。插件随宿主打包，`npm run dist:win` 生成 `release-next/ToolboxNext-Setup.exe`。按 SemVer 更新版本，以 `desktop-vX.Y.Z` 发布同一 GitHub Release 的安装程序及 `latest.yml`，当前版本为 `0.1.1`，升级沿用同一应用标识和配置。
