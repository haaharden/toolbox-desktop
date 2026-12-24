# Zai 助手 · 离线源码存档

以 Android 仓库 `58c824a`（`mobile-v0.2.28`）为基线，保留原相对路径。没有启用 Gradle 工程、运行时开关或自动更新任务。这里是代码，不是手机聊天记录、账号或密钥的备份。去掉插件不会主动删除应用私有文件；不要为恢复而卸载、清空数据或降级安装。

- **完整移入**：`plugins/zai/`（含测试、服务声明、Pi 源码与打包资源），`.github/workflows/update-pi-host.yml`，`platform/shell-components/src/main/` 下的 `kotlin/com/self/zai/{assistant,phone,service}/`、`res/xml/zai_*.xml` 与 `res/values-v31/themes.xml`。
- **仅作对照的原始文件**：`settings.gradle.kts`、两份 Manifest、宿主的 `ToolboxSettings.kt` 和 `ToolboxUnitTests.kt`、平台的 `HostComponentContracts.kt`、`ToolboxShellComponents.kt`、`res/values/{strings,themes}.xml` 与 `res/values-night/themes.xml`。线上对应文件仍在演进，**不能整目录覆盖**。
- **仍在主工程**：宿主更新依赖的 Shizuku 桥与 AIDL（历史包名 `com.self.zai.shell`）、启动主题和图标。待办的专注无障碍、提醒、桌面小组件均独立，不是助手服务。

## 若以后恢复

1. 在单独分支中以当前主工程为准。用 `rg --no-ignore` 显式查阅存档。先还原插件目录和助手专属组件，逐项对比上面的共用文件，合并所需 SDK 接口、资源、系统声明与注册代码。保留现有宿主、更新和用户启动设置。
2. 审核依赖版本、权限和系统入口（分享、语音、通知监听、无障碍、磁贴、开机服务），不要默认恢复全部权限或自动更新工作流。在根设置中重新包含 `:plugins:zai` 后，宿主会依赖所有已注册的插件工程；核对 ServiceLoader 与 R8。
3. 调整宿主的单插件断言并补测旧设置、禁用插件、助手调用和权限拒绝。运行仓库 README 的单测及 Debug/Release 构建，在隔离环境验证升级。新版本号须高于当前安装版；存档不是可直接安装的旧包。
