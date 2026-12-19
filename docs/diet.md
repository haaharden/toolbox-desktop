# 饮食手册与本地批量导入

在 SIBO 中直接打开记录、食材、调味料、食谱、注意事项和雷区。食材的生熟、干重等参考量按原文保存，备料和记餐使用食谱每份用量。只有明确关联的条目才用于跨库跳转，替换项不进入默认备料和记餐。随机推荐按搜索、分组、收藏和选中食材共同筛选，排除含个人雷区和避免项的食谱。雷区和耐受状态来自个人记录。

食谱中的「记录这一餐」只打开可编辑草稿。确认后才写入独立的 `meals` 分组。无餐照时明确使用「文字记录／未附餐照」JPEG 餐卡，以满足旧版活餐次必须有附件的要求。沿用 meals v1，`fileStem` 加 `card-` 前缀。桌面自动 Webhook、`meals pending`、`precheck-all` 和 `meal-bot.mjs pending` 跳过该前缀。补照片后去除前缀并按原流程分析。普通拍照记餐仍保留原入口。

注意事项按条置顶、启停、选择场景、频率和触发方式。下一条或跳过不计完成。每日与按需按本地日期确认，每餐和指定餐别还区分餐别。只有在应用运行时才处理到时提醒。系统通知只对无关联的定时事项开放，每台设备单独开启，默认关闭。Windows 拒绝通知时仍能查看应用内卡片。关联项仅在命中有效上下文时自动展示。工作模式隐藏个人入口、弹窗和提醒。手册按纯文本离线展示，参考资料只提供明确复制 HTTP(S) 链接的入口。

## 导入前

使用 Node 24，在桌面仓库根目录运行下列 PowerShell 示例。所有文件路径均为示意，请放在仅本人可读、仓库和同步盘以外的私密目录。输入按 UTF-8 读取，绝不原地修改。批量命令默认只预览，不访问 Drive、不启动应用、不选择同步分组。手册、关联、注意事项和确认随原有可选 `diet` 分组同步，已勾选的设备下次同步时会上传至该组。新扩展不会加入可读明细，原有食材、食谱和个人备注仍在旧明细范围内。只有最终管家应当处理私有数据。

- 本机目标为 `%APPDATA%\ToolboxNext\plugins\todo\data\diet\diet-guide.json`。先更新到 Windows 0.1.35 或兼容新版，正常启动一次并从托盘退出。安装版写入检查 `diet-reader.json` 能力标记、退出状态与进程。其他同步端也应升级到支持 [diet 增量](../contract/diet-v1.md) 的版本。旧客户端能读取 v1 核心字段，但可能在写回时忽略新字段。不要在同一目录重新运行旧版。
- `TOOLBOX_DATA_DIR` 可明确指向独立测试配置的 `data` 目录，测试时只放合成数据。自定义目录仍检查占用标记，不执行标准安装路径的版本与进程检测。正式操作前确认这个变量未指向其他目录。
- `--source` 取固定 ASCII 名称（1–64 位字母、数字、短横线或下划线），以后更新、补充都用相同值。稳定 ID 由来源、实体种类、条目键／编号生成，与路径、行序和导入时间无关。重命名条目时用原 `key`。不得把同一编号挪给另一道菜。

## 预览、执行与回退

```powershell
$book = 'D:\Private\guide.md'
$fix = 'D:\Private\mapping.json'
node tools/toolbox-ctl.mjs diet import --source home --file $book --preview --report 'D:\Private\preview-1.json'
node tools/toolbox-ctl.mjs diet import --source home --file $book --supplement $fix --preview --report 'D:\Private\preview-2.json'
node tools/toolbox-ctl.mjs diet import --source home --file $book --supplement $fix --apply
node tools/toolbox-ctl.mjs diet import --source home --file $book --supplement $fix --preview
```

没有校正文件时可省略 `--supplement`。预览默认只输出汇总、错误行号和原因。可选 `--report` 仅在预览时独占创建一个包含逐项用量、来源、关联和未识别原句的私密报告，使用新路径，检查后妥善保存或移除，不要发送或粘贴进日志。逐项检查名称、原始行、精确分量、未绑定项、替换目标和提醒餐别。退出码 2 表示拒绝，先按报告消除歧义。未知字段、编号重复、失效映射、无效 UTF-8、损坏文档和并发写入均会中止。

仅 `--apply` 写入。先完整解析并由生产解码器校验，在同目录加锁，生成并核对 `diet/backups/diet-*.json`，再写临时文件、刷盘、回读、复查原数据和应用状态，最后以同目录改名替换。返回 `backup` 绝对路径。相同输入再次预览应有 `inserted=0`、`updated=0`，再执行时 `written=false`，不产生新备份。上次导入基线保存在 `base`，更新仅替换与基线相同的字段，个人耐受、收藏、备注、反应、启停、置顶、确认与删除均保留。缺少的新来源行保留原记录，不自动删除。初次导入的食材和调味料均为待确认。核查 `editedKept`、`deletedKept` 和 `warnings` 后再打开新版应用检查。

```powershell
$backup = 'D:\Private\example-backup.json' # 使用本次 apply 返回的 backup 路径
node tools/toolbox-ctl.mjs diet restore --file $backup --preview
node tools/toolbox-ctl.mjs diet restore --file $backup --apply
```

回退仅在目标内容仍与本次写入的摘要一致时执行，保存一份反向备份并恢复写入前字节。原来无文件时恢复为无文件。不覆盖后续个人改动，不撤销其他设备或云端已发生的同步。建议导入后先在应用关闭状态完成核验。

## Markdown 与补充数据

识别一个一级标题，二级章节为「食材清单」「调料与用量」「食材替换」「一人份食谱」「参考资料」。前两章按三级分类解析名称、用量、用法三列表格。顿号拆名，保留同行原文，识别共选、各、依次对应以及不同单位。食谱保留通用说明、三级分组、组说明、引用提示、四级标题中的两位编号与菜名、粗体食材和调味原句及有序步骤。明确的「各」可向前分配，另配、可省、原味及标点保留在原句。替换列表和段落按明确编号关联，含糊时要求校正。参考链接和全文保存在离线手册。以下示意全部为虚构数据。

```json
{
  "items": {
    "ingredient:星豆": { "amount": "生重 25 克", "key": "ingredient:星豆" }
  },
  "recipes": {
    "01": {
      "mealTags": ["lunch", "dinner"],
      "parts": [
        { "name": "豆", "kind": "ingredient", "itemKey": "ingredient:星豆", "amount": "8 克" },
        { "name": "星粉", "kind": "seasoning", "amount": "1 撮", "optional": true },
        { "name": "月豆", "kind": "ingredient", "amount": "8 克", "substitute": true }
      ]
    }
  },
  "rules": {
    "15": { "match": "可按情况调整。", "numbers": ["01"], "parts": [] }
  },
  "notices": [
    { "key": "prep", "text": "示例提示", "category": "备料", "important": true,
      "frequency": "selected", "mealTags": ["lunch", "dinner"], "triggers": ["recipe", "record"],
      "itemKeys": ["ingredient:星豆"], "recipeNumbers": ["01"] }
  ]
}
```

- 条目默认键为 `ingredient:原名` 或 `seasoning:原名`。重名时可在映射键前加 `行号:` 并为各行指定不同稳定 `key`。可校正 `name/category/amount/usage/pairing`。关联只接受唯一同类精确名称或显式 `itemKey`，明确不关联用 `bind:false`。
- `recipes.编号.parts` 提供整道菜的完整用料表，含替换项。按原文逐项填写 `amount`，无明确数量可用空串。数量独立于库中参考量。可校正 `mealTags/servings/intro/groupNote/tip/replacement`。
- `rules` 以报告中替换段落的起始行号为键，`match` 逐字匹配该段（含列表符，无上方粗体标题，换行用 LF）。`numbers` 指定编号，`parts` 是给这些菜追加的替换项，纯文字规则或已在食谱完整用料中列出时用空数组。
- 也可直接以 `.json` 作 `--file`，根对象可含 `title/markdown`、`items` 数组（kind、name、可选 key、category、amount、usage、pairing）、`recipes` 数组（number、name、steps、parts、可选 group 等）及上述 `notices` 数组。独立追加提醒可只提供 `{"notices":[...]}`，按同一来源的稳定条目键和食谱编号关联。频率可选 `meal/daily/selected/manual`，触发可选 `recipe/record/time`，定时填写 `time` 为本地 HH:mm。导入不会开启系统通知。
- 完整虚构 Markdown、歧义校正和回退示例见 [隔离用例](../tests/dietHandbook.test.ts)。
