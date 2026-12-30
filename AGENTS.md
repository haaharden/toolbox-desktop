# Toolbox 双端改动导航

这是双端源码仓库，开发分支 `unified`。从这里的 `desktop/` 和 `mobile/` 修改，先查 Git 状态和对应平台 AGENTS。不要直接向渠道主分支合并本分支。子目录历史说明中的三分组、Zai 模块描述已过时：当前有 7 个可选分组（含专注），只打包 Todo，`mobile/archive/` 不参与构建。

## 按功能定位

下表 Windows 相对 `desktop/plugins/todo/src/`，Android 相对 `mobile/plugins/todo/src/main/kotlin/com/self/phonetodo/`。测试分别在 `desktop/tests/` 和 `mobile/plugins/todo/src/test/kotlin/com/self/phonetodo/`；宿主功能另查 `desktop/apps/host/` 和 `mobile/app/`。

| 功能 | Windows | Android |
| --- | --- | --- |
| 待办、习惯 | `ui/tasks.tsx`、`domain/taskSchedule.ts`、`main/service.ts` | `ui/todo/`、`coordinators/TodoCoordinator.kt` |
| 规划、思考 | `ui/plans.tsx`、`ui/thoughtIdeas.tsx`、`contracts/planMoves.ts`、`contracts/dailyThought.ts` | `ui/plan/`、`ui/thought/`、`domain/PlanMoves.kt`、`domain/PlanCompletion.kt`、`domain/ThoughtEngine.kt` |
| 反思、打卡 | `ui/reflections.tsx`、`ui/dailyCheckin.tsx`、`main/reflections.ts` | `ui/journal/`、`domain/JournalEngine.kt` |
| 积分、奖励 | `ui/autoPoints.tsx`、`main/rewards.ts` | `ui/reward/`、`domain/RewardEngine.kt` |
| 专注、提醒 | `main/focus*.ts`、`main/scheduler.ts` | `coordinators/FocusPort.kt`、`focus/`、`reminder/`、`domain/focus/` |
| 餐食、饮食、症状、文章 | `meals/`、`diet/`、`symptoms/`、`articles/` | `ui/meals/`、`ui/article/`、`data/`、`sync/` |
| 同步与合并 | `main/cloud.ts`、`main/merge.ts` | `sync/`、`domain/SyncMerger.kt` |

## 单向依赖

- Windows：界面和服务分别依赖纯规则（domain → contracts → core），不互相导入。RPC 依赖 `main/servicePorts.ts` 的窄接口；文件缓存和原子替换在 `infrastructure/jsonFile.ts`，跨功能编排放 coordinators。执行 `node desktop/tools/check-layers.mjs`，连类型导入、动态导入与重导出一起查环。
- Android：UI 通过 coordinators 操作存储和专注服务，不直接导入 data、focus、sync。纯规则只依赖 model、core。包级允许依赖和反例见 `ArchitectureGuardTest.kt`，新增顶层包必须明确其位置。
- 不要擅自统一两端规划级联：Windows 跳过已经完成的分支，Android 继续向下；移动后的列根（父级显式为空）与未投影条目不同。积分入账顺序、隐藏分组、撤销和单调时间戳均须覆盖测试。

## 改动范围与检查

- [共享规则入口](desktop/contract/README.md)：手机使用积分档位、运动计分参数、默认兑换目录分别只编辑 `desktop/contract/` 下的 `phone-usage-tiers.json`、`exercise-scoring.json`、`reward-catalog.json`。运动补差计算改 `desktop/tools/exercise-award.mjs`，流水与幂等留在两端。改完运行 `node desktop/tools/workspace.mjs sync`，审查并提交变动的镜像、生成文件及必要的测试预期。保留已有 ID、时间和用户修改。
- 运动结算、规划移动、症状摘要的双端样本在 `contract/golden/cases/`。改行为先在旧版重放，区分两端的有意差异。
- 其他契约仍需两目录成对修改。`node desktop/tools/workspace.mjs check` 只读核对镜像和生成文件。同步字段先读 `desktop/contract/sync-contract.md`，传输和授权读 `desktop/contract/drive/sync-contract.md`。保留现有分组选项和平台差异，见 `README.md`。
- 先跑相关测试；双端交付跑 `npm run verify`（含离屏 Electron 和本地模拟 Drive 往返，需保证 `ANDROID_HOME` 可用）。不碰真实数据、账号、设备或原生窗口。
- **干完后默认发版**：除纯调研/出方案或用户明确要求暂不发版外，代码改动验证通过后直接按 [发布流程](README.md) 完成提交、双端升版、渠道投影、双端打包、核验摘要与标签并发布 GitHub Release。
- 每轮 Android 工作（包括跨端联调）结束后复查本项目的 OpenJDK 构建进程是否退出。项目使用单次 Gradle JVM 和进程内 Kotlin 编译；如果仍有残留，先核实进程命令、项目和空闲状态再停止，仅处理本项目，禁止按名称清理所有 Java 进程。
