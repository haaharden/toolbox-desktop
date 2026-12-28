# Toolbox · Windows

从左上角的 **Toolbox** 菜单切换待办和笔记。也可用 `Alt+1` 和 `Alt+2`。待办只显示清单。笔记可创建嵌套文件夹，搜索、编辑、查看历史、恢复删除的文档，导入或导出 Markdown 和 HTML。规划、回顾、文章和饮食记录在迁移后都能按普通笔记管理。

## 升级与备份

- 升级前先在旧版分别核对各设备上的改动。导入器读取本机已有的旧版文件和配图。需要补齐云端内容时，可主动选择旧版 Drive 分组。预览仅读取所选分组的最新恢复代及其并行版本，保留引用的配图。导入预览会记录缺失或损坏的来源。其他设备仍未同步的编辑需在原设备上单独核对。
- Windows 继续使用 `%APPDATA%\ToolboxNext`。原来位于 `plugins\todo\data` 的资料保持原样。新版存于 `workspace-v2\library.json`。原始文档和已导入附件留在 `workspace-v2\originals`。
- 保存时原子替换文件，上一份完整资料保留在 `previous.json`。从设置导出 JSON 备份可带走完整笔记、历史、附件和迁移清单。恢复及安装更新前另存本机恢复点。恢复后重新核对同步选项。
- 已取消遮挡、专注、加分、拍照、后台提醒和应用内 Dot 指令服务。原来遮挡的文字导入后会显示在列表和搜索中。应用外部已经设置的自动化需单独管理。

## Google Drive

沿用已有 Google 登录，待办和笔记分别授权。新同步目录为 `Toolbox/_系统/v2`，以 `Toolbox-v2-todos-` 和 `Toolbox-v2-notes-` 区分数据。旧版远端目录不会被覆盖。旧记录迁移后默认只留在本机。

同步先核对账号和本机授权，再读取各分支。相同图片按摘要复用。每次发布只引用最近读过的版本。其他设备在此期间写入的分支会保留到下次合并。需要发布方配置的正式构建才能完成 Google 登录。开发模式和离屏测试可离线运行。

## 开发与验证

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:electron
npm start
```

- `workspace-v2/` 包含双端共用的本地界面、文档规则、编辑器和迁移逻辑。Windows 构建将运行资源复制到 `apps/host/dist/renderer/`。
- `apps/host/src/main/index.ts` 启动 `workspaceHost.ts`。文件读写和恢复由 `workspaceStore.ts` 负责，账号和不可变快照由 `workspaceCloud.ts` 负责。沙箱中的页面通过 `workspacePreload.ts` 访问受限接口。
- `npm run test:electron` 使用独立临时配置，禁止外部联网。它离屏验证两栏切换、保存及关窗。只有显式运行 `npm run test:electron:native` 才会显示并聚焦测试窗口。
- 旧版插件和工具源码保留给迁移核对与回归测试，生产入口不会启动它们。旧版 CLI、Dot 技能和悬浮窗预加载脚本不随新安装包分发。

## 打包与发布

```sh
npm run dist:win
npm run dist:zip
```

构建通过 `tools/provision-google.mjs` 从 `TOOLBOX_INSTALLED_CLIENT_FILE` 或 `%LOCALAPPDATA%\ToolboxNext-Dev\GoogleDrive\windows-oauth.dpapi` 注入 OAuth 客户端。禁止提交凭据。

更新源为 `haaharden/toolbox-desktop` 的 GitHub Release，使用标签 `desktop-vX.Y.Z`、安装包和 `latest.yml`。
