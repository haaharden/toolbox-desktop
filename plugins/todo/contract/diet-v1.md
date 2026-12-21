# 饮食手册和注意事项 · diet v1 增量

沿用现有独立可选的 diet 同步分组、版本 1 和旧明细。不得把手册、提醒与确认添加到可读明细、其他组、外部通知正文或分析。全字段及字段顺序见 [虚构示例](drive/diet.json)。本地与云端共用此结构。顶层依次 version、recipes、items、notices、checks、manuals，缺少的数组按 []，新端写出五个数组。时间戳均为非负 Unix 毫秒整数（JS 安全整数），日期按本地日历。所有实体和引用 ID 均为 1–64 个 ASCII 字母数字、下划线或短横线。校验已知字段类型及枚举，拒绝损坏文档。

## 旧字段与扩展

- recipes 和 items 保持原字段与顺序，末尾新增可空对象 extra，缺省 null，新端显式写 null。原 kind 为 ingredient、seasoning、minefield，severity 为 high、medium、low。餐别 breakfast、lunch、dinner、snack。食谱 safety 仍 safe 或 caution。原 ingredients、seasonings 保留逐项文本或原句，steps 为含换行的字符串。safePortion 为个人份量，食材的 safeAmount 为完整参考量，均独立于食谱用量。
- 条目 extra 依次 pending（布尔）、pairing（原文同行搭配及条件）、usage（用法）、base。食材与调味料的 safety 沿用 safe 耐受、caution 谨慎、avoid 避免。仅 caution 且 pending=true 显示待确认。导入默认如此，手工明确选择后 pending=false。雷区始终 avoid。旧数据无 extra 时不改变旧状态。
- 食谱 extra 依次 number（保留前导零）、group、servings、intro（通用说明）、groupNote、tip、replacement（完整替换规则）、parts（有序数组）、base。每项依次 itemId（未绑定用空串）、kind（ingredient 或 seasoning）、name、amount（精确用量含单位与条件）、optional（布尔）、substitute（布尔，true 为替换项，不计入备料和记餐默认用量）。关联仅认有效同类别 ID，不作模糊推断，不删除失效引用。备料勾选仅属当前界面。
- 未注明类型的新文本字段均为字符串，空串表示未填。base 为不透明导入基线字符串，缺省空串，手工编辑务必原样保留。手册 manuals 依次 id、title、markdown（完整原文）、createdAt、updatedAt、deletedAt。只读纯文本，仅允许明确操作的 http/https 参考链接，不加载远端内容。

## 提醒与确认

- notices 依次 id、text（非空）、category、important、pinned、enabled（三者布尔）、frequency（meal 每餐、daily 每日、selected 指定餐别、manual 按需）、mealTags（餐别数组，selected 必填）、triggers（recipe 打开食谱、record 记餐、time 到时的字符串数组）、time（本地 HH:mm 或空，time 触发必填）、itemIds、recipeIds（ID 数组）、base、createdAt、updatedAt、deletedAt。按需仅手动，其他至少一个触发。关联非空时自动展示须命中任一有效引用，定时无上下文不能自动匹配关联项。系统通知开关及送达去重仅在本设备按条保存，默认关，禁用、编辑、删除后取消旧调度。
- checks 依次 noticeId、dateKey（YYYY-MM-DD）、meal（daily、manual 固定空串，meal、selected 为餐别）、confirmedAt（Unix 毫秒）。只在明确确认时写入，跳过不写，不与待办、积分相连。多入口共用同一键，跨本地日或新餐别恢复。取当前所选餐别，无明确餐别时按设备当地时间 05–10 早餐、11–15 午餐、16–20 晚餐、其他加餐。

## 合并

- 除 checks 外各数组独立按 id 归并、升序输出。updatedAt 大者优先，同值 deletedAt 非 null 优先，仍相同以示例字段顺序含默认值和 null 的紧凑 JSON（UTF-8 中文不转义，斜线不转义）UTF-16 字典序较大者优先。数组内部保留顺序。删除保留整行并同步 updatedAt 与 deletedAt。普通同步不裁剪墓碑。若获胜的旧记录 extra=null，继承同 ID 最新非空 extra（同样规则），显式清空须写非空对象。旧端可能省略新增字段及数组，缺失不表示删除。显式版本恢复仍仅使用指定快照。
- checks 按 (noticeId,dateKey,meal) 三元组归并，取最大 confirmedAt，按同一三元组逐字段升序输出，保留历史记录，删除或停用的提醒不展示。缺少关联目标时保留原引用，不能退化成全局提醒。

## 自填清单与顺序（兼容增量）

- 新建事项只填写 text。category 固定为「注意事项」，important 和 pinned 为 false，enabled 为 true，frequency 为 meal，triggers 为 ["record"]，mealTags、itemIds、recipeIds 为空数组，time、base 为空串。编辑只改变文字和 updatedAt，保留旧字段和 checks。新版将所有未删除事项作为一个清单，每餐按相同顺序展示，不再按旧触发规则推送或写确认。
- 唯一新增字段为顶层 manuals 后的可选 noticeOrder。缺省或 null 都表示没有排序记录，写出时可省略或写 null。非空对象依次为 ids（互不重复的合法 ID 数组）和 updatedAt（同上）。只有显式拖动才写新的排序记录，写入拖动后的完整可见 ID 序列，时间至少比上一条排序记录大 1 毫秒。排序不修改任何事项内容或行时间。新增、编辑、删除、撤销不改已存顺序。
- 单独合并非空排序记录，取 updatedAt 最大者，同值取 ids 紧凑 JSON 的 UTF-16 字典序较大者。旧端忽略或缺失该字段不清除其他快照中的排序。显式恢复仍只取指定快照。传输 notices 仍按 id 升序。展示时先按 ids 列出存在且未删除的事项，再追加未列出的未删除事项，追加部分按 createdAt 升序、同值 id 的 ASCII 升序。找不到的 ID 不展示，不改快照，不复活已删除行。见 [排序样本](drive/diet-order.json)，展示顺序为 n3、n1、n4、n5。
- 新输入的个人单餐安全量去除首尾空白后，纯十进制数字（含小数）追加「克」，已有单位和其他文本原样保留。未改动的旧量不转换。

## 雷区匹配与可读导出一致性（2026-12-21 收敛）

- `warnings(recipe, items, substitutes=false)` 双端一致：大小写不敏感 `trim()` 匹配；未绑定 `itemId` 且名称以雷区/避免项开头并紧跟空白/数字/括号时命中前缀；非替换模式下同时检查菜名；默认仅统计主料（`substitute=false`），随机推荐仅排除主料风险；按规范化名称去重。
- 新建食谱默认 `mealTags=["lunch","dinner"]`、`safety="caution"`。
- `diet.guide`（`饮食菜单与雷区.txt`）双端输出统一格式：分列 `## 菜谱`（含 `参考量`、`(限量)`、`食材`、`调料`、`做法`、`备注`）、`## 食材库`、`## 调料库`、`## 雷区清单`。
