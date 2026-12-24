# Windows item 191 候选报告

## 当前分支状态

原任务的 Windows 候选实现已完成。正式发布流程已按历史未签名 NSIS 方式生成并上传 `desktop-v0.1.42` 草稿，等待 Android 正式 Release 同步后再发布。待办页已经移除“今日反思”和“本周运动”卡片，反思页仍保留反思入口、晚间提醒、运动记录和历史汇总。每日思考、积分规则、久坐恢复、五分钟启动、统一运动目标、奖励目录、周报、未来规划恢复和可调尺寸窗口均已接入。

积分和运动设置界面已移除无意义的 v1 版本文案。

通知审计已完成稳定键和 host 侧活动通知去重。休息结束优先使用应用内可操作卡，应用内卡不可创建时才走系统通知。Windows 兑换流水已补齐 Android 共享权益元数据，隔离回放覆盖双向 ledger 读取、重复同步和过期恢复，真实双设备与安装包检查仍需协调端统一执行。

原任务完成项包括待办页入口调整、每日思考和积分规则、久坐与专注调度、五分钟启动、统一运动目标、反思指标、奖励目录、跨端解锁写入、周报、未来规划恢复、Windows 可调尺寸窗口、通知去重和 Android 共享权益字段对齐。Windows 代码、隔离测试和契约回放已完成，正式 Release 草稿已创建并保留为未发布状态。历史正式 Release 明确采用未签名 NSIS，仓库无 Authenticode 恢复步骤；本次不生成、索取或绕过签名材料。

## 主要改动文件

宿主窗口和通知

- `apps/host/src/main/focusGuard.ts`
- `apps/host/src/main/healthPrompt.ts`
- `apps/host/src/main/host.ts`

同步契约

- `contract/sync-contract.md`
- `contract/points-rules.sample.json`
- `contract/reward-item.sample.json`
- `contract/reward-entitlement.sample.json`

待办契约

- `plugins/todo/src/contracts/dailyCheckins.ts`
- `plugins/todo/src/contracts/dailyThought.ts`
- `plugins/todo/src/contracts/focusReport.ts`
- `plugins/todo/src/contracts/weeklyReport.ts`

待办主逻辑

- `plugins/todo/src/model.ts`
- `plugins/todo/src/main/cloud.ts`
- `plugins/todo/src/main/merge.ts`
- `plugins/todo/src/main/reflections.ts`
- `plugins/todo/src/main/rewards.ts`
- `plugins/todo/src/main/rpc.ts`
- `plugins/todo/src/main/service.ts`
- `plugins/todo/src/main/startFive.ts`
- `plugins/todo/src/main/state.ts`

待办界面

- `plugins/todo/src/ui/autoPoints.tsx`
- `plugins/todo/src/ui/dailyCheckin.tsx`
- `plugins/todo/src/ui/domains.tsx`
- `plugins/todo/src/ui/editors.tsx`
- `plugins/todo/src/ui/focusSummary.tsx`
- `plugins/todo/src/ui/focusTimer.tsx`
- `plugins/todo/src/ui/reflections.tsx`
- `plugins/todo/src/ui/tasks.tsx`

测试和 smoke fixture

- `tests/dailyReflection.test.ts`
- `tests/fixtures/electronTodoSmoke.ts`
- `tests/fixtures/healthSmoke.ts`
- `tests/healthPrompt.test.ts`
- `tests/item191Upgrade.test.ts`
- `tests/todoService.test.ts`
- `tests/window.test.ts`

## 共享 pointsRules

唯一新增的 rewards 顶层对象是 `pointsRules`。`mealReward` 和 `fitnessGoal` 保留，周报不写入顶层对象。

```json
{"reflection":{"enabled":true,"points":15,"showInReflection":false},"dailyThought":{"enabled":true,"points":20,"showInReflection":true},"sedentaryRecovery":{"enabled":true,"points":5,"dailyLimit":2,"showInReflection":false},"activeStopScrolling":{"enabled":true,"points":5,"dailyLimit":1,"showInReflection":true},"focusReturn":{"enabled":true,"points":5,"dailyLimit":1,"showInReflection":true},"procrastinationStart5m":{"enabled":true,"points":5,"dailyLimit":3,"showInReflection":false},"tomorrowPlan":{"enabled":true,"points":3,"dailyLimit":1,"showInReflection":true}}
```

`contract/points-rules.sample.json` 的 SHA-256 是 `360805800F7528977CB2B8ACAECE2ECDF47F932D283D99DE98A7C01AFB0DF977`。

`contract/sync-contract.md` 的 SHA-256 是 `AD40507D6E8A51736F683718A3E80B1012EFECCFB0D3A903C1E1242C29AE7D56`。该文件和 pointsRules 样本仍使用 UTF-8、无 BOM、LF；Android 侧需将此更新后的 canonical 文件回放并确认同一 SHA。

`contract/reward-item.sample.json` 是 UTF-8 紧凑 JSON（无尾随换行），SHA-256 为 `020B1E4D07887148E4934504D440524284B11A9A029064EEEA9D2FB89BBEB493`。`contract/reward-entitlement.sample.json` 是 Android detail 的 UTF-8 紧凑 JSON（无尾随换行），SHA-256 为 `311B5F2ADFB0B80FE7F93CC04C5EA7DE6F588CBE0F3C1D185C9651DAC3BAB21C`。

Android 端需要使用上述 canonical JSON、pointsRules/sync-contract SHA，以及两份奖励样本 SHA 做逐字节回放。

### 兑换权益对齐

`RewardItem` 现在按 Android 顺序写入 `id,name,cost,note,iconKey,globalUnlock,durationMinutes,enabled,oneOff,content,createdAt,updatedAt,deletedAt`。旧奖励缺少新增字段时读取为 `false,0,false,""`，不修改历史 ledger。目录兑换使用 `reward-redeem:<rewardItemId>:<redemptionId>`，自定义兑换使用 `custom-reward:<dayKey>:<base64url(content UTF-8).slice(0,160)>`；同一 sourceKey 的活跃流水在余额检查前直接返回原记录，支持快速双击、离线重试和同步重放只消费一次。

全局解锁或一次性奖励的 detail 字段顺序固定为 `content,cost,globalUnlock,durationMinutes,startedAt,expiresAt,redemptionId,oneOff`，其中时间单位为 Unix 毫秒，`redemptionId` 为完整 sourceKey。全局解锁有效期按 `max(now,peaceUntil)` 起算并在启动、外部磁盘合并和云 apply 时从活跃 ledger 重建，过期 detail 不延长窗口；旧 note 或旧四字段 custom detail 保留原文，不重算真实历史。

## 迁移和保持不变的内容

- 旧 `rewards.json` 缺少 `pointsRules` 时按冻结默认值解码。积分页首次打开会幂等补写。
- 旧不良行为自动规则在云同步快照阶段关闭并迁移为新的积分规则。历史 ledger 不修改，也不重算。
- `reward_short_video`、`reward_interest_time`、`reward_movie_break`、`reward_project_materials` 和 `reward_half_day_fun` 使用固定 ID 幂等 upsert。现有奖励和删除标记不清理。
- `settings.weeklyReportNotifiedOn` 和 `settings.startFiveSessions` 是可选迁移字段。没有 `weeklyReport` 顶层对象。
- `勃勃的项目` 和 `lx 的课程` 仅在活动规划中恢复到 `later`，其它规划、墓碑、历史积分和反思不改。
- 旧 fitness 字段继续写入以兼容旧客户端。界面只显示每周总运动分钟，历史周结算不重算。
- 每日反思旧主题流水的 sourceKey 保留。没有活动主题时的新聚合完成流水使用冻结的 `reflection:<dayKey>`，避免历史积分被改写。

## 幂等键

- 每日反思聚合 `reflection:<dayKey>`
- 每日思考 `daily-thought:<dayKey>`
- 久坐恢复 `sedentary-rest:<restStartedAt>`
- 五分钟启动 `focus-start-5m:<todoId>:<startedAt>`
- 主动结束刷屏 `behavior:active-stop-scrolling:<dayKey>`
- 分心后回到任务 `behavior:focus-return:<dayKey>`
- 做出明天计划 `tomorrow-plan:<dayKey>`
- 每日运动梯度 `exercise-day:<dayKey>:tier:<minutes>`
- 专注或休息结束通知 `focus-round:<focusSessionId>`
- 周报通知 `weekly-report:<weekStart>`
- 目录兑换 `reward-redeem:<rewardItemId>:<redemptionId>`
- 一次性自定义兑换 `custom-reward:<dayKey>:<base64url(content UTF-8).slice(0,160)>`

五分钟启动只有达到五分钟后才结算积分。失败、取消、重启、同步和重复回调不会重复结算。选择正式专注时写入同一 `focus-start-5m` 命名的共享五分钟 focus session，选择先结束只保留启动记录。

## 通知审计结果

| 事件 | 最终路由 |
| --- | --- |
| 休息结束 | `sedentary-rest:<restStartedAt>`。应用内卡可操作时只显示一张卡，卡消失或无法创建时显示一个系统通知 |
| 专注结束和休息结束 | `focus-round:<focusSessionId>`。host 活动通知表阻止重复回调 |
| 久坐提醒和专注自动暂停 | 共用 sedentary 状态机和同一窗口，避免两张卡连续出现 |
| 反思提醒 | `reflection:<dayKey>`。已有应用内入口和系统 fallback |
| 全局防沉迷 | guard prompt 保持单窗口，toast 走已有 guard 操作路径 |
| 奖励兑换解锁 | 兑换 ledger 和 `focus.settings.peaceUntil` 同一事务更新，重复兑换回放不重复扣分 |
| 五分钟启动完成选择 | 每个 session 一个操作卡，正式专注或先结束均可重复提交而不重复写入 |
| 周报 | `weekly-report:<weekStart>`，同一周只通知一次 |

## 测试证据

- `npm run typecheck` 通过。Layer check 扫描 84 个文件，0 violations。
- `npm test -- --run` 通过。31 个文件，282 passed，1 skipped。
- `npx vitest run tests/item191Upgrade.test.ts --run` 通过。1 个文件，6 passed，覆盖目录/自定义共享权益、同秒重试、globalUnlock=false、oneOff、旧字段默认值和过期恢复。
- `npx vitest run tests/item191Upgrade.test.ts tests/window.test.ts tests/healthPrompt.test.ts tests/focusGuardWindow.test.ts tests/todoContract.test.ts --run` 通过。5 个文件，33 passed。
- `npm run build` 通过。SDK、UI、host 和 Vite renderer 均构建成功。
- `npm run test:electron` 通过。覆盖 Windows safeStorage、主窗口和 UI smoke、健康提示、FocusGuard、Focus HUD、规划未来分组、重启持久化和通知窗口。运行中有 Electron GPU mailbox 警告以及故意注入的模拟写入错误，进程最终退出码为 0。
- `npm run dist:win` 的类型检查、单测和构建通过，electron-builder 生成 NSIS、blockmap、`latest.yml` 和 SHA-256 文件；日志明确显示 `no code signing certificate configured, signing is skipped`，因此只保留本地候选产物，没有执行 `gh release create`。
- `git diff --check` 通过。
- 所有测试使用 scratch 或 Electron smoke profile，没有读取或修改真实用户数据目录。

## 版本建议

当前 Windows 版本是 `0.1.42`。`desktop-v0.1.42` 已创建为 GitHub 草稿 Release，`isDraft=true`、`isPrerelease=false`，待 Android 正式 Release 同步后再发布。`npm run dist:win` 已生成并上传四个历史流程要求的资产：`ToolboxNext-Setup.exe`（121989452 字节，SHA-256 `b96d1ccd99d13a8c03bc3f30684e31a30782636c982fda3c7f12192345dd3be1`）、`latest.yml`、blockmap、`ToolboxNext-Setup.exe.sha256`；GitHub 远端 digest 与本地四个文件逐项一致。安装包按历史正式 Release 流程保持未签名，Android signed APK 仍因缺少 `keystore/keystore.properties` 阻塞。

## 未测边界

- Android 工作区的 sync-contract、pointsRules、RewardItem 和 entitlement 样本已与 Windows 逐字节一致，四份 SHA 分别为 `AD40507D...`、`36080580...`、`020B1E4D...`、`311B5F...`。
- 已运行 `npm run dist:win`、`npm run test:electron`，并核对 GitHub 草稿四个资产远端 digest。Windows 安装包未签名（`Get-AuthenticodeSignature release-next/ToolboxNext-Setup.exe` 为 `NotSigned`），草稿在 Android 正式 Release 同步前保持未发布；真实升级覆盖、安装器签名信任链和 Windows toast 历史仍未测。
- 休息结束的应用内卡优先和系统 fallback 有 mock、Electron smoke 覆盖。真实桌面中主窗口可见性、系统托盘通知权限、电话端兑换后电脑端即时解锁仍需协调端或实机验证。
- 主机 SDK 没有公开主窗口可见性查询。focus、反思和周报已使用稳定通知键和 host 活动去重，真实前后台切换下的卡片优先级仍需实机确认。
- X、哔哩哔哩和手机解锁统计依赖已有跨端 focus 数据，未连接真实手机数据源。
- 未在真实 Android/Windows 双设备、离线 Drive 冲突或 OEM 通知权限环境中验证权益即时消费，当前证据是隔离夹具、Windows Electron smoke 和契约字节样本。

