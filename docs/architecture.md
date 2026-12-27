# Toolbox Next 架构与同步

## 应用身份

| 项目 | Windows | Android |
| --- | --- | --- |
| 应用标识 | `appId=com.self.toolbox.next` / `ToolboxNext` | `applicationId=com.self.toolbox` |
| 宿主 | Electron 工作区 `@toolbox/next` | Gradle 模块 `:app` |
| 数据位置 | `%APPDATA%\ToolboxNext` | 应用私有目录，同步状态在 `noBackupFilesDir/drive` |
| 发布标签 | `desktop-vX.Y.Z`（`haaharden/toolbox-desktop`） | `mobile-vX.Y.Z`（`haaharden/toolbox-mobile`） |

版本号以各仓库构建配置（`package.json` / `build.gradle.kts`）为准。

## 模块边界

- **Windows 宿主**：窗口、热键、通知、DPAPI 凭据、插件生命周期、IPC、同步调度与更新。待办插件通过 `CloudAdapter` 提供 `todo`、`habits`、`meals`、`diet`、`articles`、`symptoms`、`focus` 的快照、合并、校验和提交，各分组按需提供可读明细。餐照和文章在本机等待 Dot 读取，旧 Webhook 地址保留在加密存储中，客户端已停止读取和调用。独立可选的 [专注与数字健康](focus.md) 按绝对时间结算，使用独立的增量拉取周期，不导出可读明细。
- **Android 宿主**通过 `ServiceLoader` 发现静态链接的 `:plugins:todo` 并按需激活。待办插件通过 `CloudScope` 接入相同的七个可选分组，跨模块调用通过 `PluginActionBus` 与平台桥接完成。
- **云同步分层**：Windows `Cloud` / Android `GoogleCloud` 负责授权与调度，`Replica` 负责本机快照、历史（每组最多 20 份）与合并，`Drive` 负责私人 `Toolbox` 目录定位、访问校验与传输。

## Dot 与整理历史

[云端收件箱](dot.md)与 Windows 本机接口分别开启。云端请求在对应分组同步时处理。`todo`（待办与规划）包含待办、规划、思考与旧积分流水，`habits`（习惯与回顾）包含习惯和日记。选择分组不会自动启用 Dot。

规划和思考把整理稿作为 `readings` 保存在原条目内。修改或恢复前核对明细中的 `readingVersion`。恢复历史稿或切回原文会追加一条记录，不重写原文，不删除其他版本，也不修改已关联的待办。

## 同步流程

1. 本机编辑先落盘；调度器仅同步已启用插件中用户选中的分组，会话开始前先通过 `about.get` 核对账号身份。
2. 首次合并或历史恢复时先保存本机备份；合并记录后按内容摘要先上传缺失附件，再发布不可变记录。
3. 提交本机前复核快照避免覆盖并发编辑；回读校验后原子更新检查点并记录待导出的可读明细。
4. 可读明细供查看统计：新增文件用 Drive v3，更新已有文本用 Drive v2 强 ETag + `If-Match` 条件 `PUT`。单条明细冲突或失败不撤销已提交的业务数据，稍后单独重试。

## Google Cloud 配置

两端共用 Google Cloud 项目 `toolbox-reader-517412` 与 `drive.file` 权限（无需额外 API）：
- Windows：桌面应用 OAuth 客户端，公开项目标识在 `apps/host/src/main/google-project.json`，构建时由 `tools/provision-google.mjs` 注入本机凭据。
- Android：包名 `com.self.toolbox` 对应正式/调试签名证书 SHA-1 的 Android OAuth 客户端。

详细协议与合并规则见 `contract/sync-contract.md` 与 `contract/drive/sync-contract.md`（Android 位于 `plugins/todo/contract/`）。
