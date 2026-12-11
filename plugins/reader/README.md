# 阅读插件

阅读数据保存在插件自己的沙箱。EPUB 与 TXT 原文件、网页正文及正文图片按内容哈希保存。Windows 与 Android 共用解析器、阅读界面和同步实现。

在「阅读 → 同步设置」选择 Google Drive，点击「授权并连接」，在两端使用同一 Google 账号。Windows 使用系统浏览器、PKCE S256 和随机端口回环回调，refresh token 由系统凭据存储保护。Android 通过 Google Play services AuthorizationClient 按 `com.self.zai` 和安装 APK 的签名识别客户端。两端只请求 `drive.appdata`，书库保存在同一项目的 appDataFolder。WebDAV 用户可填写 HTTPS 集合地址和应用密码，本机测试也支持 HTTP 回环地址。

`npm run dist:win` 从发布机的 DPAPI 配置或发布流水线提供的 `TOOLBOX_READER_INSTALLED_CLIENT_FILE` 读取注册项目 `toolbox-reader-517412` 的 installed 配置，包中只写入桌面客户端 ID 和兑换参数。Google 的桌面指南将 `client_secret` 列为可选。本项目使用无效授权码的无参数探针收到 `client_secret is missing`。随安装包提供的静态应用参数可被提取。

桌面执行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build` 和 `npm run test:electron`。重新生成 Android 离线资源时，在桌面仓根目录运行以下命令，并将结果与对应的 mobile 变更一起提交。

~~~sh
node plugins/reader/tools/bundle-android.mjs ../mobile/plugins/reader/src/main/assets/reader
~~~

专用双端验收使用独立目录 `READER_EVIDENCE` 和本机 18762 端口的测试 WebDAV。构建后运行 `node plugins/reader/tools/test-electron.mjs --import-books` 可从插件管理导入样书并验证离线提取样例。手机同步和翻页后运行 `--resume`。手机保存 Vue 生命周期文章后运行 `--cache-article`，停止测试服务并用 `--offline-article` 检查重新启动后离线配图。

第三方许可随安装包保存在 reader-licenses.txt 和 Android 阅读资源目录的 LICENSES.txt。
