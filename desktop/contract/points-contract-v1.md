# Toolbox 饮食自动加分 · 运动目标与每周自动结算契约（v1）

本契约定义 Windows 与 Android 共享的可选增量字段、合并规则与幂等结算语义。两端的 `rewards.json` 文档 `version` 保持 `1`；旧客户端读入时忽略未知顶层字段，写回时原样透传（`preserveRemoteFields`），不丢弃旧积分、规则、流水、运动记录、餐次或反思。

不新增 Google Drive 授权范围、不新增独立云文件、不向可读明细（`todo.points.txt` / `habit.*` / `journal.*` / `meal.*`）泄露饮食备注、症状或健康细节。

---

## 1. `rewards.json` 新增可选顶层字段

| 字段 | 缺省值 | 说明 |
| --- | --- | --- |
| `mealReward` | `{"enabled":false,"points":5,"updatedAt":0}` | 记录饮食自动加分设置；默认关闭，旧用户保持原行为 |
| `fitnessGoal` | 见下表 | 用户自定义每周运动目标与每周自动奖励设置；默认关闭自动奖励 |
| `settledFitnessWeeks` | `[]` | 已结算的 ISO 周标识数组，元素格式 `"YYYY-Www@v<goalVersion>"`（最多保留最近 104 周） |

### 1.1 `mealReward`

```json
{
  "enabled": false,
  "points": 5,
  "updatedAt": 0
}
```

- `enabled`：布尔，缺省 `false`。
- `points`：整数，缺省 `5`。解码与归一化时钳制到 `0..1000`；UI 开启时要求 `1..1000`；为 `0` 时不生成流水。
- `updatedAt`：非负 Unix 毫秒整数，缺省 `0`。本地修改取 `max(nowMs, prevUpdatedAt + 1)`。
- 合并规则：`updatedAt` 较大者胜；相同时按字段键 UTF-16 码元升序的紧凑规范 JSON（包含默认值）UTF-16 字典序较大者胜。

### 1.2 `fitnessGoal`

```json
{
  "version": 1,
  "exerciseType": "both",
  "weeklyAerobicMinutes": 150,
  "weeklyStrengthSessions": 2,
  "weeklyAerobicIdealMinutes": 180,
  "weeklyStrengthIdealSessions": 3,
  "weeklyRewardEnabled": false,
  "weeklyRewardPoints": 30,
  "rewardStartWeek": null,
  "updatedAt": 0
}
```

- `version`：正整数，缺省 `1`（解码钳制 `>= 1`）。任一目标或奖励配置被用户实际修改时递增 `+1`。
- `exerciseType`：`"both"` | `"aerobic"` | `"strength"`，缺省 `"both"`。非法字符串按 `"both"` 处理（解码仅校验类型为字符串，确保向后兼容）。
- `weeklyAerobicMinutes`：整数，缺省 `150`，解码钳制 `0..10080`。
- `weeklyStrengthSessions`：整数，缺省 `2`，解码钳制 `0..7`（周一至周日每天最多计 1 次）。
- `weeklyAerobicIdealMinutes`：整数，缺省 `180`，解码钳制 `weeklyAerobicMinutes..10080`。
- `weeklyStrengthIdealSessions`：整数，缺省 `3`，解码钳制 `weeklyStrengthSessions..7`。
- `weeklyRewardEnabled`：布尔，缺省 `false`（旧用户升级后不自动补发历史积分）。
- `weeklyRewardPoints`：整数，缺省 `30`，解码钳制 `0..10000`；UI 开启时要求 `1..10000`；为 `0` 时不生成流水。
- `rewardStartWeek`：可空字符串 `"YYYY-Www"`（ISO 自然周），缺省 `null`。首次将 `weeklyRewardEnabled` 从 `false` 改为 `true` 且为空时，设为操作所在设备本地当前周；早于该周的历史周永不自动补发。
- `updatedAt`：非负 Unix 毫秒整数，缺省 `0`。本地修改取 `max(nowMs, prevUpdatedAt + 1)`。
- 合并规则：同 `mealReward`，按 `updatedAt` 做 LWW，平局取规范 JSON UTF-16 字典序较大者。

### 1.3 `settledFitnessWeeks`

- 元素格式：`"YYYY-Www@v<goalVersion>"`（兼容读入裸 `"YYYY-Www"`），只保留匹配 `^\d{4}-W\d{2}(@v\d+)?$` 的条目。
- 合并规则：两端取并集后按周键（`@` 前部分）分组；同一周优先保留数值较小的 `goalVersion`（裸 `"YYYY-Www"` 排在显式 `@vN` 之后），仍相同按完整字符串 UTF-16 升序；最终按周键升序排列并保留最后 `104` 条。

---

## 2. 记录饮食自动加分幂等语义

- **触发时机**：仅在本机**新建**餐次记录成功后触发（拍照、相册、食谱文字卡或带图记餐）。
- **不得触发**：
  - 同一草稿/ID 重试保存；
  - 文字餐卡补照（`attachCardPhoto`，沿用原餐次 ID）；
  - 编辑备注；
  - 重启应用；
  - Drive 同步拉取/合入远端餐次。
- **幂等键与流水格式**：
  - `id`: `"meal-log:<mealId>"`
  - `sourceKey`: `"meal:<mealId>:log"`（不含日期，跨时区/改日期仍严格幂等）
  - `kind`: `"earn"`
  - `pointsDelta`: 创建当时的 `mealReward.points`（快照；后续修改分值或关闭开关不影响历史流水）
  - `title`: `"记录饮食 · <餐别中文>"`（早餐/午餐/晚餐/加餐）
  - `detail`: `""`（不写入餐次备注或私人饮食内容）
  - `ruleId`: `null`
  - `rewardItemId`: `null`
  - `dayKey`: `record.dateKey`
  - `createdAt`: `max(nowMs, 该 sourceKey 已有真实撤销的最大 revokedAt)`（注：因 `onceIncludingRevoked = true`，已被手动撤销的餐次也不会重复记分）
  - `revokedAt`: `null`
- **删除与撤销**：
  - 删除餐次时，无论当前 `mealReward.enabled` 是否开启，均按前缀 `"meal:<mealId>:"` 撤销对应有效（或去重标记）流水，写入 `revokedAt = if (nowMs > createdAt) nowMs else createdAt + 1`，通过现有 `normalizeLedger` 跨端传播撤销。
  - 在积分明细手动撤销该流水后，餐次记录保留，且后续编辑、补照、重启、同步均不得重新加分。
  - 同餐次在 `ledger` 中若同时存在多条同 `sourceKey` 流水，由既有 `normalizeLedger` 保留最早 `createdAt`、最小 `id` 的一条计分。

---

## 3. 运动目标与每周自动结算幂等语义

- **周口径**：设备本地 ISO 自然周（周一至周日），键为 `"YYYY-Www"`（`IsoFields.WEEK_BASED_YEAR` + `WEEK_OF_WEEK_BASED_YEAR`）。
- **周统计来源**：`journals.json` 的活 `dailyCheckins` 记录（按 `dateKey` 去重；有氧分钟累加非空 `aerobicMinutes`，力量训练按 `strengthDone == true` 的不同日期计数，每天最多 1 次）。
- **达标判定**：
  - `aerobicMet = weeklyAerobicMinutes > 0 && aerobicMinutes >= weeklyAerobicMinutes`
  - `strengthMet = weeklyStrengthSessions > 0 && strengthSessions >= weeklyStrengthSessions`
  - `"aerobic"`：`aerobicMet`
  - `"strength"`：`strengthMet`
  - `"both"`：`aerobicMet && strengthMet`
- **结算时机与边界**：
  - 启动、回到前台、周期 tick、保存反思运动打卡后、`habits` / `todo` 同步完成后尝试结算。
  - 仅当 `fitnessGoal.weeklyRewardEnabled == true && fitnessGoal.weeklyRewardPoints > 0 && fitnessGoal.rewardStartWeek != null` 时执行。
  - 仅结算**已结束的历史周**（`rewardStartWeek <= weekKey < currentWeekKey`）。
  - **修改目标不重算已完成历史周**：
    1. 若 `settledFitnessWeeks` 已包含该 `weekKey`（任意 `@vN`），或 `ledger` 中存在 `sourceKey == "fitness-week:<weekKey>"` 或前缀 `"fitness-week:<weekKey>:"` 的记录（含已撤销），一律跳过。
    2. 若 `fitnessGoal.updatedAt > 0` 且 `weekKeyOf(fitnessGoal.updatedAt, localZone) > weekKey`（即目标在该周结束后被修改），不再以新目标回溯重算或补发该历史周。
- **幂等键与流水格式**：
  - `id`: `"fitness-week:<weekKey>:v<goalVersion>"`
  - `sourceKey`: `"fitness-week:<weekKey>"`（跨版本共享周级唯一键，确保离线双端分别按 `v1`/`v2` 结算后合并时也只保留 1 条有效加分）
  - `kind`: `"earn"`
  - `pointsDelta`: `fitnessGoal.weeklyRewardPoints`
  - `title`: `"每周运动目标 · <weekKey>"`
  - `detail`: `"<weekStart> 至 <weekEnd> · <达标摘要> · 目标 v<goalVersion>"`（不含口气等症状信息）
  - `ruleId`: `null`
  - `rewardItemId`: `null`
  - `dayKey`: `<weekEnd>`（该周周日）
  - `createdAt`: `nowMs`
  - `revokedAt`: `null`
  - 同时将 `"<weekKey>@v<goalVersion>"` 写入 `settledFitnessWeeks`。

---

## 4. 与现有数据的兼容

- 保留原有全部规则（含手动记分、扣分、手机克制、专注积分）、奖励兑换、流水撤销、反思记录、餐照与 `dailyCheckins` 字段。
- 已有历史周在升级前未出现在 `settledFitnessWeeks` 中，且默认 `weeklyRewardEnabled = false`、`rewardStartWeek = null`，升级不会突增或重算任何历史积分。
- 已有餐次在升级前未自动加分，默认 `mealReward.enabled = false`，升级不会回填旧餐次积分。
- 现有 `rewards.json` 缺少 `mealReward`、`fitnessGoal`、`settledFitnessWeeks` 时按本契约默认值读取。

---

## 5. 虚构跨端样本

样本文件：`plugins/todo/contract/golden/meal-fitness-points.json`（两端逐字节同步保持一致）。
包含：
- `legacyCompatibility`：缺少新字段的旧 `rewards.json` 解码结果。
- `mergeCase`：`left` 与 `right` 对 `mealReward`、`fitnessGoal`、`settledFitnessWeeks`、`ledger` 的合并（含同周不同目标版本并发结算 `fitness-week:2026-W50:v1` vs `fitness-week:2026-W50:v2` 去重）。
- `mealIdempotency`：新建、重试、补照、编辑、删除与撤销场景期望。
- `fitnessCrossWeek`：跨周 `2026-W50`（已结算 v1）、`2026-W51`（目标改为 v2 后不得重算 W50）、`2026-W52`（进行中不结算）与 ISO 跨年边界期望。
