# Toolbox Next · Android 项目约定

- `:app` 生成唯一 APK。`:plugins:todo` 和 `:plugins:zai` 是同仓库 Android library，Debug 和 Release 均静态链接，通过 `ToolboxPlugin` 与 `ServiceLoader` 注册，按需激活；跨模块调用走 `PluginActionBus` 和平台桥接层。
- `applicationId=com.self.toolbox`。Google Cloud 项目为两端共用的 `toolbox-reader-517412`，需为包名和实际签名证书 SHA-1 注册 Android OAuth 客户端。
- 云同步由待办插件通过 `CloudScope` 提供 `todo`、`habits`、`meals` 三组，仅传输已选分组，先提交业务数据再导出可读明细，失败明细单独重试。详见 [docs/architecture.md](docs/architecture.md)。
- 跨端同步契约和样本位于 `plugins/todo/contract/sync-contract.md`、`plugins/todo/contract/golden/` 和 `plugins/todo/contract/drive/`，须与 `../desktop/contract/` 保持逐字节一致。
- 发布时统一升级根 `build.gradle.kts` 的 `toolboxVersionCode` 和 `toolboxVersionName`（SemVer），发布单个签名 APK 到 `haaharden/toolbox-mobile` 的 `mobile-vX.Y.Z` GitHub Release。
- 验证执行 `./gradlew testDebugUnitTest :app:assembleDebug :app:assembleRelease`。签名仅在本机使用 `keystore/keystore.properties`，禁止提交 `local.properties` 或 `keystore/` 下的任何文件。
