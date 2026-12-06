# Toolbox Desktop

Windows 桌面端效率工具箱（Electron + React + TypeScript + Tailwind CSS）。

## 架构约定

- 宿主壳（`apps/host`）只负责窗口、全局热键、通知、DPAPI 凭证、插件生命周期、RPC 与跨插件 `PluginActionBus`，不写业务逻辑。
- 业务功能放在独立的 `plugins/*` workspace，只通过 `@toolbox/sdk` 与 `@toolbox/ui` 接入。宿主的主进程和渲染进程各有静态注册表，构建时解析插件入口，运行时按需激活服务与加载界面。
- 宿主、共享组件和插件 UI 共用一遍 Tailwind v4 编译。复用主题令牌，使用局部工具类，禁止插件引入全局 CSS。
- 插件数据和 DPAPI 凭证沿用 `<userData>/plugins/<id>/data` 与 `<userData>/secrets/<id>`。启用状态保存在 `plugins-state.json`，首次升级时读取旧插件的开关状态。
- 跨端 Todo 同步以 `contract/sync-contract.md` 与 `contract/golden/*.json` 为唯一事实源，与 `../mobile/plugins/todo/contract/` 保持逐字节一致。
- 插件随宿主打包和发布，通过同一个 GitHub Release 更新 Windows 安装程序。发布版本遵循 SemVer（patch/minor/major）。
