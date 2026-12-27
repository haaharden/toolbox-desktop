# Toolbox Next · Windows

Windows 桌面端效率工具箱（Electron + React + TypeScript）。`Ctrl+Alt+T` 呼出主窗，`Ctrl+Alt+N` 快速添加待办。侧栏可直达待办、规划、思考、专注、回顾、文章和 SIBO，底部是 Dot 和云同步。

[Dot 连接与使用](docs/dot.md) · [架构与同步](docs/architecture.md) · [数据合并契约](contract/sync-contract.md) · [Drive 协议](contract/drive/sync-contract.md)

在「Dot」开启云端收件箱，完成首次同步后把使用指令交给 Dot。聊天时可让 Dot 记待办、整理规划和思考或写一条回顾。开启「饮食与照片」后，还能单独委托 Dot 定时核对并分析新晚餐，结果随同步回填。两端使用同一 Google Drive 账号，任一端都能独立接收。Windows 本机接口默认关闭。

规划先看目标、最近进展和下一步，思考先看结论和理由。你可以直接校正，打开「历史」恢复旧稿或切回原文。只有你点「放到今天」才从规划创建待办。待办旁的 5 分钟会直接计入专注，不自动完成待办。

需要暂时隐藏私密内容时点「隐私遮挡」，点「显示全部」恢复。升级后沿用原有过滤范围，直到你主动显示全部。在「回顾」可按需设置每日提醒、查看积分历史。新操作不再加扣分，娱乐无需计时或兑换。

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
- `npm run test:electron` 使用临时配置和离屏渲染验证宿主、待办、规划和专注浮窗。截图目录只影响文件输出。测试监测建窗、显示、激活和退出，禁用系统通知、全局快捷键、系统弹窗、外部打开、云端和更新。
- 仅在明确需要可见窗口时手动运行 `npm run test:electron:native`。它会显示并聚焦试验窗口，额外覆盖任务栏、原生最小化与还原、最大化、全屏切换、置顶和浮窗拖动边框命中测试。

[SIBO 饮食手册、批量导入与回退](docs/diet.md) 包含 Node 命令、私密预览、结构化补充和安装版兼容条件。

## 目录结构

- `apps/host`：Electron 宿主（窗口、IPC、快捷键、通知、DPAPI 凭据、插件管理、Drive 同步调度与更新器）。
- `packages/sdk`：TypeScript 插件契约、`HOST_API_LEVEL` 与 `PluginActionBus`。
- `packages/ui`：共享 React 组件与 Tailwind v4 主题令牌。
- `plugins/todo`：内置待办插件（含饮食与餐照子模块 `src/meals`）。

## 打包与发布

```sh
npm run dist:win   # 检查、测试、构建并生成 NSIS、blockmap、latest.yml 和 SHA-256 文件
npm run dist:zip   # 构建免安装压缩包
```

发布构建通过 `tools/provision-google.mjs` 从 `TOOLBOX_INSTALLED_CLIENT_FILE` 或 `%LOCALAPPDATA%\ToolboxNext-Dev\GoogleDrive\windows-oauth.dpapi` 注入 OAuth 客户端（项目 `toolbox-reader-517412`），禁止提交凭据。

[专注与数字健康](docs/focus.md) 包括首次启用、隐私、跨端回执和 Dot 复盘命令。

更新源为 `haaharden/toolbox-desktop` 的 GitHub Release（标签 `desktop-vX.Y.Z`，附安装包及 `latest.yml`）。
