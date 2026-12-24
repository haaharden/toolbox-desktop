# Toolbox Next · Windows 项目约定

Windows 桌面端效率工具箱（Electron + React + TypeScript + Tailwind CSS）。

## 架构约定

- 宿主 `apps/host`（`@toolbox/next`）负责窗口、全局热键、通知、DPAPI 凭据、插件生命周期、RPC、`PluginActionBus`、Google Drive 同步调度与自动更新。业务合并和可读明细生成由各插件的 `CloudAdapter` 实现。
- 业务功能放在 `plugins/*` workspace，只通过 `@toolbox/sdk` 与 `@toolbox/ui` 接入。宿主主进程与渲染进程各有静态注册表，按需激活服务与加载界面。
- 宿主、共享组件和插件 UI 共用一遍 Tailwind v4 编译；复用主题令牌与局部工具类，禁止插件引入全局 CSS。
- 应用标识为 `appId=com.self.toolbox.next`、`productName=ToolboxNext`；用户目录 `%APPDATA%\ToolboxNext`，插件数据与 DPAPI 凭据分别在 `<userData>/plugins/<id>/data` 和 `<userData>/secrets/<id>`。
- 云同步由待办插件提供 `todo`、`habits`、`meals` 三组（饮食代码在 `plugins/todo/src/meals`，本机数据在 `plugins/todo/data/meals`）。详见 [docs/architecture.md](docs/architecture.md)。
- 跨端同步契约和样本位于 `contract/sync-contract.md`、`contract/golden/` 和 `contract/drive/`，须与 `../mobile/plugins/todo/contract/` 保持逐字节一致。
- Google Cloud 项目为 `toolbox-reader-517412`（`apps/host/src/main/google-project.json`）。发布构建由 `tools/provision-google.mjs` 读取本机凭据（`TOOLBOX_INSTALLED_CLIENT_FILE` 或 `%LOCALAPPDATA%\ToolboxNext-Dev\GoogleDrive\windows-oauth.dpapi`），禁止提交凭据。
- 验证执行 `npm run typecheck`、`npm test`、`npm run build`、`npm run test:electron`。发布以 SemVer 更新 `package.json` 及各 workspace/manifest 版本，`npm run dist:win` 生成安装程序，发布至 `haaharden/toolbox-desktop` 的 `desktop-vX.Y.Z` Release（附 `latest.yml`）。
