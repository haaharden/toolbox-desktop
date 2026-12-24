# Toolbox Next · Android

单 APK 的 Android 效率工具箱，内置 Zai 助手与待办（含规划、习惯、反思、思考、积分与饮食餐照），支持 Google Drive 跨端同步。

[专注与数字健康](docs/focus.md) · [架构与同步](docs/architecture.md) · [数据合并契约](plugins/todo/contract/sync-contract.md) · [Drive 协议](plugins/todo/contract/drive/sync-contract.md)

## 仓库结构

- `app/`：宿主导航、全局设置、Google Drive 同步调度与 APK 更新中心。
- `platform/sdk/`：`ToolboxPlugin`、服务注册表、`PluginActionBus` 与 `CloudScope`。
- `platform/ui/`：共享 Compose 组件与主题。
- `platform/shell-components/`：Android 系统组件、无障碍与 Shizuku 桥接。
- `plugins/{todo,zai}/`：静态链接的内置插件模块（Zai 的 `assets/pi/host.js` 随 APK 打包）。
- `build-logic/`：共用 Gradle 构建约定插件。

## 构建与验证

```bash
./gradlew testDebugUnitTest
./gradlew :app:assembleDebug
./gradlew :app:assembleRelease
```

Release 启用 R8 与资源压缩，使用本地忽略的 `keystore/keystore.properties` 签名（禁止提交 `local.properties` 和 `keystore/`）。

## 无线安装与发布

- 本机无线安装：在 Windows 构建机双击 `tools/install-wireless.cmd`（校验 `build/` 下的 APK 与 `.sha256` 后通过 `adb` 安装；仅校验可执行 `powershell -NoProfile -File tools/install-wireless.ps1 -VerifyOnly`）。
- Google Cloud：在项目 `toolbox-reader-517412` 中维护 `com.self.toolbox` 与对应签名证书 SHA-1 的 Android OAuth 客户端。
- GitHub Release：发布至 `haaharden/toolbox-mobile`（标签 `mobile-vX.Y.Z`，附单个签名 APK）；应用内更新安装前校验包名、签名和版本号，支持 Shizuku 或系统安装器。
