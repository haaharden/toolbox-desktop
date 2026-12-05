# Toolbox Desktop

Windows 上的 Electron 插件宿主。侧栏打开已启用的插件，托盘和 `Ctrl+Alt+T` 呼出主窗。内置的 DeskTodo 提供待办、规划、思考和积分。用 `Ctrl+Alt+N` 聚焦快速添加待办。

## 构建和启动

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:electron
npm start
```

`npm run build` 将签名的 DeskTodo 包放入 `apps/host/dist/baseline_plugins/`，使用下文的签名密钥配置。宿主启动时通过标准验签流程安装内置包，记录卸载状态，并激活清单中声明 `activateOnStartup` 的启用插件。

`npm run test:electron` 使用已编译的 Preload 和渲染资源，在真实 Electron 中验证通用宿主及独立签名的 DeskTodo。测试生成的密钥和用户数据会在退出时清理。`npm start -- --silent` 只在托盘启动。

## 插件入口和样式

- `packages/sdk` 导出 TypeScript 插件契约、`HOST_API_LEVEL` 和 `PluginActionBus`。
- `packages/ui` 导出 React 组件和 Precision Pine 主题令牌。
- `apps/host` 通过沙箱 Preload 为 React 壳提供白名单 IPC，并管理签名插件、快捷键、凭证、通知和浮窗。

使用 [sample 插件](tests/fixtures/sample/plugin.json) 作为入口结构示例。主进程入口默认导出 `DesktopPluginMain` 对象，插件页面默认导出接收 `PluginUIProps` 的 React 组件。页面可选导出 `getBadge()`，并通过主进程上下文的 `emit('badge', value)` 更新侧栏徽标。跨插件动作使用全局唯一的 ID，例如 `sample.inspect`。宿主在首次调用动作、RPC 或打开插件页面时激活该插件。

UI 使用宿主提供的 React、React DOM、SDK 和组件库实例。编译后的 Tailwind 工具类在插件的 Shadow DOM 内生效，主题变量继承自宿主。插件可将静态资源放在 `assets/` 目录，并通过 `new URL('./assets/example.png', import.meta.url)` 引用它们。插件代码需来自受信发布者，主进程入口拥有 Node.js 运行权限。

## 签名和侧载

```sh
node tools/pack-plugin.mjs <pluginDir> [--key <privatePemPath>] [--out <outDir>]
```

签名私钥按 `--key`、`TOOLBOX_SIGNING_KEY` 指定的 PEM 路径、相邻 `../mobile/keystore/pi-hot-signing-private.pem` 的顺序查找。默认输出到 `out/`。侧载时在插件管理选择 `<id>.tbdx` 或 `<id>-<version>.tbdx`，对应的 `.tbdx.manifest.json` 放在同一目录。

归档为 ZIP，包含 `plugin.json`、`main.mjs`、`ui.mjs` 和可选 `assets/`。签名输入是 UTF-8 紧凑 JSON，键顺序为 `id`、`version`、`minHostApi`、`size`、`sha256`。`sha256` 为整个 ZIP 的小写十六进制摘要，`signature` 为 ECDSA P-256 / SHA-256 的 Base64 DER 签名。宿主使用内置公钥，在解包前验证签名、大小、摘要、API 级别及 ZIP 路径。

宿主在 `<userData>/installed_plugins/<id>/` 管理 `current`、`previous` 和 `staged`。插件主进程入口连续两次启动或激活失败时，宿主尝试回退到上一签名版本。卸载会删除已安装版本，保留 `<userData>/plugins/<id>/data/` 和该插件加密凭证。
