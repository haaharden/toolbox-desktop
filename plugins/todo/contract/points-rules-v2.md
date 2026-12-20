# 行为积分契约 v2（候选）

`rewards.json` 保持 `version: 1`。新增唯一顶层对象 `pointsRules`，字段顺序、字段名和默认值固定如下。Android 和 Windows 必须使用同一份 UTF-8 JSON 样本及相同规范化编码。

```json
{
  "reflection":{"enabled":true,"points":15,"showInReflection":false},
  "dailyThought":{"enabled":true,"points":20,"showInReflection":true},
  "sedentaryRecovery":{"enabled":true,"points":5,"dailyLimit":2,"showInReflection":false},
  "activeStopScrolling":{"enabled":true,"points":5,"dailyLimit":1,"showInReflection":true},
  "focusReturn":{"enabled":true,"points":5,"dailyLimit":1,"showInReflection":true},
  "procrastinationStart5m":{"enabled":true,"points":5,"dailyLimit":3,"showInReflection":false},
  "tomorrowPlan":{"enabled":true,"points":3,"dailyLimit":1,"showInReflection":true}
}
```

`points` 和 `dailyLimit` 均为非负整数。`points` 上限为 10000，`dailyLimit` 上限为 1000。旧端缺少对象时按上面的默认值读取，不改写历史流水。

行为流水沿用 `RewardLedgerEntry.sourceKey`，不新增行为事件顶层数组。固定键如下。

| 行为 | `sourceKey` |
| --- | --- |
| 反思奖励 | `reflection:<dayKey>` |
| 每日思考确认 | `daily-thought:<dayKey>` |
| 久坐恢复 | `sedentary-rest:<restStartedAt>` |
| 5 分钟启动完成 | `focus-start-5m:<todoId>:<startedAt>` |
| 主动结束刷屏 | `behavior:active-stop-scrolling:<dayKey>` |
| 分心后回到任务 | `behavior:focus-return:<dayKey>` |
| 明天计划 | `tomorrow-plan:<dayKey>` |

同一 `sourceKey` 只允许一笔有效流水。达到 `dailyLimit` 后重试返回无新增流水。否、跳过、草稿和明确失败不写入每日思考或启动奖励。周报首版从流水和已有专注、反思、手机统计聚合，不持久化 `weeklyReport` 顶层对象。
