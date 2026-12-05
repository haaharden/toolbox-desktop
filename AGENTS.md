# Toolbox Desktop

Windows 桌面端「一切皆插件」效率工具箱（Electron + React + TypeScript + Tailwind CSS）。

## 架构约定
- 极薄宿主壳（pps/host）只负责窗口壳/浮窗、托盘、全局热键、通知、DPAPI 加密凭证、ECDSA .tbdx 验签加载与 PluginActionBus 跨插件总线，绝不写业务。
- 所有功能以独立插件形式开发（plugins/*），仅通过 @toolbox/sdk 与 @toolbox/ui 交互，严禁全局 CSS 污染，打包为签名 .tbdx 动态加载。
- 跨端 Todo 同步严格以 contract/sync-contract.md 与 contract/golden/*.json 为唯一事实源（与 ../mobile/plugins/todo/contract/ 保持逐字节一致）。
- 仅修改单个插件时仅发布该插件 .tbdx；修改宿主/SDK/UI 时发布桌面宿主包。修订/新增/重构遵循 SemVer（patch/minor/major）。
