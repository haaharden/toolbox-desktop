# 行为积分契约 v2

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

`points` 和 `dailyLimit` 均为非负整数。`points` 上限为 10000，`dailyLimit` 上限为 1000。可选 `updatedAt` 字段（默认/省略等同 `0`）用于 LWW 合并；平局按已知字段规范 JSON 再按完整规范 JSON（含未知子字段）比较，并透传未知子字段。旧端缺少对象时按上面的默认值读取，不改写历史流水。

行为流水沿用 `RewardLedgerEntry.sourceKey`，不新增行为事件顶层数组。**`ruleId` 统一写入无前缀键名（如 `procrastinationStart5m`），读取与计数同时兼容历史 `points-rule:<key>` 前缀。**固定键如下。

| 行为 | `sourceKey` |
| --- | --- |
| 反思奖励 | `reflection:<dayKey>` |
| 每日思考确认 | `daily-thought:<dayKey>` |
| 久坐恢复（已下线，仅保留解码兼容） | `sedentary-rest:<restStartedAt>` |
| 5 分钟启动完成 | `focus-start-5m:<todoId>:<startedAt>` |
| 主动结束刷屏 | `behavior:active-stop-scrolling:<dayKey>` |
| 分心后回到任务 | `behavior:focus-return:<dayKey>` |
| 明天计划 | `tomorrow-plan:<dayKey>` |

同一 `sourceKey` 只允许一笔有效流水。达到 `dailyLimit`（`> 0` 时生效，`0` 视为不限）后重试返回无新增流水。否、跳过、草稿和明确失败不写入每日思考或启动奖励。周报首版从流水和已有专注、反思、手机统计聚合，不持久化 `weeklyReport` 顶层对象。

## 手动规则、默认目录与运动口径（2026-12-21 收敛）

- 手动快捷规则（`manual_action`）默认取消每日次数限制（`dailyLimit: null`），前后端不再对手动规则按 `dailyLimit` 拦截或显示「已满」。
- `rule_manual_stop_sedentary`（「停止久坐」）从默认种子与自动补齐逻辑中移除，久坐恢复从活跃界面和周报文案下线，仅保留历史流水兼容读取。
- 旧扣分项 `rule_penalty_fingers` / `rule_penalty_posture` 在新默认目录中停用（`enabled: false`），保留记录与历史流水兼容。
- 默认 `rewards` 基准目录统一为 9 项（去掉重复旧 ID `reward_movie_long_rest`、`reward_project_material`，仅兼容读入已有记录）。
- 运动计分统一使用「每日总分钟单价 + 无氧加分 + 每周总分钟目标」；在 `exerciseType === "aerobic"` 且 `weeklyStrengthSessions === 0` 时，达标与进度展示统一按 `aerobicMinutes + anaerobicMinutes` 计算。
