# 文章收藏与关系边 · articles v1

独立可选私人 Drive v2 分组 `articles`，文档 `{version: 1, articles: [], commands: [], progresses: [], links: []}`。所有时间戳均为 JS 安全整数范围内的 Unix 毫秒，阅读进度为 `0..1` 有限小数（保留 4 位小数）。

## 离线配图标识

- Markdown 正文引用统一使用 `article-asset://<sha256>.<ext>`，文件名严格匹配 `^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif)$`（**不含** `a-` 前缀）。
- 桌面端受限协议 `toolbox://host/media/articles/<sha256>.<ext>` 与主/渲染进程统一复用该规则；附件最大 24 MB，云端键为 `b-<sha256>`。

## 合并与收敛

- `articles`、`commands`、`links` 按 `id` 归并，`progresses` 按 `articleId` 归并，均按主键 UTF-16 升序输出。
- 比较器之后两端必须追加 UTF-16 键序规范 JSON（`canonicalJson`）兜底，保证任意输入顺序下 `merge(A,B) == merge(B,A)`：
  - `articles`：`updatedAt`、`deletedAt != null`、`read`、`readProgress`、`createdAt`、`title`、`contentMarkdown`、`canonicalJson`。
  - `commands`：`updatedAt`、`deletedAt != null`、`status != "pending"`、`canonicalJson`。
  - `progresses`：`updatedAt`、`progress`、`anchor`、`canonicalJson`。
  - `links`：`updatedAt`、`deletedAt != null`、`canonicalJson`。
- 严格校验 `version === 1`（禁止引号数字）、安全整数时间戳及 `[0, 1]` 有限进度值；允许忽略未知扩展字段。
