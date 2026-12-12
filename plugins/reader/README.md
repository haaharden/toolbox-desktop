# 阅读插件

阅读数据保存在插件自己的沙箱。EPUB 与 TXT 原文件、网页正文及正文图片按内容哈希保存。Windows 与 Android 共用解析器、阅读界面和同步实现。

## 书架与导入

点击书封或文章即可阅读，云端内容首次打开时下载。已下载的书从桌面和手机都可离线打开。搜索支持书名、作者、站点和本机文章摘要。更多菜单可改名、下载或从本机删除。确认删除会移除本机书目、进度、离线副本与封面索引，未上传的更改会丢失。原文件、其他设备、旧备份和远端文件保留。重新导入可恢复单本，或在「书架同步」里找回当前云端书库的全部书目。旧归档可移回书架。标题修正会同步。

用「添加」选择 EPUB 或 TXT，或粘贴链接后确认文章。文件导入后即可阅读，同一文件重复导入会沿用原来的标题和位置。网页以最终来源地址检查重复，在确认前可重试配图或修正标题。Windows 支持拖放、Ctrl+O 选文件、Ctrl+L 打开导入、Ctrl+V 粘贴网址和 Ctrl+F 搜索。

书籍预览优先显示有正文的章节标题，也会选用正文片段。找不到合适文字时只显示书名、作者或格式。原书的版权页、目录和阅读位置都会保留。

如果 Windows 提示网站指向非公网地址，请先核对链接。部分代理会让公开网站也返回保留地址。可检查代理设置，或换到能正常访问该网站的网络后点「重试」，无需重新粘贴链接。每次跳转和下载配图都会重新检查地址。

轻点正文或使用底部菜单打开目录、进度和排版。桌面按 M 切换工具，左右方向键切章，Page Up 和 Page Down 翻页，Esc 返回。滚动或跳转才会保存位置。字号、字体、行距、边距、主题和上次打开的书跟随设备。

## 同步与存储

从书架同步页前往全局云同步，或在全局设置里连接 Google Drive 并勾选「阅读」。在两端使用同一 Google 账号。原有阅读授权仅延续阅读，其他数据需另行确认。切换到 Drive 时会只读核对 WebDAV 的书目和缺失正文，随后暂停旧来源写入。Windows 使用系统浏览器、PKCE S256 和随机端口回环回调，refresh token 由系统凭据存储保护。Android 通过 Google Play services AuthorizationClient 按 `com.self.zai` 和安装 APK 的签名识别客户端。两端只请求 `drive.appdata`，书库保存在同一项目的 appDataFolder。WebDAV 用户可填写 HTTPS 集合地址和应用密码，本机测试也支持 HTTP 回环地址。

本机 `m-<sha256>` 保存可重新提取的缩略图、作者、目录、书籍预览和文章摘录，与 `shelf` 的本机偏好一起留在设备上。远端仍使用 `contract/sync-contract.md` 中的 v1 记录与不可变原文件。旧库只为已下载书籍补齐索引，不会自动下载其他书籍。

## 构建与验收

`npm run dist:win` 从发布机的 DPAPI 配置或发布流水线提供的 `TOOLBOX_READER_INSTALLED_CLIENT_FILE` 读取注册项目 `toolbox-reader-517412` 的 installed 配置，包中只写入桌面客户端 ID 和兑换参数。Google 的桌面指南将 `client_secret` 列为可选。本项目使用无效授权码的无参数探针收到 `client_secret is missing`。随安装包提供的静态应用参数可被提取。

桌面执行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build` 和 `npm run test:electron`。重新生成 Android 离线资源时，在桌面仓根目录运行以下命令，并将结果与对应的 mobile 变更一起提交。

~~~sh
node plugins/reader/tools/bundle-android.mjs ../mobile/plugins/reader/src/main/assets/reader
~~~

专用双端验收使用独立目录 `READER_EVIDENCE` 和本机 18762 端口的测试 WebDAV。构建后运行 `node plugins/reader/tools/test-electron.mjs --import-books` 可从插件管理导入样书并验证离线提取样例。手机同步和翻页后运行 `--resume`。手机保存 Vue 生命周期文章后运行 `--cache-article`，停止测试服务并用 `--offline-article` 检查重新启动后离线配图。

第三方许可随安装包保存在 reader-licenses.txt 和 Android 阅读资源目录的 LICENSES.txt。
