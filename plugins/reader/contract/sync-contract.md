# 阅读书库 v1

WebDAV 在用户所选集合下创建 `ToolboxReader-v1/`。Google Drive 使用同一个 Cloud 项目和同一账号的 appDataFolder，所有文件名以 `ToolboxReader-v1-` 开头。提供方只持有本书库的数据。未知版本保留。用户选择并确认连接后才开始上传本地书目。

* `b-<sha256>` 为不可变正文。EPUB、TXT 保存输入文件原始字节。网页保存 UTF-8 JSON，含版本、来源最终 URL 和安全内容块（含嵌入的 PNG/JPEG/WebP/GIF），书与图片一起校验。书目 ID 是内容的 SHA-256 小写十六进制。
* `r-<sha256>` 为不可变书架记录，名称校验 UTF-8 JSON 字节。先上传完整正文，确认成功后才发布对应记录。接收方按需下载书，校验哈希再进入本地缓存。相同内容可以安全重试。并发写入采用不同记录，无共享索引覆盖。
* 记录包含 v、id、kind（epub/txt/article）、title、source、stamp、device、position。stamp 是动作发生时的毫秒时间，且至少比此设备已观察到的同书 stamp 大一。相同书取 (stamp, device, recordHash) 按数值、ASCII、ASCII 最大者。导入已有书和单纯打开不会产生新进度。实际翻页/滚动和目录跳转才会更新，允许向前或向后移动。
* position 可空，包含 spine（原书路径）、anchor（基于原始文档的 EPUB CFI 或稳定段落名）、paragraph（全书零基块序号）、offset（段内 UTF-16 字符偏移）。恢复先找精确锚点，再按原书章节和序号夹取。字号、行宽、阅读控件和最后打开的书保存在设备。
* 首次连接从远端拉取元数据后合并。只发布本地未确认的记录并将确认与远端绑定；切换提供方不删除或就地改写远端内容。已有的只在远端的书可在原来源下载。
