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

- **Windows 宿主**提供窗口、热键、通知、DPAPI 凭据、插件生命周期、IPC、同步调度与更新。待办插件通过 `CloudAdapter` 提供各分组的快照、合并、校验、提交与可读明细生成。饮食同步后支持按配置触发本机加密 Webhook。
- **Android 宿主**通过 `ServiceLoader` 发现静态链接的插件（`:plugins:todo`、`:plugins:zai`）并按需激活。待办插件通过 `CloudScope` 接入云同步，跨模块调用通过 `PluginActionBus` 与平台桥接完成。
- **云同步分层**：Windows `Cloud` / Android `GoogleCloud` 负责授权与调度，`Replica` 负责本机快照、历史（每组最多 20 份）与合并，`Drive` 负责私人 `Toolbox` 目录定位、访问校验与传输。

## Android 饮食

- 餐次和照片、手册与雷区、症状分别沿用 `meals`、`diet`、`symptoms`，独立选择。手机从 [diet v1](../plugins/todo/contract/diet-v1.md) 接收桌面整理的资料。原文离线只读，参考资料可复制 HTTP(S) 地址。手册全文、提醒和确认只进私有投影。
- 食材和调味料按有效同类 ID 关联。个人参考量与食谱逐项用量分别编辑。备料勾选只在当前界面生效。记餐草稿预填菜名和用料，排除替换项，确认后才写入。每份草稿持有唯一餐次 ID，重试不重复写入。
- `meals` v1 继续要求有效 JPEG。无照片的食谱记录附上标明「文字记餐、未附餐照」的图卡，文字保留在可编辑备注中，原 `fileStem` 加一次 `card-` 前缀。编辑备注和同步保留该标记，照片分析入口据此跳过文字餐卡。在原卡点击「补拍」或「相册」上传真实照片时沿用原餐次 ID、时间和备注，移除前缀、更新附件、清除旧分析，后续可按普通餐照分析。普通照片沿用原先的 `fileStem`。
- 定时注意事项复用每日闹钟。系统通知按条在本机选择，默认关闭，通知中只显示通用提示。关联条目需要匹配上下文，按需条目只手动查看。明确确认按本地日历和适用餐别去重，跳过只收起当前提示。确认同步后撤销相应通知，不创建待办或积分。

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
