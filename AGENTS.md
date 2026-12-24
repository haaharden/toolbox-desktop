# Toolbox 双端改动导航

这是双端源码仓库，开发分支 `unified`。从这里的 `desktop/` 和 `mobile/` 修改，先查 Git 状态和对应平台 AGENTS。不要直接向渠道主分支合并本分支。子目录历史说明中的三分组、Zai 模块描述已过时：当前有 7 个可选分组（含专注），只打包 Todo，`mobile/archive/` 不参与构建。

## 按功能定位

下表 Windows 相对 `desktop/plugins/todo/src/`，Android 相对 `mobile/plugins/todo/src/main/kotlin/com/self/phonetodo/`。测试分别在 `desktop/tests/` 和 `mobile/plugins/todo/src/test/kotlin/com/self/phonetodo/`；宿主功能另查 `desktop/apps/host/` 和 `mobile/app/`。

| 功能 | Windows | Android |
| --- | --- | --- |
| 待办、习惯 | `ui/tasks.tsx`、`main/service.ts` | `ui/todo/`、`coordinators/TodoCoordinator.kt` |
| 规划、思考 | `ui/plans.tsx`、`ui/thoughtIdeas.tsx`、`contracts/planMoves.ts`、`contracts/dailyThought.ts` | `ui/plan/`、`ui/thought/`、`domain/PlanMoves.kt`、`domain/ThoughtEngine.kt` |
| 反思、打卡 | `ui/reflections.tsx`、`ui/dailyCheckin.tsx`、`main/reflections.ts` | `ui/journal/`、`domain/JournalEngine.kt` |
| 积分、奖励 | `ui/autoPoints.tsx`、`main/rewards.ts` | `ui/reward/`、`domain/RewardEngine.kt` |
| 专注、提醒 | `main/focus*.ts`、`main/scheduler.ts` | `focus/`、`reminder/`、`domain/focus/` |
| 餐食、饮食、症状、文章 | `meals/`、`diet/`、`symptoms/`、`articles/` | `ui/meals/`、`ui/article/`、`data/`、`sync/` |
| 同步与合并 | `main/cloud.ts`、`main/merge.ts` | `sync/`、`domain/SyncMerger.kt` |

## 改动范围与检查

- [共享规则入口](desktop/contract/README.md)：手机使用积分档位、运动计分参数、默认兑换目录分别只编辑 `desktop/contract/` 下的 `phone-usage-tiers.json`、`exercise-scoring.json`、`reward-catalog.json`。运动补差计算改 `desktop/tools/exercise-award.mjs`，流水与幂等留在两端。改完运行 `node desktop/tools/workspace.mjs sync`，审查并提交变动的镜像、生成文件及必要的测试预期。保留已有 ID、时间和用户修改。
- 运动结算、规划移动、症状摘要的双端样本在 `contract/golden/cases/`。改行为先在旧版重放，区分两端的有意差异。
- 其他契约仍需两目录成对修改。`node desktop/tools/workspace.mjs check` 只读核对镜像和生成文件。同步字段先读 `desktop/contract/sync-contract.md`，传输和授权读 `desktop/contract/drive/sync-contract.md`。保留现有分组选项和平台差异，见 `README.md`。
- 先跑相关测试；双端交付跑 `npm run verify`（含离屏 Electron 和本地模拟 Drive 往返，不发版），再按 [发布流程](README.md) 联动版本、投影到原渠道并打包。不碰真实数据、账号、设备或原生窗口。
- 每轮 Android 工作（包括跨端联调）结束后复查本项目的 OpenJDK 构建进程是否退出。项目使用单次 Gradle JVM 和进程内 Kotlin 编译；如果仍有残留，先核实进程命令、项目和空闲状态再停止，仅处理本项目，禁止按名称清理所有 Java 进程。
