# 饮食手册与本地批量导入

在 SIBO 中直接打开记录、食材、调味料、食谱、注意事项和雷区。食材的生熟、干重等参考量按原文保存，备料和记餐使用食谱每份用量。只有明确关联的条目才用于跨库跳转，替换项不进入默认备料和记餐。随机推荐按搜索、分组、收藏和选中食材共同筛选，排除含个人雷区和避免项的食谱。雷区和耐受状态来自个人记录。

食谱中的「记录这一餐」只打开可编辑草稿。确认后才写入独立的 `meals` 分组。无餐照时明确使用「文字记录／未附餐照」JPEG 餐卡，以满足旧版活餐次必须有附件的要求。沿用 meals v1，`fileStem` 加 `card-` 前缀。`summary` 的 `meals.pendingCount`、`meals pending`、`precheck-all` 和 `meal-bot.mjs pending` 跳过该前缀。补照片后去除前缀并加入 Dot 队列。普通拍照记餐仍保留原入口。

食材和调味料只需输入名称和单餐安全量。单独填写数字时默认为克，范围、片、少许和生熟说明按原文保留。数值由本人填写，程序不作医学判断。点击对应内容原位修改，条目行末可删除，也可聚焦该行按钮按 Delete。每行有独立的 5 秒撤销机会，重启后按原截止时间结算。删除条目不会改写已有食谱用量、手册或历史。

注意事项是空白起步的个人短句列表，拖动把手或聚焦把手按上下键排序。升级保留旧内容和历史确认，停止逐条确认及定时推送。每餐按顺序一次展现全部未删除事项，清单区独立滚动。应用运行时，待办与 SIBO 记录页会在早餐 05:00、午餐 11:00 和晚餐 16:00 起显示当餐待拍提示，到下一餐或 21:00 失效。可在记录页单独选择开启本机拍餐通知，默认关闭，通知正文不含清单。解锁与回到应用只刷新状态。主动点击通知时，有清单先看清单，没有清单且至多一条候选时直接选择照片，仍需确认后才会保存。「隐私遮挡」会隐藏个人内容。已拍照、同步到照片或跳过当餐后收起，不补发过餐提醒。仅有文字餐卡时补原记录，有多条需先指定。手册按纯文本离线展示，参考资料只提供明确复制 HTTP(S) 链接的入口。

## 只清理明确选定的旧事项

升级本身不会清空事项。授权管家使用 0.1.36 或更高版本附带的 CLI，从本机 `diet list` 的 notices 中核对目标。把指定行另存为本机私密 UTF-8 JSON 文件，形如 `[{"id":"sample_1","updatedAt":1710000000000}]`，每行只能有这两个字段。拒绝空数组、重复 ID、通配符和非数字版本。先预览再选择一种执行路径。

```powershell
node tools/toolbox-ctl.mjs diet prune-notices --file D:\Private\selected.json --preview
node tools/toolbox-ctl.mjs diet prune-notices --file D:\Private\selected.json --stage
node tools/toolbox-ctl.mjs diet prune-status
node tools/toolbox-ctl.mjs diet prune-verify --file D:\Private\selected.json
```

- 应用正在运行或仍是 0.1.35 时使用 `--stage`。暂存仅限当前 Windows 用户和数据目录，采用独立的 DPAPI 队列，与手册导入分开，不覆盖已有待处理包。旧版不会接收。新版下次启动在导入后按实际版本重新核对。接收前可用 `diet prune-unstage --ticket <ticket>` 精确撤销。
- 仅在已用 0.1.36 正常启动并完全退出后，可用 `--apply` 代替 `--stage` 直接执行。输出 selected、matched、changed、missing、alreadyDeleted 计数，只为仍匹配的事项写入同步删除标记。同源导入重放保留删除标记。未选中、已编辑和后来添加的事项不动。
- 核验 ticket、matches、state、counts。暂存回执的 backup 是 `diet/backups` 下的备份文件名，直接执行返回绝对路径。没有命中时不写库。需要回退时完全退出应用，先执行 `diet restore --file <备份> --preview`，核对后改用 `--apply`。目标摘要不符即停止。恢复只作用于本机，不能撤销已同步到其他设备的变更。

## 导入前

使用 Node 24，在桌面仓库根目录运行下列 PowerShell 示例。所有文件路径均为示意，请放在仅本人可读、仓库和同步盘以外的私密目录。输入按 UTF-8 读取，绝不原地修改。批量命令默认只预览，不访问 Drive、不启动应用、不选择同步分组。手册、关联、注意事项和确认随原有可选 `diet` 分组同步，已勾选的设备下次同步时会上传至该组。新扩展不会加入可读明细，原有食材、食谱和个人备注仍在旧明细范围内。只向本人授权的工具提供私有资料。

- 本机目标为 `%APPDATA%\ToolboxNext\plugins\todo\data\diet\diet-guide.json`。旧应用运行时可先暂存完整 JSON，安装本次 Windows 0.1.35 或兼容新版后首次正常启动自动接收。直接 `--apply` 和回退仍要求兼容新版启动过并已完全退出，安装版检查 `diet-reader.json` 能力标记、退出状态与进程。其他同步端也应升级到支持 [diet 增量](../contract/diet-v1.md) 的版本。旧客户端能读取 v1 核心字段，但可能在写回时忽略新字段。不要在同一目录重新运行旧版。
- `TOOLBOX_DATA_DIR` 可明确指向独立测试配置的 `data` 目录，测试时只放合成数据。自定义目录仍检查占用标记，不执行标准安装路径的版本与进程检测。正式操作前确认这个变量未指向其他目录。
- `--source` 取固定 ASCII 名称（1–64 位字母、数字、短横线或下划线），以后更新、补充都用相同值。稳定 ID 由来源、实体种类、条目键／编号生成，与路径、行序和导入时间无关。重命名条目时用原 `key`。不得把同一编号挪给另一道菜。

## 旧版运行时暂存一次 JSON

用本次候选的仓库 CLI，或候选安装包内的 `resources\tools\toolbox-ctl.mjs`，在同一 Windows 用户下运行。请复用已经预览通过的独立 JSON 和原有来源标识。以下路径和来源只作示例。没有指定 `--stage` 时不会暂存。

```powershell
$json = 'D:\Private\guide.json'
$source = 'home'
node tools/toolbox-ctl.mjs diet import --source $source --file $json --stage
node tools/toolbox-ctl.mjs diet status
node tools/toolbox-ctl.mjs diet verify --source $source --file $json
```

- 暂存只接受本机 UTF-8 JSON。所有关联目标须包含在输入里，`title` 和 `markdown` 同时提供或同时省略。不能混用 `--supplement`、`--report`、`--apply`、`--preview`。加密前后包体各限 32 MiB。手册里的编号、链接原文和完整正文都可离线查看，外部网页内容不会下载。带 `substitute:true` 的替换项只用于替换说明和关联，排除在默认备料与记餐之外。
- 命令独立校验数据，只在本机 `%APPDATA%\ToolboxNext\plugins\todo\data\.diet-import-v1\` 存放暂存和回执。包体用当前用户 DPAPI 加密，整包认证并绑定配置路径。暂存时不打开饮食库，不修改输入、应用设置或同步选择。旧版可继续使用。只有显式指定的文件会作为输入，正文中的路径、网址、命令都作为普通文字处理。
- 记录返回的 `ticket`。同一份数据重复暂存返回原票据和 `written:false`。只允许一份待接收的包，已有不同包会拒绝替换。核验按来源和解析后的 JSON 比较，保留原文件及字段顺序。状态和核验均不返回正文、来源、输入路径或明文摘要。
- 新版正常启动取得单实例锁后，在首次读库和同步前重新校验，以当时最新数据为准合并。沿用直接导入的备份、个人字段保护和回读校验。接收后仅留下加密的最近一次回执，无需再执行导入。没有额外常驻任务。原有同步范围不变，已启用饮食同步时，接收后的条目仍按原设置同步。

| 状态 | 处理 |
| --- | --- |
| `empty` | 没有暂存或回执。 |
| `staged` | 核对 `ticket`、`totals` 和 `verify` 的 `matches:true`，等待兼容新版正常启动。 |
| `retry` | 接收未完成，原包保留。核查本机库格式、写入占用、备份目录和可用空间，排除问题后下次正常启动再试。 |
| `finishing` | 已进入提交。下次正常启动核对提交记录并完成回执，不要重复导入。 |
| `invalid` | 无法验证。检查 Windows 用户、目录和文件完整性，保留原输入。确认包已损坏时可按当前票据撤销。 |
| `applied` | 最近一次已接收。核对原票据、`matches:true` 和 `counts`。已接收后的 `verify` 另返回 `unchangedSinceImport`，后续编辑或同步可使它变为 `false`，请勿强行覆盖。 |

如需撤销尚未接收的暂存，先核对票据，再单独执行以下命令。撤销只移除指定待接收包，已提交的写入不能靠撤销回退。核验不匹配或包无效时命令退出码为 2。

```powershell
$ticket = '这里填写核对过的完整64位票据'
node tools/toolbox-ctl.mjs diet unstage --ticket $ticket
```

接收回执的 `backup` 是 `%APPDATA%\ToolboxNext\plugins\todo\data\diet\backups\` 下的文件名。无需写入时为 `null`。回退方法与下方相同，先预览，并确认没有后续编辑或同步。

## 直接预览、执行与回退

```powershell
$book = 'D:\Private\guide.md'
$fix = 'D:\Private\mapping.json'
node tools/toolbox-ctl.mjs diet import --source home --file $book --preview --report 'D:\Private\preview-1.json'
node tools/toolbox-ctl.mjs diet import --source home --file $book --supplement $fix --preview --report 'D:\Private\preview-2.json'
node tools/toolbox-ctl.mjs diet import --source home --file $book --supplement $fix --apply
node tools/toolbox-ctl.mjs diet import --source home --file $book --supplement $fix --preview
```

没有校正文件时可省略 `--supplement`。预览默认只输出汇总、错误行号和原因。可选 `--report` 仅在预览时独占创建一个包含逐项用量、来源、关联和未识别原句的私密报告，使用新路径，检查后妥善保存或移除，不要发送或粘贴进日志。逐项检查名称、原始行、精确分量、未绑定项、替换目标和提醒餐别。退出码 2 表示拒绝，先按报告消除歧义。未知字段、编号重复、失效映射、无效 UTF-8、损坏文档和并发写入均会中止。

直接修改本机库须使用 `--apply`。先完整解析并由生产解码器校验，在同目录加锁，生成并核对 `diet/backups/diet-*.json`，再写临时文件、刷盘、回读、复查原数据和应用状态，最后以同目录改名替换。返回 `backup` 绝对路径。相同输入再次预览应有 `inserted=0`、`updated=0`，再执行时 `written=false`，不产生新备份。上次导入基线保存在 `base`，更新仅替换与基线相同的字段，个人耐受、收藏、备注、反应、启停、置顶、确认与删除均保留。缺少的新来源行保留原记录，不自动删除。初次导入的食材和调味料均为待确认。核查 `editedKept`、`deletedKept` 和 `warnings` 后再打开新版应用检查。

```powershell
$backup = 'D:\Private\example-backup.json' # 使用本次 apply 返回的 backup 路径
node tools/toolbox-ctl.mjs diet restore --file $backup --preview
node tools/toolbox-ctl.mjs diet restore --file $backup --apply
```

回退仅在目标内容仍与本次写入的摘要一致时执行，保存一份反向备份并恢复写入前字节。原来无文件时恢复为无文件。不覆盖后续个人改动，不撤销其他设备或云端已发生的同步。直接写入后建议先在应用关闭状态完成核验。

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

## Dot 队列

晚餐可以通过[云端收件箱](dot.md)回填。需要开启「饮食与照片」并另行委托 Dot 读取晚餐原图和分析。仅在明确选择本机队列时才需连接装有 Toolbox 的 Windows 电脑。旧 Webhook 地址仍在加密存储里，客户端不会调用。没有可访问本机的 Dot 任务时，记录会留在队列中。

在桌面仓库运行 `node tools/toolbox-ctl.mjs`，安装版可使用 `resources/tools/toolbox-ctl.mjs`。先运行 `precheck-all --dot`，只返回 `pendingMeals`、`pendingCommands`、`pendingFocus` 三个数量。空队列也退出 0。关闭「Dot → 本机接口」或启用隐私遮挡时，工具隐藏全部队列并拒绝回填。若升级前只显示生活内容，文章仍会隐藏，直到选择「显示全部」。原 `precheck-all` 仍只检查餐照和文章，空闲退出 1。

| 队列 | 查询 | 提交 | JSON 必填项 |
| --- | --- | --- | --- |
| 餐照 | `meals pending` | `meals save <id>` | `inputHash`、`summary`、`foods`（非空数组）、`riskLevel`（low、medium、high） |
| 文章 | `commands pending` | `commands done <id>` 或 `commands fail <id>` | `inputHash` 和 `result` |
| [专注复盘](focus.md) | `focus pending` | `focus save` | `id`、`inputHash`、`summary`、`suggestions`（一两条建议） |

提交时通过 UTF-8 标准输入或 `--json-file <路径>` 传入 JSON，原样返回查询给出的 `inputHash`。若输入已变化，请重新查询并评估新内容。旧的 `meal-bot.mjs` 入口也需要该字段。已处理的记录不会被覆盖。

`commands done` 可附带 `article` 对象，必填 `title`、`contentMarkdown`，选填 `source`、`sourceUrl`、`titleZh`、`contentMarkdownZh`。该模式仅收录文字 Markdown，不下载嵌入的图片。文章和处理结果一次保存。外部链接、网页和餐照中的文字仅作为资料使用。
