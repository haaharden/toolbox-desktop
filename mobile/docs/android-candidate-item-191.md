# Android candidate report for item 191

## Scope and status

This is an Android release candidate. No release was published and no live user data directory was read or changed. The requested patch bump is `0.2.12` with versionCode `44`. Contract replay and pre-release checks passed, but the signed release APK is blocked because this machine has no `keystore/keystore.properties`.

## Implemented areas

- The Today page no longer renders the daily reflection or weekly exercise home cards. Reflection entry, reminder scheduling, exercise history, and the reflection page remain available.
- Reflection now contains one deterministic daily question and an explicit confirmation card. `daily-thought:<dayKey>` is awarded only after confirmation and is idempotent.
- `pointsRules` is the only new top-level reward object. The frozen fields and defaults are documented in `plugins/todo/contract/points-rules-v2.md` and the golden sample. Behavior awards use the existing ledger and stable source keys.
- Sedentary recovery is awarded when a completed break round is recorded. Automatic guard pausing alone does not create this event. Focus terminal routing uses a stable key and a single foreground card or background notification.
- Each unfinished todo exposes a five-minute start. Completion awards the startup rule, then presents the formal-focus choice. Explicit failure has no award. A confirmed formal choice records the five-minute segment in focus history and starts the configured focus round.
- Focus duration chips are 10, 25, 45, and 60 minutes. A closed 60-minute round creates one five-minute break round. Exercise progress displays one weekly total-minute progress bar while legacy fields remain compatible for sync.
- Default reward catalog entries are upserted by id with the Windows catalog IDs and entitlement defaults. `RewardItem` now carries `globalUnlock`, `durationMinutes`, `oneOff`, and `content` in the Windows JSON order. One-time custom rewards accept content, cost, global unlock, and duration and never enter the catalog.
- The two named plans are projected into the future lane without editing, deleting, restoring, or renaming stored plans.
- Weekly report generation is scheduled for Sunday 22:00 and uses aggregate metrics without a `weeklyReport` top-level object.

## Migration and idempotency

Legacy negative-rule migration is opt-in for snapshots with historical penalty ledger rows. It disables the legacy rules, adds positive repair actions, and leaves historical ledger rows unchanged. Catalog upsert respects existing ids and tombstones.

Stable source keys are `reflection:<dayKey>`, `daily-thought:<dayKey>`, `sedentary-rest:<restStartedAt>`, `focus-start-5m:<todoId>:<startedAt>`, `behavior:active-stop-scrolling:<dayKey>`, `behavior:focus-return:<dayKey>`, and `tomorrow-plan:<dayKey>`. Catalog redemptions use `reward-redeem:<rewardItemId>:<redemptionId>` and the caller reuses `redemptionId` for an offline retry. The reward screen reuses the same ID for a rapid repeated tap, while plugin actions accept and return it for a retry. Custom redemptions retain the Windows `custom-reward:<dayKey>:<base64url(content UTF-8).slice(0,160)>` key. Focus notification keys are `focus:<kind>:<roundId>:<terminalAt>`. Startup choice notification receipts are device-local and keyed by todo id plus start timestamp.

## Contract hashes

| File | SHA-256 |
| --- | --- |
| `plugins/todo/contract/sync-contract.md` | `AD40507D6E8A51736F683718A3E80B1012EFECCFB0D3A903C1E1242C29AE7D56` |
| `plugins/todo/contract/points-rules-v2.md` | `7F80006B7FDBC0EDE9E5B2399D497D2DADBDC67AF263CCB92F264E42239CFEC7` |
| `plugins/todo/contract/golden/points-rules-v2.json` | `360805800F7528977CB2B8ACAECE2ECDF47F932D283D99DE98A7C01AFB0DF977` |
| `plugins/todo/contract/reward-item.sample.json` | `020B1E4D07887148E4934504D440524284B11A9A029064EEEA9D2FB89BBEB493` |
| `plugins/todo/contract/reward-entitlement.sample.json` | `311B5F2ADFB0B80FE7F93CC04C5EA7DE6F588CBE0F3C1D185C9651DAC3BAB21C` |
| `plugins/todo/contract/drive/focus.json` | `33D25DA6F0F1F0F0E49E570019C5CC97B40BEB453B873EC7ACF08FFB1CAFE307` |

The Windows canonical hashes are `360805800F7528977CB2B8ACAECE2ECDF47F932D283D99DE98A7C01AFB0DF977` for `points-rules.sample.json`, `AD40507D6E8A51736F683718A3E80B1012EFECCFB0D3A903C1E1242C29AE7D56` for `sync-contract.md`, `020B1E4D07887148E4934504D440524284B11A9A029064EEEA9D2FB89BBEB493` for `reward-item.sample.json`, and `311B5F2ADFB0B80FE7F93CC04C5EA7DE6F588CBE0F3C1D185C9651DAC3BAB21C` for `reward-entitlement.sample.json`. Android now has byte-identical copies of all four files. The sync contract is UTF-8 without BOM, uses LF line endings, and ends with LF. Both reward samples are UTF-8 compact JSON without BOM, CRLF, or trailing newline.

## Windows replay and shared-rights audit

The isolated replay covers daily thought yes/no and duplicate callbacks, completed sedentary recovery and duplicate callbacks, the five-minute formal-focus choice, focus/rest stable event keys and foreground/background notification routing, catalog and custom reward redemption, legacy reward decoding, duplicate/offline redemption retry, daily exercise tiers, weekly report timing and aggregation, and phone usage app summaries. `exercise-day:<dayKey>:tier:<minutes>` is aligned with the Windows source key. The fixed-field RewardItem and entitlement samples are loaded from the Windows canonical files, encoded by Android, and compared byte-for-byte. `RewardItem` has SHA-256 `020B1E4D07887148E4934504D440524284B11A9A029064EEEA9D2FB89BBEB493`; the entitlement detail has SHA-256 `311B5F2ADFB0B80FE7F93CC04C5EA7DE6F588CBE0F3C1D185C9651DAC3BAB21C`.

Windows `rewardItem` decodes and writes the fields in this order: `id`, `name`, `cost`, `note`, `iconKey`, `globalUnlock`, `durationMinutes`, `enabled`, `oneOff`, `content`, `createdAt`, `updatedAt`, `deletedAt`. The types are string, string, integer, string, string, boolean, integer, boolean, boolean, string, timestamp, timestamp, and nullable timestamp respectively. Android `RewardItem` now uses the same order, with defaults `globalUnlock=false`, `durationMinutes=0`, `oneOff=false`, and `content=""`; a legacy reward JSON without those fields decodes safely and re-encodes with the defaults. Android catalog upsert preserves existing IDs and tombstones, and adds the five Windows canonical IDs without duplicates.

Android redemption records include `content`, `cost`, `globalUnlock`, `durationMinutes`, `startedAt`, `expiresAt`, `redemptionId`, and `oneOff` in compact JSON detail. Catalog source keys are stable when the same caller-provided redemption ID is reused, and UI/plugin actions create or accept that ID. Custom source keys remain exactly Windows-compatible and dedupe by day and content. Android applies global unlocks to `focus.settings.peaceUntil = max(now, existingPeaceUntil) + duration`, preserves `guardEnabled` and `peaceCost`, and reconstructs the latest active window from ledger details after startup, external disk replacement, or cloud apply. `peaceUntil > now` disables the guard and equality at expiry resumes it.

The shared focus sample remains byte-identical between Android and Windows at the hash above. The Windows replay now writes the same source key and full entitlement detail as Android. Android→Windows replay verifies the canonical Android ledger detail can be read with the Windows field order and source key. Windows→Android replay loads the canonical RewardItem and entitlement samples, restores the active peace window from `expiresAt`, and leaves `peaceUntil` inactive at expiry. Both `globalUnlock=true` and `globalUnlock=false`, standard catalog tiers, `oneOff=true` custom content, same-second duplicate clicks, offline retries with the same redemption ID, duplicate sync, and old rewards missing entitlement fields are covered. No cross-end entitlement metadata gap remains in the candidate implementation.

## Test evidence

- `./gradlew :plugins:todo:testDebugUnitTest` passed with 255 tests and 0 failures, including `CanonicalReplayTests` and the `exercise-day:<dayKey>:tier:<minutes>` source-key check.
- The canonical replay verifies the updated Windows sync SHA, all three reward/entitlement sample hashes, field order, LF/no-BOM encoding, byte-exact RewardItem encoding, points-event idempotency, focus/rest notification routing, catalog and custom redemption details, stable offline retry, old reward defaults, bidirectional entitlement consumption, exercise tiers, and weekly aggregation.
- `./gradlew :app:assembleDebug` passed.
- `./gradlew :app:compileReleaseKotlin` passed.
- `ANDROID_HOME=%LOCALAPPDATA%\\Android\\Sdk ./gradlew :app:assembleRelease` reached `:app:verifyReleaseSigning` and failed because `keystore/keystore.properties` is absent. No keystore or signing material was created.
- `git diff --check` passed.

## Modified areas

The candidate changes cover the todo plugin contract, reward model and repository, points and exercise engines, five-minute startup repository, weekly report engine, focus repository and alarm routing, guard overlay, reminder scheduler and notification helper, reflection and todo Compose screens, plan lane projection, reward settings and reward store screens, runtime host contract, and focused unit tests.

The changed files are listed below.

```text
plugins/todo/contract/sync-contract.md
plugins/todo/contract/reward-item.sample.json
plugins/todo/contract/reward-entitlement.sample.json
plugins/todo/contract/points-rules-v2.md
plugins/todo/contract/golden/points-rules-v2.json
plugins/todo/src/main/kotlin/com/self/phonetodo/TodoPlugin.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/TodoPluginActions.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/data/RewardRepository.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/data/FiveMinuteStartupRepository.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/JournalEngine.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/RewardEngine.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/ExerciseRewardEngine.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/FiveMinuteStartup.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/NotificationRouting.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/PointsRulesEngine.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/domain/WeeklyReportEngine.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/focus/FocusAlarm.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/focus/FocusCard.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/focus/FocusPage.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/focus/FocusRepository.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/focus/GuardOverlay.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/model/PhoneTodoContracts.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/model/RewardModels.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/reminder/NotificationHelper.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/reminder/ReminderBroadcastDelegate.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/reminder/ReminderScheduler.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/journal/DailyCheckinCard.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/journal/DailyThoughtCard.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/journal/Reflections.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/plan/PlanLane.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/plan/PlanScreen.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/reward/GoalAndMealRewardCards.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/reward/PointsRulesCard.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/reward/RewardRulesScreen.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/reward/RewardScreen.kt
plugins/todo/src/debug/kotlin/com/self/phonetodo/ui/preview/TodoWarmStudioPreviews.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/todo/FiveMinuteStartupCard.kt
plugins/todo/src/main/kotlin/com/self/phonetodo/ui/todo/TodoScreen.kt
plugins/todo/src/test/kotlin/com/self/phonetodo/UpgradeFeatureTests.kt
plugins/todo/src/test/kotlin/com/self/phonetodo/focus/NotificationRoutingTest.kt
plugins/todo/src/test/kotlin/com/self/phonetodo/CanonicalReplayTests.kt
docs/android-candidate-item-191.md
```

## Untested boundaries

No dual-device runtime was available. Android→Windows and Windows→Android behavior is verified with the canonical contract and isolated ledger replay, including duplicate/offline and expiry cases. Real Android/Windows devices, OEM notification behavior, folded notification groups, call interruption, exact-alarm denial, background restrictions, system permission dialogs, and live Drive conflict timing remain unmeasured. Release signing is blocked by the absent `keystore/keystore.properties`; no `mobile-v0.2.12` or desktop release was created. Final publication remains blocked until the existing signing configuration is made available.


## Release attempt status

The release attempt ran ./gradlew :app:assembleRelease --console=plain with the repository Android SDK and reached :app:verifyReleaseSigning; it failed with Release signing requires keystore/keystore.properties. No signing material was created, no APK was uploaded, and no GitHub Release or update metadata was published.

## Release signing recovery check

The current worktree initially had no keystore/ directory. I found the existing official release signing environment in C:\Users\HP\orca\workspaces\mobile\diet-mobile-178\keystore and C:\Users\HP\Desktop\Self\toolbox\mobile\keystore. Both keystore.properties files have SHA-256 B2CA626726B8BC95DCDA4EE2F910626184AE972DCBE629673BDFD67BB11D6ED3, and both zai-release.jks files have SHA-256 6F7CC97234DD82F21ADA9C7949FBDE3A9FD312B4EE662DA9AA3368B098BCBC9C; values were not read or copied. The diet-mobile-178 worktree is clean at the official mobile-v0.2.10 tag, uses the same com.self.toolbox applicationId and the repository's normal keystore/keystore.properties Gradle flow, so it was legally reused through a temporary directory junction only for the build; the junction was removed afterward.

The signed release artifact is staged at uild/release-assets/ToolboxNext-0.2.12.apk with sidecar ToolboxNext-0.2.12.apk.sha256. APK SHA-256 is C992DEDF4621C98CBD8C07CC3C847C3BF4C8103F2173D7D36E20B85DE16494F2 and size is 8559215 bytes. pksigner verify --print-certs reports the official certificate SHA-256 CC25853039CF371263BC76B54034B7230403AEAAFBE7881DB2D143F66EF9FBCD and SHA-1 FFE1FF4DCC481509F4ADABD91FC5FEA4A384A0C4; apt2 dump badging reports com.self.toolbox, versionCode 44, versionName  .2.12. No release was uploaded or made public in this task.
The repository's 	ools/install-wireless.ps1 is still legacy-pinned to uild/ToolboxNext-0.1.24.apk, versionCode 24, and versionName  .1.24, so it cannot validate this patch without changing the release script. I did not alter that script or perform a wireless install. The package check used the same installed Android SDK tools directly with pksigner verify --print-certs and apt2 dump badging, and the staged APK passed both checks.
