package com.self.phonetodo

import android.Manifest
import android.app.Application
import android.content.Intent
import android.os.Build
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.BarChart
import androidx.compose.material.icons.rounded.CheckCircleOutline
import androidx.compose.material.icons.rounded.Menu
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.ArticleRepository
import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.data.JournalRepository
import com.self.phonetodo.data.MealImageProcessor
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.data.RewardRepository
import com.self.phonetodo.data.SettingsRepository
import com.self.phonetodo.data.ThoughtRepository
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.data.UsageRepository
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.domain.editedField
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.model.DietItem
import com.self.phonetodo.model.DietRecipe
import com.self.phonetodo.model.RewardRule
import com.self.phonetodo.model.MealType
import com.self.phonetodo.model.PhoneTodoComponentNames
import com.self.phonetodo.model.PhoneTodoRuntimeHost
import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.PlanScope
import com.self.phonetodo.model.PlanStatus
import com.self.phonetodo.model.RewardItem
import com.self.phonetodo.model.RewardTriggerKind
import com.self.phonetodo.model.ThemeMode
import com.self.phonetodo.model.Thought
import com.self.phonetodo.model.Todo
import com.self.phonetodo.model.UsageOverview
import com.self.phonetodo.overlay.UnlockBannerController
import com.self.phonetodo.permission.XiaomiPermissionHelper
import com.self.phonetodo.reminder.NotificationHelper
import com.self.phonetodo.domain.AlarmDelivery
import com.self.phonetodo.reminder.ReminderBroadcastDelegate
import com.self.phonetodo.reminder.ReminderIntentConstants
import com.self.phonetodo.reminder.ReminderScheduler
import com.self.phonetodo.reminder.StrongAlertActivityDelegate
import com.self.phonetodo.service.TodoBackgroundServiceController
import com.self.phonetodo.service.TodoBootBroadcastDelegate
import com.self.phonetodo.ui.components.EditorDraftFlushRegistry
import com.self.phonetodo.ui.components.LocalEditorDraftFlushRegistry
import com.self.phonetodo.ui.components.StudioSlidingSegmentedBar
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.TodoMotion
import com.self.phonetodo.ui.importer.ImportScreen
import com.self.phonetodo.ui.meals.DietItemEditorSheet
import com.self.phonetodo.ui.meals.DietRecipeEditorSheet
import com.self.phonetodo.ui.meals.MealSettingsSheet
import com.self.phonetodo.ui.meals.MealsScreenContent
import com.self.phonetodo.ui.plan.PlanDeleteConfirmDialog
import com.self.phonetodo.ui.plan.PlanEditorSheet
import com.self.phonetodo.ui.plan.PlanScreen
import com.self.phonetodo.ui.reward.RewardItemEditorSheet
import com.self.phonetodo.ui.reward.RewardLedgerScreen
import com.self.phonetodo.ui.reward.RewardRulesScreen
import com.self.phonetodo.ui.reward.RewardScreen
import com.self.phonetodo.ui.settings.SettingsActions
import com.self.phonetodo.ui.settings.SettingsScreen
import com.self.phonetodo.ui.settings.SettingsUiState
import com.self.phonetodo.ui.stats.StatsScreen
import com.self.phonetodo.ui.theme.PhoneToDoTheme
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.thought.ThoughtEditorSheet
import com.self.phonetodo.ui.todo.HabitManagerScreen
import com.self.phonetodo.ui.todo.QuickPlanDialog
import com.self.phonetodo.ui.todo.TodoEditorSheet
import com.self.phonetodo.ui.todo.TodoScreen
import com.self.phonetodo.widget.TodoWidgetDataProvider
import com.self.toolbox.coreui.LocalToolboxPluginMenu
import com.self.toolbox.pluginapi.HostComponentBridge
import com.self.toolbox.pluginapi.PluginAction
import com.self.toolbox.pluginapi.PluginActivityDelegate
import com.self.toolbox.pluginapi.PluginShortcut
import com.self.toolbox.pluginapi.PluginSummary
import com.self.toolbox.pluginapi.TodoBackgroundServiceDelegate
import com.self.toolbox.pluginapi.TodoBootBroadcastHandler
import com.self.toolbox.pluginapi.TodoReminderBroadcastHandler
import com.self.toolbox.pluginapi.TodoStrongAlertDelegateFactory
import com.self.toolbox.pluginapi.TodoWidgetSnapshotProvider
import com.self.toolbox.pluginapi.ToolboxHostContext
import com.self.toolbox.pluginapi.ToolboxPlugin
import com.self.toolbox.pluginapi.ToolboxServiceRegistry
import com.self.toolbox.pluginapi.ToolboxThemeMode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId

internal enum class MainTab { TODOS, PLANS, MEALS, REFLECTIONS, THOUGHTS, REWARDS }
private enum class OverlayPage { NONE, STATS, IMPORT, SETTINGS, HABITS, REWARD_RULES, REWARD_LEDGER }

private data class ActionBannerState(
    val id: Long,
    val message: String,
    val actionLabel: String = "撤销",
    val onAction: () -> Unit,
)

/**
 * Fully self-contained, lazily-activated Toolbox plugin for decoupled Todos (Today/All),
 * Personal Plans (Goals/Projects), Habits, Memos with tidy reminders, Usage Rhythm,
 * Google Drive sync & Glance widget.
 *
 * Discovered automatically via `META-INF/services/com.self.toolbox.pluginapi.ToolboxPlugin`.
 */
class TodoPlugin : ToolboxPlugin, PhoneTodoRuntimeHost {
    override fun validateLocalBackup(root: File) {
        val dir = File(root, "phone-todo-data")
        fun <T> validate(name: String, serializer: kotlinx.serialization.KSerializer<T>) {
            val file = File(dir, name)
            if (!file.isFile) return
            val text = file.readText()
            com.self.phonetodo.domain.validateJsonDocument(text)
            kotlinx.serialization.json.Json.decodeFromString(serializer, text)
        }
        validate("data.json", com.self.phonetodo.model.TodoData.serializer())
        validate("rewards.json", com.self.phonetodo.model.RewardData.serializer())
        validate("thoughts.json", com.self.phonetodo.model.ThoughtData.serializer())
        validate("journals.json", com.self.phonetodo.model.JournalData.serializer())
        validate("meals/meals.json", com.self.phonetodo.model.MealData.serializer())
        validate("articles/articles.json", com.self.phonetodo.model.ArticleData.serializer())
    }

    private val cloud get() = (appRef as? com.self.toolbox.pluginapi.CloudOwner)?.cloud
    private val driveTodo get() = cloud?.active("todo") == true || cloud?.active("habits") == true
    override fun cloudScopes(app: Application, storage: com.self.toolbox.pluginapi.PluginStorageSandbox) = listOf(
        com.self.phonetodo.sync.TodoCloud(::stores, false), com.self.phonetodo.sync.TodoCloud(::stores, true),
        com.self.phonetodo.sync.MealCloud {
            onActivate(app)
            mealRepository
        },
        com.self.phonetodo.sync.DietGuideCloud {
            onActivate(app)
            dietGuideRepository
        },
        com.self.phonetodo.sync.ArticleCloud {
            onActivate(app)
            articleRepository
        },
    )
    private fun stores() = com.self.phonetodo.sync.TodoStores(requireTodoRepository(), journalRepository, thoughtRepository,
        rewardRepository)
    override val id: String = PLUGIN_ID
    override val displayName: String = "待办与规划"
    override val shortLabel: String = "待办"
    override val subtitle: String = "待办、规划、饮食、反思、思考与积分"
    override val icon = Icons.Rounded.CheckCircleOutline
    override val accentColor: Color = Color(0xFF227854)
    override val versionName: String = BuildConfig.VERSION_NAME
    override val order: Int = 20

    override val shortcuts: List<PluginShortcut> = listOf(
        PluginShortcut(
            id = "open_todo_today",
            shortLabel = "今日待办",
            longLabel = "查看今日待办与习惯",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "today",
            ),
        ),
        PluginShortcut(
            id = "open_todo_plans",
            shortLabel = "我的规划",
            longLabel = "查看个人规划与进度",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "plans",
            ),
        ),
        PluginShortcut(
            id = "open_todo_meals",
            shortLabel = "饮食记录",
            longLabel = "拍照记录三餐与查看分析",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "meals",
            ),
        ),
        PluginShortcut(
            id = "open_todo_thoughts",
            shortLabel = "我的思考",
            longLabel = "查看与记录主题思考",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "thoughts",
            ),
        ),
        PluginShortcut(
            id = "open_todo_journals",
            shortLabel = "每日反思",
            longLabel = "查看和填写每日反思",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "journals",
            ),
        ),
        PluginShortcut(
            id = "open_todo_rewards",
            shortLabel = "我的积分",
            longLabel = "查看积分、快捷加分与兑换",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "rewards",
            ),
        ),
    )

    override val actions: List<PluginAction> by lazy { createTodoPluginActions(this) }

    private val pluginScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Volatile
    private var appRef: Application? = null

    private val runtime = com.self.phonetodo.domain.TodoRuntimeGate()
    private val activatedFlag get() = runtime.activated
    private val enabledFlag get() = runtime.enabled

    override val isActivated: Boolean
        get() = runtime.active

    lateinit var settingsRepository: SettingsRepository
        private set
    lateinit var todoRepository: TodoRepository
        private set
    lateinit var rewardRepository: RewardRepository
        private set
    lateinit var thoughtRepository: ThoughtRepository
        private set
    lateinit var journalRepository: JournalRepository
        private set
    lateinit var mealRepository: MealRepository
        private set
    lateinit var articleRepository: ArticleRepository
    lateinit var dietGuideRepository: DietGuideRepository
        private set
    lateinit var usageRepository: UsageRepository
        private set
    lateinit var reminderScheduler: ReminderScheduler
        private set
    lateinit var unlockBannerController: UnlockBannerController
        private set

    private var reminderSyncJob: Job? = null
    private var lastReminderPullAt: Long? = null

    private var hasOverlayPermState by mutableStateOf(false)
    private var requestedTabState by mutableStateOf<MainTab?>(null)
    private var requestedOpenStatsState by mutableStateOf(false)
    private var requestedTodoIdState by mutableStateOf<String?>(null)
    private var requestedMealCaptureState by mutableStateOf<MealType?>(null)
    private var resumeTickState by mutableIntStateOf(0)

    internal fun requireTodoRepository(): TodoRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return todoRepository
    }

    internal fun requireRewardRepository(): RewardRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return rewardRepository
    }

    internal fun requireThoughtRepository(): ThoughtRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return thoughtRepository
    }

    internal fun requireJournalRepository(): JournalRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return journalRepository
    }

    internal fun requireUsageRepository(): UsageRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return usageRepository
    }

    internal fun requireSettingsRepository(): SettingsRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return settingsRepository
    }

    override fun onRegisterServices(app: Application, registry: ToolboxServiceRegistry) {
        appRef = app
        runtime.enable()
        // Zero-cost lazy registration: host system component stubs activate Todo ONLY when triggered
        registry.registerLazy(PhoneTodoRuntimeHost::class.java, id) {
            onActivate(app)
            this
        }
        registry.registerLazy(TodoReminderBroadcastHandler::class.java, id) {
            onActivate(app)
            ReminderBroadcastDelegate()
        }
        registry.registerLazy(TodoBootBroadcastHandler::class.java, id) {
            onActivate(app)
            TodoBootBroadcastDelegate()
        }
        registry.registerLazy(TodoStrongAlertDelegateFactory::class.java, id) {
            onActivate(app)
            object : TodoStrongAlertDelegateFactory {
                override fun create(): PluginActivityDelegate = StrongAlertActivityDelegate()
            }
        }
        registry.registerLazy(TodoBackgroundServiceDelegate::class.java, id) {
            onActivate(app)
            TodoBackgroundServiceController()
        }
        registry.registerLazy(TodoWidgetSnapshotProvider::class.java, id) {
            TodoWidgetDataProvider {
                onActivate(app)
                this
            }
        }
    }

    @Synchronized
    override fun onActivate(app: Application) {
        appRef = app
        if (activatedFlag || !enabledFlag) return
        NotificationHelper.ensureChannels(app)

        settingsRepository = SettingsRepository(app)
        rewardRepository = RewardRepository(app)
        todoRepository = TodoRepository(app, rewardRepository)
        thoughtRepository = ThoughtRepository(app)
        journalRepository = JournalRepository(app)
        mealRepository = MealRepository(app)
        articleRepository = ArticleRepository(app)
        dietGuideRepository = DietGuideRepository(app)
        usageRepository = UsageRepository(app)
        reminderScheduler = ReminderScheduler(app, todoRepository, journalRepository, settingsRepository, mealRepository) { runtime.active }
        unlockBannerController = UnlockBannerController(
            context = app,
            usageRepository = usageRepository,
            settingsRepository = settingsRepository,
        )

        todoRepository.onDataMutated = changed@{ _, triggerSync ->
            if (!runtime.active) return@changed
            reminderScheduler.syncAll(fireMissed = false)
            refreshWidgetAsync()
            if (triggerSync) cloud?.edited("todo", "habits")
        }
        rewardRepository.onDataMutated = changed@{ _, triggerSync ->
            if (!runtime.active) return@changed

            if (triggerSync) cloud?.edited("todo")
        }
        thoughtRepository.onDataMutated = changed@{ _, triggerSync ->
            if (!runtime.active) return@changed

            if (triggerSync) cloud?.edited("todo")
        }
        var lastKnownReflectionTime = journalRepository.data.value.reflectionReminderTime
        journalRepository.onDataMutated = changed@{ updatedJournal, triggerSync ->
            if (!runtime.active) return@changed
            val prevReflectionTime = lastKnownReflectionTime
            lastKnownReflectionTime = updatedJournal.reflectionReminderTime
            if (prevReflectionTime != updatedJournal.reflectionReminderTime) {
                settingsRepository.rearmReflectionIfFuture(prevReflectionTime, updatedJournal.reflectionReminderTime)
            }
            reminderScheduler.syncAll(fireMissed = false)

            if (triggerSync) cloud?.edited("habits")
        }
        mealRepository.onDataMutated = changed@{ record, triggerSync ->
            if (record != null) cloud?.edited("meals")
            if (!runtime.active) return@changed
            if (record != null) {
                NotificationHelper.cancelMealReminderNotification(app, record.resolvedMealType())
            }
            reminderScheduler.syncAll(fireMissed = false)
        }
        articleRepository.onDataMutated = changed@{ triggerSync ->
            if (!runtime.active) return@changed
            if (triggerSync) cloud?.edited("articles")
        }
        dietGuideRepository.onDataMutated = changed@{ triggerSync ->
            if (!runtime.active) return@changed
            if (triggerSync) cloud?.edited("diet")
        }


        usageRepository.refresh()
        runtime.activate()
        val legacyReflectionTime = settingsRepository.settings.value.reflectionReminderTime
        if (journalRepository.data.value.reflectionReminderUpdatedAt == 0L && legacyReflectionTime != null) {
            journalRepository.migrateLegacyReflectionReminder(legacyReflectionTime)
            lastKnownReflectionTime = journalRepository.data.value.reflectionReminderTime
            settingsRepository.update { it.copy(reflectionReminderTime = null) }
        }
        settingsRepository.updateFocus(rewardRepository)
        syncIfStale(minIntervalMs = 0L)
        settleYesterdayPhoneRewards(force = false)
    }

    @Synchronized
    override fun onEnabledChanged(app: Application, enabled: Boolean, registry: ToolboxServiceRegistry) {
        appRef = app
        if (enabled) {
            onRegisterServices(app, registry)
            onActivate(app)
            syncIfStale(minIntervalMs = 0L)
            if (settingsRepository.settings.value.keepAliveServiceEnabled) {
                HostComponentBridge.getOrNull()?.startTodoService(app)
            }
        } else {
            runtime.disable(cancelNetwork = {
                reminderSyncJob?.cancel()
                reminderSyncJob = null
            }, cancelReminders = {
                try {
                    val scheduler = if (::reminderScheduler.isInitialized) reminderScheduler else
                        ReminderScheduler(app, TodoRepository(app), JournalRepository(app), SettingsRepository(app), MealRepository(app)) { false }
                    scheduler.cancelAll()
                    NotificationHelper.cancelOwnedNotifications(app)
                    com.self.phonetodo.reminder.StrongAlertAudioController.stop()
                    com.self.phonetodo.reminder.StrongAlertOverlayController.dismiss()
                    if (::unlockBannerController.isInitialized) unlockBannerController.dismissAnimated()
                } finally {
                    try { HostComponentBridge.getOrNull()?.stopTodoService(app) } finally { registry.unregisterOwnedBy(id) }
                }
            })
        }
    }

    override fun onActivityResume(activity: ComponentActivity) {
        if (!activatedFlag || !enabledFlag) return
        hasOverlayPermState = XiaomiPermissionHelper.hasOverlayPermission(activity)
        resumeTickState++
        usageRepository.refresh()
        syncIfStale(minIntervalMs = 10_000L)
        settleYesterdayPhoneRewards(force = false)
        ensureMonitorServiceRunning(activity)
    }

    private fun ensureMonitorServiceRunning(activity: ComponentActivity) {
        if (!activatedFlag || !enabledFlag) return
        if (settingsRepository.settings.value.keepAliveServiceEnabled) {
            HostComponentBridge.getOrNull()?.startTodoService(activity)
        }
    }

    override fun handleIntent(app: Application, intent: Intent): Boolean {
        var matched = false
        val tabExtra = intent.getStringExtra(PhoneTodoComponentNames.EXTRA_OPEN_TAB)
            ?: intent.getStringExtra(LEGACY_EXTRA_OPEN_TAB)
        when (tabExtra) {
            "stats" -> {
                requestedOpenStatsState = true
                matched = true
            }
            "plans" -> {
                requestedTabState = MainTab.PLANS
                matched = true
            }
            "meals", "diet" -> {
                requestedTabState = MainTab.MEALS
                matched = true
            }
            "thoughts", "memos" -> {
                requestedTabState = MainTab.THOUGHTS
                matched = true
            }
            "reflections", "journals", "diary" -> {
                requestedTabState = MainTab.REFLECTIONS
                matched = true
            }
            "rewards" -> {
                requestedTabState = MainTab.REWARDS
                matched = true
            }
            "today", "todos" -> {
                requestedTabState = MainTab.TODOS
                matched = true
            }
        }
        val mealCaptureType = MealType.fromKey(
            intent.getStringExtra(PhoneTodoComponentNames.EXTRA_MEAL_CAPTURE_TYPE),
        )
        if (mealCaptureType != null) {
            requestedTabState = MainTab.MEALS
            requestedMealCaptureState = mealCaptureType
            matched = true
        }
        val todoId = intent.getStringExtra(PhoneTodoComponentNames.EXTRA_TODO_ID)
            ?: intent.getStringExtra(LEGACY_EXTRA_TODO_ID)
            ?: intent.getStringExtra(ReminderIntentConstants.EXTRA_TODO_ID)
        if (!todoId.isNullOrBlank()) {
            if (com.self.phonetodo.reminder.StrongAlertAudioController.isActiveFor(todoId)) {
                NotificationHelper.cancelTodoNotification(app, todoId)
            }
            requestedTodoIdState = todoId
            matched = true
        }
        if (intent.getStringExtra("toolbox_plugin") == id) {
            matched = true
        }
        if (matched) {
            onActivate(app)
        }
        return matched
    }

    // --- PhoneTodoRuntimeHost delegation ---

    override fun isTodoActive() = runtime.active

    override fun findActiveTodo(todoId: String): Todo? =
        if (runtime.active) todoRepository.data.value.activeTodos().firstOrNull { it.id == todoId } else null

    override fun toggleTodoDone(todoId: String) {
        if (runtime.active) todoRepository.toggleTodoDone(todoId)
    }

    override fun snoozeReminder(todoId: String, minutes: Long) {
        if (runtime.active) todoRepository.snoozeReminder(todoId, minutes)
    }

    override fun advanceReminderAfterFired(todoId: String, firedAt: Long): Todo? =
        if (runtime.active) todoRepository.advanceReminderAfterFired(todoId, firedAt) else null

    override fun syncReminders(fireMissed: Boolean) {
        if (!activatedFlag || !enabledFlag) return
        if (fireMissed) syncIfStale(minIntervalMs = 10_000L, onlyIfMissed = true)
        else reminderScheduler.syncAll(fireMissed = false)
    }

    override fun isKeepAliveServiceEnabled(): Boolean =
        activatedFlag && enabledFlag && settingsRepository.settings.value.keepAliveServiceEnabled

    override fun onScreenOff() {
        if (!activatedFlag || !enabledFlag) return
        usageRepository.recordScreenOff()
        unlockBannerController.dismissAnimated()
        refreshWidgetAsync()
    }

    override fun onPhoneUnlocked(nowMs: Long) {
        if (!activatedFlag || !enabledFlag) return
        usageRepository.recordUnlock(nowMs)
        unlockBannerController.onPhoneUnlocked(forcePreview = false)
        refreshWidgetAsync()
    }

    override fun ensureUsageActiveIfInteractive(interactiveAndUnlocked: Boolean) {
        if (activatedFlag && enabledFlag) {
            usageRepository.ensureActiveSessionIfInteractive(interactiveAndUnlocked)
        }
    }

    override fun onDailyAlarm() {
        if (!runtime.active) return
        settingsRepository.updateFocus(rewardRepository)
        // Fire due local daily reminders (reflection, habits, 3 meals) immediately & synchronously
        // while inside the alarm broadcast — never block on network I/O when screen is off!
        reminderScheduler.syncAll(fireMissed = true)
        if (driveTodo) syncIfStale(minIntervalMs = 10_000L)
    }

    override fun onPeriodicTick() {
        if (!activatedFlag || !enabledFlag) return
        usageRepository.refresh()
        syncReminders(fireMissed = true)
        settleYesterdayPhoneRewards(force = false)
    }

    fun settleYesterdayPhoneRewards(force: Boolean = false, nowMs: Long = System.currentTimeMillis()): Int {
        if (!activatedFlag || !enabledFlag) return 0
        settingsRepository.updateFocus(rewardRepository, nowMs)
        val overview = usageRepository.refresh(nowMs)
        val todayKey = PlannerEngine.todayDayKey(nowMs)
        val yesterdayKey = PlannerEngine.shiftDayKey(todayKey, -1L)
        val result = rewardRepository.settlePhoneUsageForDay(
            targetDayKey = yesterdayKey,
            unlocks = overview.yesterdayUnlocks,
            screenMillis = overview.yesterdayScreenMillis,
            force = force,
            nowMs = nowMs,
            hasData = overview.hasYesterdayData,
        )
        return result.totalPoints
    }

    override fun refreshUsageOverview(nowMs: Long): UsageOverview =
        if (runtime.active) usageRepository.refresh(nowMs) else UsageOverview()

    override fun activePendingTodos(): List<Todo> =
        if (runtime.active) todoRepository.data.value.activeTodos().filter { !it.done } else emptyList()

    @Synchronized
    private fun syncIfStale(minIntervalMs: Long, onlyIfMissed: Boolean = false) {
        if (!activatedFlag || !enabledFlag) return
        val now = System.currentTimeMillis()
        if (driveTodo && ReminderCalculator.needsPullBeforeMissedReminders(
                todoRepository.data.value.todos, now, lastReminderPullAt, minIntervalMs, onlyIfMissed)) {
            if (reminderSyncJob?.isActive == true) return
            lastReminderPullAt = now
            // Register upcoming local alarms immediately, even if Drive is offline or slow.
            reminderScheduler.syncAll(fireMissed = false)
            reminderSyncJob = pluginScope.launch {
                try { cloud?.sync() } finally { if (runtime.active) reminderScheduler.syncAll(fireMissed = true) }
            }
            return
        }
        reminderScheduler.syncAll(fireMissed = true)
    }

    fun refreshWidgetAsync() {
        val app = appRef ?: return
        pluginScope.launch {
            HostComponentBridge.getOrNull()?.updateTodoWidgets(app)
        }
    }

    @Composable
    override fun rememberSummary(): PluginSummary {
        if (!activatedFlag) return PluginSummary(statusText = subtitle)
        val data by todoRepository.data.collectAsState()
        val rewardData by rewardRepository.data.collectAsState()
        val nowMs = System.currentTimeMillis()
        val todayKey = PlannerEngine.todayDayKey(nowMs)
        val todayPending = remember(data, todayKey) {
            val active = data.activeTodos()
            val byId = active.associateBy { it.id }
            active.count { todo -> PlannerEngine.isTodayPendingTodo(todo, todayKey, byId) }
        }
        val activePlansCount = remember(data) {
            data.activePlans().count { it.parentId == null && it.status != PlanStatus.ARCHIVED && !it.isCompleted() }
        }
        val balance = remember(rewardData) { rewardData.availableBalance() }
        val statusText = when {
            todayPending > 0 -> "今日 $todayPending 项待办 · 可用 $balance 积分"
            activePlansCount > 0 -> "今日待办已清零 · 可用 $balance 积分"
            else -> "可用 $balance 积分 · 轻松状态"
        }
        return PluginSummary(
            statusText = statusText,
            badgeCount = todayPending,
            hasAlertDot = false,
        )
    }

    @Composable
    override fun Content(host: ToolboxHostContext, activity: ComponentActivity) {
        onActivate(activity.application)

        val notifPermLauncher = rememberLauncherForActivityResult(
            contract = ActivityResultContracts.RequestPermission(),
        ) {
            if (enabledFlag) ensureMonitorServiceRunning(activity)
        }

        LaunchedEffect(Unit) {
            hasOverlayPermState = XiaomiPermissionHelper.hasOverlayPermission(activity)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !XiaomiPermissionHelper.hasNotificationPermission(activity)
            ) {
                notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (enabledFlag) {
                ensureMonitorServiceRunning(activity)
            }
        }

        val hostTheme by host.themeMode.collectAsState()
        val mappedTheme = remember(hostTheme) {
            when (hostTheme) {
                ToolboxThemeMode.SYSTEM -> ThemeMode.SYSTEM
                ToolboxThemeMode.LIGHT -> ThemeMode.LIGHT
                ToolboxThemeMode.DARK -> ThemeMode.DARK
                ToolboxThemeMode.AMOLED -> ThemeMode.AMOLED
            }
        }

        PhoneToDoTheme(themeMode = mappedTheme) {
            TodoPluginRoot(
                plugin = this,
                host = host,
                activity = activity,
                hasOverlayPermission = hasOverlayPermState,
                resumeTick = resumeTickState,
                requestedTab = requestedTabState,
                onRequestedTabConsumed = { requestedTabState = null },
                requestedOpenStats = requestedOpenStatsState,
                onRequestedOpenStatsConsumed = { requestedOpenStatsState = false },
                requestedTodoId = requestedTodoIdState,
                onRequestedTodoIdConsumed = { requestedTodoIdState = null },
                requestedMealCapture = requestedMealCaptureState,
                onRequestedMealCaptureConsumed = { requestedMealCaptureState = null },
            )
        }
    }

    companion object {
        const val PLUGIN_ID = "todo"
        private const val LEGACY_EXTRA_OPEN_TAB = "extra_open_tab"
        private const val LEGACY_EXTRA_TODO_ID = "todoId"
    }
}

@Composable
private fun TodoPluginRoot(
    plugin: TodoPlugin,
    host: ToolboxHostContext,
    activity: ComponentActivity,
    hasOverlayPermission: Boolean,
    resumeTick: Int,
    requestedTab: MainTab?,
    onRequestedTabConsumed: () -> Unit,
    requestedOpenStats: Boolean,
    onRequestedOpenStatsConsumed: () -> Unit,
    requestedTodoId: String?,
    onRequestedTodoIdConsumed: () -> Unit,
    requestedMealCapture: MealType?,
    onRequestedMealCaptureConsumed: () -> Unit,
) {
    val todoData by plugin.todoRepository.data.collectAsState()
    val rewardData by plugin.rewardRepository.data.collectAsState()
    val thoughtData by plugin.thoughtRepository.data.collectAsState()
    val drive = (host.application as? com.self.toolbox.pluginapi.CloudOwner)?.cloud
    val mealData by plugin.mealRepository.data.collectAsState()
    val articleData by plugin.articleRepository.data.collectAsState()
    val dietGuideData by plugin.dietGuideRepository.data.collectAsState()
    val recoveryNotice by plugin.todoRepository.recoveryNotice.collectAsState()
    val usageOverview by plugin.usageRepository.overview.collectAsState()
    val settings by plugin.settingsRepository.settings.collectAsState()
    var isMealSyncing by remember { mutableStateOf(false) }
    val isMonitorRunning = HostComponentBridge.getOrNull()?.todoServiceRunning?.collectAsState()?.value ?: false
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current

    val view = LocalView.current
    val editorFlushRegistry = remember { EditorDraftFlushRegistry() }
    var currentTab by remember { mutableStateOf(MainTab.TODOS) }
    var todoRange by rememberSaveable { mutableIntStateOf(0) }
    var todoPagerProgress by remember { mutableFloatStateOf(todoRange.toFloat()) }
    var mealsActiveTab by rememberSaveable { mutableIntStateOf(0) }
    var mealsPagerProgress by remember { mutableFloatStateOf(mealsActiveTab.toFloat()) }
    var thoughtSubTab by rememberSaveable { mutableIntStateOf(0) }
    var thoughtPagerProgress by remember { mutableFloatStateOf(thoughtSubTab.toFloat()) }
    var articleReaderOpen by remember { mutableStateOf(false) }
    var selectedMealDate by rememberSaveable { mutableStateOf(PlannerEngine.todayDayKey()) }
    var lastObservedMealToday by remember { mutableStateOf(PlannerEngine.todayDayKey()) }
    var pendingCaptureMealKey by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingCaptureFilePath by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingCaptureDateKey by rememberSaveable { mutableStateOf<String?>(null) }
    var reflectionResetTodayTick by remember { mutableIntStateOf(0) }
    var measuredDockHeightDp by remember { mutableStateOf(80.dp) }
    val reflectionDrafts = remember { mutableStateMapOf<String, String>() }
    var overlayPage by remember { mutableStateOf(OverlayPage.NONE) }
    var lastOverlayPage by remember { mutableStateOf(OverlayPage.SETTINGS) }
    var pendingRuleCreateKind by remember { mutableStateOf<RewardTriggerKind?>(null) }
    if (overlayPage != OverlayPage.NONE) {
        lastOverlayPage = overlayPage
    }
    var nowMillis by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var actionBanner by remember { mutableStateOf<ActionBannerState?>(null) }

    var showTodoEditor by remember { mutableStateOf(false) }
    var editingTodo by remember { mutableStateOf<Todo?>(null) }
    var returnToParentTodoId by remember { mutableStateOf<String?>(null) }
    var todoEditorDefaultPlanId by remember { mutableStateOf<String?>(null) }
    var reschedulingTodo by remember { mutableStateOf<Todo?>(null) }

    var showThoughtEditor by remember { mutableStateOf(false) }
    var editingThought by remember { mutableStateOf<Thought?>(null) }

    var showRewardEditor by remember { mutableStateOf(false) }
    var editingRewardItem by remember { mutableStateOf<RewardItem?>(null) }

    var selectedPlanCategoryId by rememberSaveable { mutableStateOf<String?>(null) }
    var editingPlanDraft by remember { mutableStateOf<Plan?>(null) }
    var pendingDeletePlan by remember { mutableStateOf<Plan?>(null) }

    var showMealSettingsSheet by remember { mutableStateOf(false) }
    var showDietRecipeSheet by remember { mutableStateOf(false) }
    var editingDietRecipe by remember { mutableStateOf<DietRecipe?>(null) }
    var showDietItemSheet by remember { mutableStateOf(false) }
    var editingDietItem by remember { mutableStateOf<DietItem?>(null) }
    var defaultDietItemKind by remember { mutableStateOf("ingredient") }
    var showBotCommandSheet by remember { mutableStateOf(false) }

    var activeViewedDay by remember { mutableStateOf(PlannerEngine.todayDayKey()) }

    val todayKey = remember(nowMillis) { PlannerEngine.todayDayKey(nowMillis) }
    val yesterdayKey = remember(todayKey) { PlannerEngine.shiftDayKey(todayKey, -1L) }

    fun handleSendPlanToToday(plan: Plan) {
        val now = System.currentTimeMillis()
        val res = plugin.todoRepository.sendPlanToTodayTodo(
            planId = plan.id,
            todayKey = PlannerEngine.todayDayKey(now),
            timeZone = settings.defaultTimeZone, nowMs = now,
        )
        val msg = when {
            res.alreadyExists -> "今日待办中已有此项"
            res.todo != null -> "已发到今日待办（普通提醒 · ${res.reminderSummary ?: "19:00"}）"
            else -> "操作失败"
        }
        Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
    }

    fun openStatsOverlay() {
        plugin.usageRepository.refresh()
        overlayPage = OverlayPage.STATS
    }

    fun handleToggleTodo(id: String) {
        val result = plugin.todoRepository.toggleTodoDone(id) ?: return
        if (!result.previous.done) actionBanner = ActionBannerState(
            id = System.nanoTime(), message = "已完成「${result.previous.text.take(20)}」", actionLabel = "撤销",
            onAction = { plugin.todoRepository.undoTodoToggle(result) },
        )
    }
    fun handleToggleHabit(id: String, day: String) { plugin.todoRepository.toggleHabitCheck(id, day) }
    fun addCustomEntry(title: String, pts: Int, detail: String) {
        plugin.rewardRepository.addCustomBonus(title, pts, detail, todayKey).onSuccess { entry ->
            val sign = if (pts > 0) "+" else ""
            actionBanner = ActionBannerState(
                id = System.nanoTime(),
                message = "已记录「$title」$sign$pts 分",
                actionLabel = "撤销",
                onAction = { plugin.rewardRepository.revokeEntry(entry.id) },
            )
        }.onFailure { err ->
            Toast.makeText(activity, err.message ?: "记录失败", Toast.LENGTH_SHORT).show()
        }
    }

    fun triggerManualRule(rule: RewardRule) {
        plugin.rewardRepository.triggerManualRule(rule.id, todayKey).onSuccess { entry ->
            val sign = if (entry.pointsDelta > 0) "+" else ""
            actionBanner = ActionBannerState(
                id = System.nanoTime(),
                message = "「${rule.name}」$sign${entry.pointsDelta} 分",
                actionLabel = "撤销",
                onAction = { plugin.rewardRepository.revokeEntry(entry.id) },
            )
        }.onFailure { err ->
            Toast.makeText(activity, err.message ?: "暂时无法记分", Toast.LENGTH_SHORT).show()
        }
    }

    fun setReflectionTime(time: String?) {
        val previous = plugin.journalRepository.data.value.reflectionReminderTime
        plugin.journalRepository.setReflectionReminder(time)
        plugin.settingsRepository.rearmReflectionIfFuture(previous, plugin.journalRepository.data.value.reflectionReminderTime)
        plugin.reminderScheduler.syncAll(fireMissed = true)
    }

    fun setMealReminderTime(mealType: MealType, time: String?) {
        plugin.settingsRepository.setMealReminder(mealType, time)
        plugin.reminderScheduler.syncAll(fireMissed = false)
    }

    fun resolveMealCapturedAt(targetDateKey: String): Long {
        val now = System.currentTimeMillis()
        val today = PlannerEngine.todayDayKey(now)
        if (targetDateKey == today) return now
        val parsed = runCatching { java.time.LocalDate.parse(targetDateKey) }.getOrNull() ?: return now
        val zone = ZoneId.systemDefault()
        val nowTime = Instant.ofEpochMilli(now).atZone(zone).toLocalTime()
        return parsed.atTime(nowTime).atZone(zone).toInstant().toEpochMilli()
    }

    fun saveMealCapture(
        type: MealType,
        targetDate: String,
        fallbackError: String,
        onSavedCleanup: (() -> Unit)? = null,
        compress: () -> Result<ByteArray>,
    ) {
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                compress().mapCatching { bytes ->
                    plugin.mealRepository.addCapturedMeal(
                        mealType = type,
                        jpegBytes = bytes,
                        capturedAt = resolveMealCapturedAt(targetDate),
                    )
                }
            }
            result.onSuccess {
                onSavedCleanup?.invoke()
                Toast.makeText(activity, "已本地保存${type.label}记录", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                Toast.makeText(activity, err.message ?: fallbackError, Toast.LENGTH_SHORT).show()
            }
        }
    }

    val mealCameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        val path = pendingCaptureFilePath
        val type = MealType.fromKey(pendingCaptureMealKey) ?: MealType.SNACK
        val targetDate = pendingCaptureDateKey ?: todayKey
        pendingCaptureFilePath = null
        pendingCaptureMealKey = null
        pendingCaptureDateKey = null
        val file = path?.let(::File)
        if (success && file != null && file.isFile) {
            saveMealCapture(
                type = type,
                targetDate = targetDate,
                fallbackError = "处理照片失败",
                onSavedCleanup = { runCatching { file.delete() } },
            ) {
                MealImageProcessor.compressFile(file)
            }
        } else {
            file?.let { runCatching { it.delete() } }
        }
    }

    val mealGalleryLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent(),
    ) { uri ->
        val type = MealType.fromKey(pendingCaptureMealKey) ?: MealType.SNACK
        val targetDate = pendingCaptureDateKey ?: todayKey
        pendingCaptureMealKey = null
        pendingCaptureDateKey = null
        if (uri != null) {
            saveMealCapture(type, targetDate, "读取相册照片失败") {
                MealImageProcessor.compressUri(activity, uri)
            }
        }
    }

    fun launchMealCamera(mealType: MealType, targetDateKey: String = selectedMealDate) {
        val dir = File(activity.cacheDir, "camera").apply { mkdirs() }
        val file = File(dir, "meal_${mealType.key}_${System.currentTimeMillis()}.jpg")
        val uriResult = runCatching {
            FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
        }
        val uri = uriResult.getOrNull()
        if (uri == null) {
            Toast.makeText(activity, "无法初始化相机缓存路径，请改用相册选择", Toast.LENGTH_SHORT).show()
            return
        }
        pendingCaptureMealKey = mealType.key
        pendingCaptureFilePath = file.absolutePath
        pendingCaptureDateKey = targetDateKey
        runCatching {
            mealCameraLauncher.launch(uri)
        }.onFailure {
            pendingCaptureMealKey = null
            pendingCaptureFilePath = null
            pendingCaptureDateKey = null
            runCatching { file.delete() }
            Toast.makeText(activity, "无法打开系统相机，请改用相册选择", Toast.LENGTH_SHORT).show()
        }
    }

    fun launchMealGallery(mealType: MealType, targetDateKey: String = selectedMealDate) {
        pendingCaptureMealKey = mealType.key
        pendingCaptureDateKey = targetDateKey
        runCatching {
            mealGalleryLauncher.launch("image/*")
        }.onFailure {
            pendingCaptureMealKey = null
            pendingCaptureDateKey = null
            Toast.makeText(activity, "无法打开系统相册", Toast.LENGTH_SHORT).show()
        }
    }


    LaunchedEffect(todayKey) {
        if (selectedMealDate == lastObservedMealToday || selectedMealDate > todayKey) {
            selectedMealDate = todayKey
        }
        lastObservedMealToday = todayKey
    }
    LaunchedEffect(resumeTick) {
        nowMillis = System.currentTimeMillis()
    }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000L)
            nowMillis = System.currentTimeMillis()
        }
    }

    LaunchedEffect(actionBanner?.id) {
        if (actionBanner != null) {
            delay(5_000L)
            actionBanner = null
        }
    }

    fun flushAndDismissEditors(keepTodoId: String? = null) {
        val keepActiveTodo = keepTodoId != null && showTodoEditor && editingTodo?.id == keepTodoId
        // Strict invariant: every flushed editor is immediately dismissed/unmounted below;
        // any editor intentionally kept mounted (keepActiveTodo) is excluded from flushing.
        editorFlushRegistry.flushAll(excludeKey = if (keepActiveTodo) keepTodoId else null)
        showThoughtEditor = false
        editingThought = null
        showRewardEditor = false
        editingRewardItem = null
        editingPlanDraft = null
        pendingDeletePlan = null
        showMealSettingsSheet = false
        showDietRecipeSheet = false
        showDietItemSheet = false
        showBotCommandSheet = false
        reschedulingTodo = null
        if (!keepActiveTodo) {
            showTodoEditor = false
            editingTodo = null
            returnToParentTodoId = null
        }
    }

    LaunchedEffect(requestedTab) {
        if (requestedTab != null) {
            flushAndDismissEditors()
            currentTab = requestedTab
            if (requestedTab == MainTab.THOUGHTS) thoughtSubTab = 0
            overlayPage = OverlayPage.NONE
            if (requestedTab == MainTab.TODOS) {
                todoRange = 0
            } else if (requestedTab == MainTab.REFLECTIONS) {
                reflectionResetTodayTick++
            }
            onRequestedTabConsumed()
        }
    }

    LaunchedEffect(requestedMealCapture) {
        if (requestedMealCapture != null) {
            flushAndDismissEditors()
            currentTab = MainTab.MEALS
            overlayPage = OverlayPage.NONE
            selectedMealDate = todayKey
            val targetType = requestedMealCapture
            onRequestedMealCaptureConsumed()
            launchMealCamera(targetType, todayKey)
        }
    }

    LaunchedEffect(requestedOpenStats) {
        if (requestedOpenStats) {
            flushAndDismissEditors()
            openStatsOverlay()
            onRequestedOpenStatsConsumed()
        }
    }

    LaunchedEffect(requestedTodoId, todoData) {
        if (requestedTodoId != null) {
            val alreadyEditingTarget = showTodoEditor && editingTodo?.id == requestedTodoId
            flushAndDismissEditors(keepTodoId = if (alreadyEditingTarget) requestedTodoId else null)
            val latestTodos = plugin.todoRepository.data.value.activeTodos()
            val target = latestTodos.firstOrNull { it.id == requestedTodoId }
                ?: todoData.activeTodos().firstOrNull { it.id == requestedTodoId }
            currentTab = MainTab.TODOS
            overlayPage = OverlayPage.NONE
            if (!alreadyEditingTarget && target != null) {
                editingTodo = target
                todoEditorDefaultPlanId = target.planId
                showTodoEditor = true
            }
            onRequestedTodoIdConsumed()
        }
    }

    LaunchedEffect(recoveryNotice) {
        val msg = recoveryNotice
        if (!msg.isNullOrBlank()) {
            Toast.makeText(activity, msg, Toast.LENGTH_LONG).show()
            plugin.todoRepository.consumeRecoveryNotice()
        }
    }

    val anyEditorOpen = showTodoEditor || showThoughtEditor || showRewardEditor || showMealSettingsSheet || showDietRecipeSheet || showDietItemSheet || showBotCommandSheet || editingPlanDraft != null
    BackHandler(enabled = overlayPage == OverlayPage.NONE && !anyEditorOpen && currentTab != MainTab.TODOS) {
        currentTab = MainTab.TODOS
    }

    val currentLocalDate = remember(nowMillis) {
        Instant.ofEpochMilli(nowMillis).atZone(ZoneId.systemDefault()).toLocalDate()
    }
    val todayFormatted = remember(currentLocalDate) {
        val wd = when (currentLocalDate.dayOfWeek) {
            DayOfWeek.MONDAY -> "星期一"
            DayOfWeek.TUESDAY -> "星期二"
            DayOfWeek.WEDNESDAY -> "星期三"
            DayOfWeek.THURSDAY -> "星期四"
            DayOfWeek.FRIDAY -> "星期五"
            DayOfWeek.SATURDAY -> "星期六"
            DayOfWeek.SUNDAY -> "星期日"
        }
        "${currentLocalDate.monthValue}月${currentLocalDate.dayOfMonth}日  $wd"
    }

    val activePlans = remember(todoData) { todoData.activePlans() }
    val activePlanCount = remember(activePlans) {
        activePlans.count { it.parentId == null && it.status != PlanStatus.ARCHIVED && !it.isCompleted() }
    }
    val activeThoughts = remember(thoughtData) { thoughtData.activeThoughts() }
    val activeArticles = remember(articleData) { articleData.activeArticles() }
    val activeBotCommands = remember(articleData) { articleData.activeCommands() }
    val pendingBotCommandCount = remember(activeBotCommands) { activeBotCommands.count { it.status == "pending" } }

    val overlayVisible = overlayPage != OverlayPage.NONE
    val mainScale by animateFloatAsState(
        targetValue = if (overlayVisible) 0.955f else 1f,
        animationSpec = TodoMotion.SpringSmooth,
        label = "todoMainScale",
    )
    val scrimAlpha by animateFloatAsState(
        targetValue = if (overlayVisible) 0.24f else 0f,
        animationSpec = tween(220),
        label = "todoScrimAlpha",
    )

    CompositionLocalProvider(LocalEditorDraftFlushRegistry provides editorFlushRegistry) {
    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background,
        contentColor = MaterialTheme.colorScheme.onBackground,
    ) {
    Box(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = mainScale
                    scaleY = mainScale
                }
                .statusBarsPadding(),
        ) {
            val activeTodosForBar = remember(todoData) { todoData.activeTodos() }
            val todosByIdForBar = remember(activeTodosForBar) { activeTodosForBar.associateBy { it.id } }
            val todayPendingCount = remember(activeTodosForBar, todayKey, todosByIdForBar) {
                activeTodosForBar.count { !it.done && PlannerEngine.todoRangeIndex(it, todayKey, todosByIdForBar) == 0 }
            }
            val futurePendingCount = remember(activeTodosForBar, todayKey, todosByIdForBar) {
                activeTodosForBar.count { !it.done && PlannerEngine.todoRangeIndex(it, todayKey, todosByIdForBar) != 0 }
            }
            val thisWeekDays = remember(todayKey) { PlannerEngine.daysOfWeek(PlannerEngine.weekKeyOfDay(todayKey)) }
            val thisWeekCount = remember(activeTodosForBar, thisWeekDays, todosByIdForBar) {
                val weekSet = thisWeekDays.toSet()
                activeTodosForBar.count { task ->
                    if (task.done) return@count false
                    val direct = PlannerEngine.effectiveTodoDay(task, todosByIdForBar)
                    direct != null && direct in weekSet
                }
            }
            val menuTotalCount = remember(dietGuideData) {
                dietGuideData.activeRecipes().size + dietGuideData.activeIngredients().size + dietGuideData.activeSeasonings().size
            }
            val minefieldTotalCount = remember(dietGuideData) { dietGuideData.activeMinefields().size }
            val selectedDayMealCount = remember(mealData, selectedMealDate) { mealData.recordsForDate(selectedMealDate).size }
            val rootThemesForBar = remember(activePlans) { activePlans.filter { it.parentId == null && it.status != PlanStatus.ARCHIVED } }
            val leafPlanCount = remember(activePlans) { activePlans.count { it.parentId != null && it.status != PlanStatus.ARCHIVED } }
            val rewardBalance = remember(rewardData) { rewardData.activeLedger().sumOf { it.pointsDelta } }

            val colors = MaterialTheme.colorScheme
            val studio = MaterialTheme.studioColors
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                // Left: compact plugin switcher trigger
                Box {
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = studio.surfaceSubtle,
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                        modifier = Modifier
                            .size(34.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(role = Role.Button) {
                                TodoHaptics.tap(view)
                                host.openPluginSwitcher()
                            },
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.Menu,
                                contentDescription = "切换插件",
                                tint = colors.onSurfaceVariant,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                    LocalToolboxPluginMenu.current.invoke()
                }

                // Center: merged per-tab segmented bar or compact title + quick actions (Plan B)
                when (currentTab) {
                    MainTab.TODOS -> {
                        StudioSlidingSegmentedBar(
                            progress = todoPagerProgress,
                            tabs = listOf(
                                "今日" to todayPendingCount,
                                "周任务" to thisWeekCount,
                                "未来" to futurePendingCount,
                            ),
                            onSelectTab = { idx ->
                                TodoHaptics.tick(view)
                                todoRange = idx
                            },
                            compact = true,
                            modifier = Modifier.weight(1f),
                        )
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = colors.primary,
                            contentColor = colors.onPrimary,
                            modifier = Modifier
                                .size(34.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    TodoHaptics.confirm(view)
                                    returnToParentTodoId = null
                                    editingTodo = null
                                    todoEditorDefaultPlanId = null
                                    showTodoEditor = true
                                },
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(Icons.Rounded.Add, contentDescription = "新建待办", modifier = Modifier.size(18.dp))
                            }
                        }
                    }

                    MainTab.PLANS -> {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = "演化树",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = colors.onBackground,
                                maxLines = 1,
                            )
                            Text(
                                text = "${leafPlanCount}项",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.onSurfaceVariant,
                                maxLines = 1,
                            )
                            Spacer(Modifier.weight(1f))
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = studio.surfaceSubtle,
                                border = BorderStroke(0.5.dp, colors.outlineVariant),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .clickable {
                                        TodoHaptics.tick(view)
                                        editingPlanDraft = Plan(id = "", title = "", parentId = null, color = "pine")
                                    },
                            ) {
                                Text(
                                    text = "+主题",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.Medium,
                                    color = studio.terracotta,
                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                )
                            }
                            if (rootThemesForBar.isNotEmpty()) {
                                val targetParent = selectedPlanCategoryId?.takeIf { id ->
                                    activePlans.any { it.id == id && it.status != PlanStatus.ARCHIVED }
                                } ?: rootThemesForBar.first().id
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = colors.primary,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .clickable {
                                            TodoHaptics.confirm(view)
                                            editingPlanDraft = Plan(id = "", title = "", parentId = targetParent, stage = "now")
                                        },
                                ) {
                                    Text(
                                        text = "+规划",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.onPrimary,
                                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                    )
                                }
                            }
                        }
                    }

                    MainTab.MEALS -> {
                        StudioSlidingSegmentedBar(
                            progress = mealsPagerProgress,
                            tabs = listOf(
                                "记录" to selectedDayMealCount,
                                "菜单" to menuTotalCount,
                                "雷区" to minefieldTotalCount,
                            ),
                            onSelectTab = { idx ->
                                TodoHaptics.tick(view)
                                mealsActiveTab = idx
                            },
                            compact = true,
                            modifier = Modifier.weight(1f),
                        )
                    }

                    MainTab.THOUGHTS -> {
                        StudioSlidingSegmentedBar(
                            progress = thoughtPagerProgress,
                            tabs = listOf(
                                "思考" to activeThoughts.size,
                                "文章" to activeArticles.size,
                            ),
                            onSelectTab = { idx ->
                                TodoHaptics.tick(view)
                                thoughtSubTab = idx
                            },
                            compact = true,
                            modifier = Modifier.weight(1f),
                        )
                    }

                    MainTab.REFLECTIONS -> {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = "反思",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = colors.onBackground,
                                maxLines = 1,
                            )
                            Text(
                                text = todayFormatted,
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        IconButton(
                            onClick = { TodoHaptics.tap(view); openStatsOverlay() },
                            modifier = Modifier.size(34.dp),
                        ) {
                            Icon(Icons.Rounded.BarChart, contentDescription = "用机节律统计", tint = colors.onSurfaceVariant, modifier = Modifier.size(19.dp))
                        }
                    }

                    MainTab.REWARDS -> {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = "积分",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = colors.onBackground,
                                maxLines = 1,
                            )
                            Text(
                                text = "余额 $rewardBalance 分",
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.onSurfaceVariant,
                                maxLines = 1,
                            )
                        }
                        IconButton(
                            onClick = { TodoHaptics.tap(view); openStatsOverlay() },
                            modifier = Modifier.size(34.dp),
                        ) {
                            Icon(Icons.Rounded.BarChart, contentDescription = "用机节律统计", tint = colors.onSurfaceVariant, modifier = Modifier.size(19.dp))
                        }
                    }
                }

                // Right: compact settings button
                IconButton(
                    onClick = {
                        TodoHaptics.tap(view)
                        overlayPage = OverlayPage.SETTINGS
                    },
                    modifier = Modifier.size(34.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Tune,
                        contentDescription = "插件设置",
                        tint = colors.onSurfaceVariant,
                        modifier = Modifier.size(19.dp),
                    )
                }
            }

            val pageBottomPadding = measuredDockHeightDp + 16.dp
            Box(modifier = Modifier.weight(1f)) {
                Crossfade(
                    targetState = currentTab,
                    animationSpec = tween(160),
                    label = "mainTabCrossfade",
                ) { tab ->
                    when (tab) {
                        MainTab.TODOS -> TodoScreen(
                            data = todoData,
                            rewardData = rewardData,
                            settings = settings,
                            today = todayKey,
                            range = todoRange,
                            onRangeChange = { todoRange = it },
                            onPagerProgress = { todoPagerProgress = it },
                            bottomPadding = pageBottomPadding,
                            edit = { editingTodo = it; returnToParentTodoId = null; showTodoEditor = true },
                            toggle = ::handleToggleTodo,
                            reschedule = { reschedulingTodo = it },
                            postponeIds = { ids ->
                                val count = plugin.todoRepository.batchSetPlan(ids, PlanScope.DAY, todayKey)
                                if (count > 0) Toast.makeText(activity, "已顺延 $count 项到今日", Toast.LENGTH_SHORT).show()
                            },
                            deleteTodo = { target ->
                                val deleted = plugin.todoRepository.deleteTodo(target.id)
                                if (deleted != null) {
                                    val label = deleted.previous.text.take(14) + if (deleted.previous.text.length > 14) "…" else ""
                                    actionBanner = ActionBannerState(
                                        id = System.nanoTime(),
                                        message = "已删除「$label」",
                                        actionLabel = "撤销",
                                        onAction = { plugin.todoRepository.undoTodoChange(deleted) },
                                    )
                                }
                            },
                            manageHabits = { overlayPage = OverlayPage.HABITS },
                            checkHabit = ::handleToggleHabit,
                            updateHabitReminder = { habit, nextTime ->
                                plugin.todoRepository.updateHabit(habit.copy(reminderTime = nextTime))
                            },
                            toggleFocus = { stoppedSeconds ->
                                val now = System.currentTimeMillis()
                                val wasRunning = settings.focusTracker.runningStartedAt != null
                                plugin.settingsRepository.updateFocus(plugin.rewardRepository, now) {
                                    if (it.runningStartedAt == null) it.copy(runningStartedAt = now)
                                    else com.self.phonetodo.domain.FocusClock.stop(it, now)
                                }
                                plugin.reminderScheduler.syncAll()
                                if (wasRunning && stoppedSeconds != null && stoppedSeconds < 60L) {
                                    Toast.makeText(
                                        activity,
                                        "本次专注 ${stoppedSeconds} 秒（累计满 1 分钟才计入明日积分）",
                                        Toast.LENGTH_SHORT,
                                    ).show()
                                }
                            },
                            setRate = { rate ->
                                plugin.settingsRepository.updateFocus(plugin.rewardRepository) { it.copy(pointsPerMinute = rate) }
                            },
                            onAddCustomEntry = ::addCustomEntry,
                            onTriggerManualRule = ::triggerManualRule,
                            onOpenRewards = { currentTab = MainTab.REWARDS },
                            selectDay = { activeViewedDay = it },
                            onAddTodo = {
                                returnToParentTodoId = null
                                editingTodo = null
                                todoEditorDefaultPlanId = null
                                showTodoEditor = true
                            },
                            onAddTodoForDay = { dayKey ->
                                activeViewedDay = dayKey
                                returnToParentTodoId = null
                                editingTodo = null
                                todoEditorDefaultPlanId = null
                                showTodoEditor = true
                            },
                        )

                        MainTab.PLANS -> PlanScreen(
                            repository = plugin.todoRepository,
                            expandSubplansByDefault = settings.plansExpandSubplansByDefault,
                            openCreateTrigger = 0,
                            bottomPadding = pageBottomPadding,
                            selectedCategoryId = selectedPlanCategoryId,
                            onSelectCategory = { selectedPlanCategoryId = it },
                            onOpenPlanEditor = { editingPlanDraft = it },
                            onRequestDeletePlan = { pendingDeletePlan = it },
                            send = ::handleSendPlanToToday,
                        )

                        MainTab.MEALS -> MealsScreenContent(
                            mealData = mealData,
                            dietGuideData = dietGuideData,
                            activeTab = mealsActiveTab,
                            onActiveTabChange = { mealsActiveTab = it },
                            onPagerProgress = { mealsPagerProgress = it },
                            settings = settings,
                            todayKey = todayKey,
                            selectedDateKey = selectedMealDate,
                            onSelectDateKey = { selectedMealDate = it },
                            isSyncing = isMealSyncing,
                            bottomPadding = pageBottomPadding,
                            resolveImageFile = { plugin.mealRepository.imageFileFor(it) },
                            onCaptureCamera = { mealType -> launchMealCamera(mealType, selectedMealDate) },
                            onPickGallery = { mealType -> launchMealGallery(mealType, selectedMealDate) },
                            onUpdateNote = { mealId, note ->
                                plugin.mealRepository.updateNote(mealId, note)
                            },
                            onDeleteMeal = { mealId ->
                                plugin.mealRepository.deleteMeal(mealId)
                            },
                            onSetMealReminder = ::setMealReminderTime,
                            onOpenSettings = { showMealSettingsSheet = true },
                            onSyncNow = {
                                if (drive?.active("meals") != true) host.openToolboxSettings()
                                else if (!isMealSyncing) scope.launch {
                                    isMealSyncing = true
                                    try { drive.sync() } finally { isMealSyncing = false }
                                }
                            },
                            onCopyDietMenu = { text ->
                                val clipboard = activity.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                clipboard.setPrimaryClip(android.content.ClipData.newPlainText("安全饮食菜单", text))
                                Toast.makeText(activity, "已复制安全菜单与忌口清单", Toast.LENGTH_SHORT).show()
                            },
                            onQuickAddMinefield = { name, reaction, severity ->
                                plugin.dietGuideRepository.saveItem(
                                    kind = "minefield",
                                    name = name,
                                    safety = "avoid",
                                    severity = severity,
                                    reaction = reaction,
                                )
                                Toast.makeText(activity, "已记录雷区「$name」", Toast.LENGTH_SHORT).show()
                            },
                            onOpenDietRecipeEditor = { target ->
                                editingDietRecipe = target
                                showDietRecipeSheet = true
                            },
                            onOpenDietItemEditor = { target, kind ->
                                editingDietItem = target
                                defaultDietItemKind = kind
                                showDietItemSheet = true
                            },
                        )

                        MainTab.REFLECTIONS -> com.self.phonetodo.ui.journal.ReflectionsScreen(
                            repository = plugin.journalRepository,
                            rewards = plugin.rewardRepository,
                            todayKey = todayKey,
                            resetTodayTick = reflectionResetTodayTick,
                            bottomPadding = pageBottomPadding,
                            drafts = reflectionDrafts,
                            setTime = ::setReflectionTime,
                        )

                        MainTab.THOUGHTS -> {
                            val clampedThoughtTab = thoughtSubTab.coerceIn(0, 1)
                            val thoughtPagerState = rememberPagerState(initialPage = clampedThoughtTab, pageCount = { 2 })
                            val latestThoughtTab by rememberUpdatedState(clampedThoughtTab)
                            LaunchedEffect(thoughtPagerState) {
                                snapshotFlow {
                                    (thoughtPagerState.currentPage + thoughtPagerState.currentPageOffsetFraction).coerceIn(0f, 1f)
                                }.collect { p -> thoughtPagerProgress = p }
                            }
                            LaunchedEffect(thoughtPagerState) {
                                snapshotFlow { thoughtPagerState.settledPage }
                                    .distinctUntilChanged()
                                    .collect { page ->
                                        if (page != latestThoughtTab) thoughtSubTab = page
                                    }
                            }
                            LaunchedEffect(clampedThoughtTab) {
                                if (thoughtPagerState.currentPage != clampedThoughtTab && !thoughtPagerState.isScrollInProgress) {
                                    thoughtPagerState.animateScrollToPage(clampedThoughtTab)
                                }
                            }
                            HorizontalPager(
                                state = thoughtPagerState,
                                beyondViewportPageCount = 1,
                                userScrollEnabled = !articleReaderOpen,
                                modifier = Modifier.fillMaxSize(),
                            ) { page ->
                                if (page == 0) {
                                    com.self.phonetodo.ui.thought.ThoughtScreen(
                                        thoughts = activeThoughts,
                                        nowMillis = nowMillis,
                                        expandByDefault = settings.thoughtsExpandByDefault,
                                        bottomPadding = pageBottomPadding,
                                        onEditThought = { editingThought = it; showThoughtEditor = true },
                                        onTogglePin = { plugin.thoughtRepository.togglePinned(it.id) },
                                        onCreateNew = { editingThought = null; showThoughtEditor = true },
                                        pendingQuestions = todoData.activeMemos(),
                                        archivedQuestions = todoData.archivedMemos(),
                                        onAddQuestion = { plugin.todoRepository.addMemo(it) },
                                        onArchiveQuestion = { plugin.todoRepository.archiveMemo(it) },
                                        onUnarchiveQuestion = { plugin.todoRepository.unarchiveMemo(it) },
                                        onDeleteQuestion = { plugin.todoRepository.deleteMemo(it) },
                                    )
                                } else {
                                    com.self.phonetodo.ui.article.ArticleScreen(
                                        articles = activeArticles,
                                        pendingCommandCount = pendingBotCommandCount,
                                        bottomPadding = pageBottomPadding,
                                        resolveAssetFile = { plugin.articleRepository.assetFile(it) },
                                        onToggleRead = { plugin.articleRepository.setRead(it.id, !it.read) },
                                        onSaveReadProgress = { art, p -> plugin.articleRepository.setReadProgress(art.id, p) },
                                        onDeleteArticle = { plugin.articleRepository.deleteArticle(it.id) },
                                        onOpenBotCommandSheet = { showBotCommandSheet = true },
                                        onReaderOpenChanged = { articleReaderOpen = it },
                                    )
                                }
                            }
                        }

                        MainTab.REWARDS -> RewardScreen(
                            rewardData = rewardData,
                            todayKey = todayKey,
                            bottomPadding = pageBottomPadding,
                            onRevoke = { entryId ->
                                if (plugin.rewardRepository.revokeEntry(entryId)) {
                                    actionBanner = ActionBannerState(
                                        id = System.nanoTime(),
                                        message = "已撤销该笔积分记录",
                                        actionLabel = "知道了",
                                        onAction = {},
                                    )
                                }
                            },
                            onAddCustomEntry = ::addCustomEntry,
                            onTriggerManualRule = ::triggerManualRule,
                            onRedeemReward = { item ->
                                plugin.rewardRepository.redeemReward(item.id, todayKey).onSuccess { entry ->
                                    actionBanner = ActionBannerState(
                                        id = System.nanoTime(),
                                        message = "已兑换「${item.name}」-${item.cost} 分",
                                        actionLabel = "退回",
                                        onAction = { plugin.rewardRepository.revokeEntry(entry.id) },
                                    )
                                }.onFailure { err ->
                                    Toast.makeText(activity, err.message ?: "积分不足", Toast.LENGTH_SHORT).show()
                                }
                            },
                            onOpenRewardEditor = { item ->
                                editingRewardItem = item
                                showRewardEditor = true
                            },
                            onOpenRules = {
                                pendingRuleCreateKind = null
                                overlayPage = OverlayPage.REWARD_RULES
                            },
                            onOpenAddManualRule = {
                                pendingRuleCreateKind = RewardTriggerKind.MANUAL_ACTION
                                overlayPage = OverlayPage.REWARD_RULES
                            },
                            onOpenLedger = { overlayPage = OverlayPage.REWARD_LEDGER },
                        )
                    }
                }
            }
        }

        // 6-tab centered floating navigation dock (no floating '+' FAB blocking content)
        BoxWithConstraints(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .onSizeChanged { size ->
                    if (size.height > 0) {
                        measuredDockHeightDp = with(density) { size.height.toDp() }
                    }
                }
                .padding(horizontal = 14.dp, vertical = 12.dp)
                .fillMaxWidth(),
        ) {
            val targetDockWidth = maxWidth.coerceIn(280.dp, 384.dp)

            AppleFloatingDock(
                currentTab = currentTab,
                onSelectTab = { next ->
                    if (next != currentTab) {
                        TodoHaptics.tick(view)
                        currentTab = next
                    }
                },
                dockWidth = targetDockWidth,
                modifier = Modifier.align(Alignment.Center),
            )
        }

        if (scrimAlpha > 0.005f) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.studioColors.scrimBase.copy(alpha = scrimAlpha)),
            )
        }

        if (overlayVisible) {
            BackHandler {
                overlayPage = if (overlayPage == OverlayPage.IMPORT) OverlayPage.SETTINGS else OverlayPage.NONE
            }
        }
        AnimatedVisibility(
            visible = overlayVisible,
            enter = slideInHorizontally(animationSpec = TodoMotion.SpringOffsetPage) { it } + fadeIn(tween(180)),
            exit = slideOutHorizontally(animationSpec = TodoMotion.SpringOffsetPage) { it } + fadeOut(tween(160)),
            modifier = Modifier.fillMaxSize(),
        ) {
            Surface(
                modifier = Modifier
                    .fillMaxSize()
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {},
                    ),
                color = MaterialTheme.colorScheme.background,
                contentColor = MaterialTheme.colorScheme.onBackground,
            ) {
                AnimatedContent(
                    targetState = if (overlayPage != OverlayPage.NONE) overlayPage else lastOverlayPage,
                    transitionSpec = {
                        fadeIn(tween(180)) togetherWith fadeOut(tween(140))
                    },
                    label = "overlaySubpage",
                ) { targetPage ->
                    when (targetPage) {
                        OverlayPage.STATS -> StatsScreen(
                            overview = usageOverview,
                            settings = settings,
                            subtitle = todayFormatted,
                            onRequestUsagePermission = {
                                XiaomiPermissionHelper.openPermissionPage(activity, "usage_stats")
                            },
                            onBack = { overlayPage = OverlayPage.NONE },
                        )

                        OverlayPage.HABITS -> HabitManagerScreen(
                            habits = todoData.activeHabits(),
                            todayKey = todayKey,
                            onAddHabit = { hName, freq, wds, wTarget, col, time, points ->
                                plugin.todoRepository.addHabit(
                                    name = hName,
                                    frequencyKind = freq,
                                    weekdays = wds,
                                    weeklyTarget = wTarget,
                                    color = col, reminderTime = time, rewardPoints = points,
                                )
                            },
                            onUpdateHabit = { plugin.todoRepository.updateHabit(it) },
                            onToggleHabitCheck = ::handleToggleHabit,
                            onDeleteHabit = { plugin.todoRepository.deleteHabit(it) },
                            onBack = { overlayPage = OverlayPage.NONE },
                        )

                        OverlayPage.REWARD_RULES -> RewardRulesScreen(
                            rules = rewardData.activeRules(),
                            categories = todoData.activeCategories(),
                            plans = activePlans,
                            habits = todoData.activeHabits(),
                            initialCreateKind = pendingRuleCreateKind,
                            onInitialCreateConsumed = { pendingRuleCreateKind = null },
                            onSaveRule = { initial, rule ->
                                val saved = plugin.rewardRepository.saveRule(initial, rule)
                                if (saved != null) {
                                    Toast.makeText(activity, "已保存规则「${saved.name}」", Toast.LENGTH_SHORT).show()
                                }
                            },
                            onToggleRuleEnabled = { id, enabled ->
                                plugin.rewardRepository.toggleRuleEnabled(id, enabled)
                            },
                            onDeleteRule = { id ->
                                plugin.rewardRepository.deleteRule(id)
                                Toast.makeText(activity, "已删除规则", Toast.LENGTH_SHORT).show()
                            },
                            onBack = { overlayPage = OverlayPage.NONE },
                        )

                        OverlayPage.REWARD_LEDGER -> RewardLedgerScreen(
                            entries = rewardData.activeLedger(),
                            todayKey = todayKey,
                            yesterdayKey = yesterdayKey,
                            onAddCustomBonus = { title, pts, detail ->
                                plugin.rewardRepository.addCustomBonus(title, pts, detail, todayKey).onSuccess {
                                    val sign = if (pts > 0) "+" else ""
                                    Toast.makeText(activity, "已记录「$title」$sign$pts 分", Toast.LENGTH_SHORT).show()
                                }
                            },
                            onRecalculateYesterdayUsage = {
                                val refreshed = plugin.usageRepository.refresh()
                                if (!refreshed.hasYesterdayData) {
                                    Toast.makeText(activity, "昨日暂无用机采集数据，不发放用机积分", Toast.LENGTH_SHORT).show()
                                } else {
                                    val pts = plugin.settleYesterdayPhoneRewards(force = true)
                                    val msg = if (pts > 0) "已按最新规则重算昨日用机：+$pts 分" else "昨日用机未达到奖励阈值"
                                    Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                                }
                            },
                            onRevokeEntry = { entryId ->
                                if (plugin.rewardRepository.revokeEntry(entryId)) {
                                    actionBanner = ActionBannerState(
                                        id = System.nanoTime(),
                                        message = "已撤销该笔积分记录",
                                        actionLabel = "知道了",
                                        onAction = {},
                                    )
                                }
                            },
                            onBack = { overlayPage = OverlayPage.NONE },
                        )

                        OverlayPage.IMPORT -> ImportScreen(
                            existingTodoIds = todoData.todos.map { it.id }.toSet(),
                            defaultTimeZone = settings.defaultTimeZone,
                            onBack = { overlayPage = OverlayPage.SETTINGS },
                            onConfirmImport = { cats, todos ->
                                plugin.todoRepository.bulkImport(cats, todos)
                            },
                        )

                        OverlayPage.SETTINGS, OverlayPage.NONE -> SettingsScreen(
                            openCloud = host::openToolboxSettings,
                            state = SettingsUiState(
                                settings = settings,
                                todoData = todoData,
                                isMonitorRunning = isMonitorRunning,
                            ),
                            actions = SettingsActions(
                                onUpdateSettings = { transform -> plugin.settingsRepository.update(transform) },
                                onToggleKeepAlive = { enabled ->
                                    plugin.settingsRepository.update { it.copy(keepAliveServiceEnabled = enabled) }
                                    if (enabled) HostComponentBridge.getOrNull()?.startTodoService(activity)
                                    else HostComponentBridge.getOrNull()?.stopTodoService(activity)
                                },
                                onPreviewUnlockBanner = {
                                    if (!XiaomiPermissionHelper.hasOverlayPermission(activity)) {
                                        Toast.makeText(activity, "请先开启「显示悬浮窗」权限", Toast.LENGTH_SHORT).show()
                                        XiaomiPermissionHelper.openPermissionPage(activity, "overlay")
                                    } else {
                                        plugin.unlockBannerController.onPhoneUnlocked(forcePreview = true)
                                    }
                                },
                                onSendTestNotification = { strong ->
                                    if (!NotificationHelper.sendTestNotification(activity, strong)) {
                                        Toast.makeText(activity, "测试通知未送达，请检查通知权限和对应的通知类别", Toast.LENGTH_LONG).show()
                                    }
                                },
                                onScheduleDelayedStrongTest = {
                                    val message = when (plugin.reminderScheduler.scheduleDelayedTestStrongAlert(15L)) {
                                        AlarmDelivery.ALARM_CLOCK -> "闹钟强提醒已安排在 15 秒后，请锁屏测试"
                                        AlarmDelivery.EXACT -> "已改用精确定时，15 秒后测试强提醒"
                                        AlarmDelivery.APPROXIMATE -> "暂不能精确定时，测试可能晚于 15 秒"
                                        AlarmDelivery.FAILED -> "未能安排测试，请检查系统闹钟权限"
                                    }
                                    Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
                                },
                                onOpenImport = { overlayPage = OverlayPage.IMPORT },
                                onBack = { overlayPage = OverlayPage.NONE },
                            ),
                        )
                    }
                }
            }
        }

        // Undo / Action Banner (rendered above main content and overlays)
        AnimatedVisibility(
            visible = actionBanner != null && !anyEditorOpen,
            enter = fadeIn() + slideInVertically { it / 2 },
            exit = fadeOut() + slideOutVertically { it / 2 },
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(horizontal = 24.dp)
                .padding(bottom = if (overlayVisible) 24.dp else 84.dp),
        ) {
            val activeBanner = actionBanner
            if (activeBanner != null) {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.inverseSurface,
                    contentColor = MaterialTheme.colorScheme.inverseOnSurface,
                    shadowElevation = if (MaterialTheme.studioColors.isDark) 0.dp else 6.dp,
                ) {
                    Row(
                        modifier = Modifier.padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = activeBanner.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.inverseOnSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        Spacer(Modifier.width(8.dp))
                        TextButton(
                            onClick = {
                                activeBanner.onAction()
                                actionBanner = null
                            },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
                        ) {
                            Text(
                                text = activeBanner.actionLabel,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.inversePrimary,
                            )
                        }
                    }
                }
            }
        }

        if (showTodoEditor) {
            val liveEditing = editingTodo?.let { ed ->
                todoData.activeTodos().firstOrNull { it.id == ed.id } ?: ed
            }
            val liveSubtasks = liveEditing?.let { parent ->
                todoData.activeTodos()
                    .filter { it.parentId == parent.id }
                    .sortedWith(compareBy<Todo> { it.done }.thenBy { it.createdAt })
            }.orEmpty()
            val parentTodoObj = liveEditing?.parentId?.let { pid ->
                todoData.activeTodos().firstOrNull { it.id == pid }
            }
            val defaultScope = PlanScope.DAY
            val defaultTarget = activeViewedDay

            TodoEditorSheet(
                editingTodo = liveEditing,
                categories = todoData.activeCategories(),
                plans = activePlans,
                defaultCategoryId = null,
                defaultPlanId = todoEditorDefaultPlanId,
                defaultTimeZone = settings.defaultTimeZone,
                defaultPlanScope = defaultScope,
                defaultPlanTarget = defaultTarget,
                defaultReminderOn = true,
                parentTodoTitle = parentTodoObj?.text,
                onBackToParent = returnToParentTodoId?.let { pid ->
                    {
                        val parent = todoData.activeTodos().firstOrNull { it.id == pid }
                        returnToParentTodoId = null
                        if (parent != null) {
                            editingTodo = parent
                            todoEditorDefaultPlanId = parent.planId
                        } else {
                            showTodoEditor = false
                        }
                    }
                },
                subtasks = liveSubtasks,
                onToggleSubtask = ::handleToggleTodo,
                onAddSubtask = liveEditing?.let { parent ->
                    { subText -> plugin.todoRepository.addSubtask(parent.id, subText) }
                },
                onEditSubtask = liveEditing?.takeIf { it.parentId == null }?.let { parent ->
                    { sub ->
                        returnToParentTodoId = parent.id
                        editingTodo = sub
                        todoEditorDefaultPlanId = sub.planId
                    }
                },
                onDeleteSubtask = { subId -> plugin.todoRepository.deleteTodo(subId) },
                onDismiss = {
                    showTodoEditor = false
                    returnToParentTodoId = null
                },
                onSave = { text, catId, reminder, strongAlert, pinned, pScope, pTarget, pId, points, autoSaved ->
                    plugin.todoRepository.addTodo(
                        text = text,
                        categoryId = catId,
                        reminder = reminder,
                        strongAlert = strongAlert,
                        pinned = pinned,
                        planScope = pScope,
                        planTarget = pTarget,
                        planId = pId,
                        rewardPoints = points,
                    )
                    if (autoSaved) Toast.makeText(activity, "已自动保存", Toast.LENGTH_SHORT).show()
                },
                onEdit = { todoId, autoSaved, edit ->
                    val saved = plugin.todoRepository.updateTodo(todoId, edit = edit)
                    if (!saved) {
                        Toast.makeText(activity, "该待办已删除", Toast.LENGTH_SHORT).show()
                    } else if (autoSaved) {
                        Toast.makeText(activity, "已自动保存", Toast.LENGTH_SHORT).show()
                    }
                },
                onDelete = liveEditing?.let { target ->
                    {
                        val deleted = plugin.todoRepository.deleteTodo(target.id)
                        val backParentId = returnToParentTodoId
                        if (backParentId != null) {
                            returnToParentTodoId = null
                            val parent = todoData.activeTodos().firstOrNull { it.id == backParentId }
                            if (parent != null) {
                                editingTodo = parent
                                todoEditorDefaultPlanId = parent.planId
                            } else {
                                showTodoEditor = false
                            }
                        } else {
                            showTodoEditor = false
                        }
                        if (deleted != null) {
                            val text = deleted.previous.text
                            val label = text.take(14) + if (text.length > 14) "…" else ""
                            actionBanner = ActionBannerState(
                                id = System.nanoTime(),
                                message = "已删除「$label」",
                                actionLabel = "撤销",
                                onAction = { plugin.todoRepository.undoTodoChange(deleted) },
                            )
                        }
                    }
                },
                onFinishPermanently = liveEditing?.let { target ->
                    {
                        val finished = plugin.todoRepository.finishTodoPermanently(target.id)
                        showTodoEditor = false
                        returnToParentTodoId = null
                        if (finished != null) {
                            val text = finished.previous.text
                            val label = text.take(14) + if (text.length > 14) "…" else ""
                            actionBanner = ActionBannerState(
                                id = System.nanoTime(),
                                message = "已结束重复「$label」",
                                actionLabel = "撤销",
                                onAction = { plugin.todoRepository.undoTodoChange(finished) },
                            )
                        }
                    }
                },
            )
        }

        if (showThoughtEditor) {
            val liveThought = editingThought?.let { et ->
                thoughtData.activeThoughts().firstOrNull { it.id == et.id } ?: et
            }
            ThoughtEditorSheet(
                editingThought = editingThought,
                onDelete = liveThought?.let { target ->
                    {
                        val deleted = plugin.thoughtRepository.deleteThought(target.id)
                        showThoughtEditor = false
                        editingThought = null
                        if (deleted != null) {
                            val label = deleted.title.take(14) + if (deleted.title.length > 14) "…" else ""
                            actionBanner = ActionBannerState(
                                id = System.nanoTime(),
                                message = "已删除思考「$label」",
                                actionLabel = "撤销",
                                onAction = { plugin.thoughtRepository.restoreThought(deleted) },
                            )
                        }
                    }
                },
                onDismiss = {
                    showThoughtEditor = false
                    editingThought = null
                },
                onSave = { title, content, pinned, autoSaved, closeSheet ->
                    val initial = editingThought
                    var savedAsNew = false
                    if (initial == null) {
                        plugin.thoughtRepository.addThought(
                            title = title,
                            content = content,
                            pinned = pinned,
                        )
                    } else {
                        val updated = plugin.thoughtRepository.updateThought(initial.id) { current ->
                            current.copy(
                                title = editedField(initial.title.trim(), title, current.title),
                                content = editedField(initial.content.trimEnd(), content, current.content),
                                pinned = editedField(initial.pinned, pinned, current.pinned),
                            )
                        }
                        if (updated == null) {
                            plugin.thoughtRepository.addThought(
                                title = title,
                                content = content,
                                pinned = pinned,
                            )
                            savedAsNew = true
                        }
                    }
                    if (closeSheet) {
                        showThoughtEditor = false
                        editingThought = null
                    }
                    if (savedAsNew) {
                        Toast.makeText(activity, "原思考已被其他设备删除，已另存为新思考", Toast.LENGTH_SHORT).show()
                    } else if (autoSaved) {
                        Toast.makeText(activity, "已自动保存", Toast.LENGTH_SHORT).show()
                    }
                },
            )
        }

        if (showRewardEditor) {
            val liveReward = editingRewardItem?.let { er ->
                rewardData.activeRewards().firstOrNull { it.id == er.id } ?: er
            }
            RewardItemEditorSheet(
                editing = liveReward,
                onDismiss = {
                    showRewardEditor = false
                    editingRewardItem = null
                },
                onSave = { initial, draft, autoSaved ->
                    val saved = plugin.rewardRepository.saveRewardItem(initial, draft)
                    if (saved != null) {
                        val msg = if (autoSaved) "已自动保存" else "已保存奖励「${saved.name}」"
                        Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                    }
                },
                onDelete = liveReward?.let { target ->
                    {
                        plugin.rewardRepository.deleteRewardItem(target.id)
                        showRewardEditor = false
                        editingRewardItem = null
                        Toast.makeText(activity, "已删除奖励项", Toast.LENGTH_SHORT).show()
                    }
                },
            )
        }

        val activePlanDraft = editingPlanDraft
        if (activePlanDraft != null) {
            val liveDraft = if (activePlanDraft.id.isNotEmpty()) {
                activePlans.firstOrNull { it.id == activePlanDraft.id } ?: activePlanDraft
            } else {
                activePlanDraft
            }
            PlanEditorSheet(
                draft = liveDraft,
                isCategory = liveDraft.parentId == null,
                allPlans = activePlans,
                onDismiss = { editingPlanDraft = null },
                onSave = { result ->
                    if (liveDraft.id.isEmpty()) {
                        val created = plugin.todoRepository.addPlan(
                            title = result.title,
                            note = result.note,
                            parentId = result.parentId,
                            color = result.color,
                            pinned = result.pinned,
                            rewardPoints = result.rewardPoints,
                            milestones = result.milestones,
                            stage = result.stage,
                            weight = result.weight,
                        )
                        if (result.parentId == null && created != null) {
                            selectedPlanCategoryId = created.id
                        }
                    } else {
                        plugin.todoRepository.updatePlan(liveDraft.id) { current ->
                            current.copy(
                                title = editedField(liveDraft.title, result.title.trim(), current.title),
                                note = editedField(liveDraft.note, result.note.trim(), current.note),
                                rewardPoints = editedField(liveDraft.rewardPoints, result.rewardPoints, current.rewardPoints),
                                milestones = editedField(liveDraft.milestones, result.milestones, current.milestones),
                                parentId = editedField(liveDraft.parentId, result.parentId, current.parentId),
                                stage = editedField(liveDraft.stage, result.stage, current.stage),
                                weight = editedField(liveDraft.weight, result.weight, current.weight),
                                color = editedField(liveDraft.color, result.color, current.color),
                                pinned = editedField(liveDraft.pinned, result.pinned, current.pinned),
                            )
                        }
                    }
                },
                onRequestDelete = if (liveDraft.id.isNotEmpty()) {
                    {
                        editingPlanDraft = null
                        pendingDeletePlan = liveDraft
                    }
                } else {
                    null
                },
            )
        }

        if (showMealSettingsSheet) {
            MealSettingsSheet(
                settings = settings,
                openCloud = host::openToolboxSettings,
                onSetMealReminder = ::setMealReminderTime,
                onDismiss = { showMealSettingsSheet = false },
            )
        }

        if (showDietRecipeSheet) {
            DietRecipeEditorSheet(
                recipe = editingDietRecipe,
                onDismiss = { showDietRecipeSheet = false },
                onSave = { id, name, mealTags, safety, safePortion, ingredients, seasonings, steps, note, pinned ->
                    plugin.dietGuideRepository.saveRecipe(
                        id = id,
                        name = name,
                        mealTags = mealTags,
                        safety = safety,
                        safePortion = safePortion,
                        ingredients = ingredients,
                        seasonings = seasonings,
                        steps = steps,
                        note = note,
                        pinned = pinned,
                    )
                },
                onDelete = { plugin.dietGuideRepository.deleteRecipe(it) },
            )
        }

        if (showDietItemSheet) {
            DietItemEditorSheet(
                item = editingDietItem,
                defaultKind = defaultDietItemKind,
                onDismiss = { showDietItemSheet = false },
                onSave = { id, kind, name, category, safety, safeAmount, reaction, severity, note, pinned ->
                    plugin.dietGuideRepository.saveItem(
                        id = id,
                        kind = kind,
                        name = name,
                        category = category,
                        safety = safety,
                        safeAmount = safeAmount,
                        reaction = reaction,
                        severity = severity,
                        note = note,
                        pinned = pinned,
                    )
                },
                onDelete = { plugin.dietGuideRepository.deleteItem(it) },
            )
        }

        if (showBotCommandSheet) {
            com.self.phonetodo.ui.article.BotCommandSheet(
                commands = activeBotCommands,
                onSubmit = { instruction, url ->
                    runCatching {
                        plugin.articleRepository.submitCommand(instruction = instruction, url = url)
                    }.onSuccess {
                        Toast.makeText(activity, "已发给 AI 管家，同步后自动执行", Toast.LENGTH_SHORT).show()
                    }.onFailure { err ->
                        Toast.makeText(activity, err.message ?: "发送失败", Toast.LENGTH_SHORT).show()
                    }
                },
                onDelete = { plugin.articleRepository.deleteCommand(it) },
                onDismiss = { showBotCommandSheet = false },
            )
        }

        val deletePlanTarget = pendingDeletePlan
        if (deletePlanTarget != null) {
            PlanDeleteConfirmDialog(
                target = deletePlanTarget,
                plans = activePlans,
                onConfirmDelete = { plugin.todoRepository.deletePlan(it) },
                onDismiss = { pendingDeletePlan = null },
            )
        }

        val quickRescheduleTarget = reschedulingTodo
        if (quickRescheduleTarget != null) {
            QuickPlanDialog(
                todo = quickRescheduleTarget,
                todayKey = todayKey,
                onEditReminder = {
                    editingTodo = quickRescheduleTarget
                    returnToParentTodoId = null
                    showTodoEditor = true
                },
                onSelectPlan = { sc, tgt ->
                    plugin.todoRepository.setTodoPlan(quickRescheduleTarget.id, sc, tgt)
                },
                onDismiss = { reschedulingTodo = null },
            )
        }
    }
    }
    }
}

@Composable
internal fun AppleFloatingDock(
    currentTab: MainTab,
    onSelectTab: (MainTab) -> Unit,
    dockWidth: Dp = 360.dp,
    modifier: Modifier = Modifier,
) {
    val studio = MaterialTheme.studioColors
    val density = LocalDensity.current
    val tabs = remember {
        listOf(
            MainTab.TODOS to "待办",
            MainTab.PLANS to "规划",
            MainTab.MEALS to "饮食",
            MainTab.REFLECTIONS to "反思",
            MainTab.THOUGHTS to "思考",
            MainTab.REWARDS to "积分",
        )
    }
    val selectedIdx = tabs.indexOfFirst { it.first == currentTab }.coerceAtLeast(0)

    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(28.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.5.dp, studio.hairlineStrong),
        shadowElevation = if (studio.isDark) 0.dp else 6.dp,
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .padding(4.dp)
                .width((dockWidth - 8.dp).coerceAtLeast(264.dp))
                .height(44.dp),
        ) {
            val segmentWidth = maxWidth / tabs.size
            val segmentWidthPx = with(density) { segmentWidth.toPx() }
            val thumbTranslationX by animateFloatAsState(
                targetValue = segmentWidthPx * selectedIdx,
                animationSpec = TodoMotion.SpringSnappy,
                label = "dockThumbTranslationX",
            )

            Box(
                modifier = Modifier
                    .width(segmentWidth)
                    .fillMaxHeight()
                    .graphicsLayer {
                        translationX = thumbTranslationX
                    }
                    .clip(RoundedCornerShape(24.dp))
                    .background(MaterialTheme.colorScheme.primary),
            )

            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .selectableGroup(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                tabs.forEach { (tab, label) ->
                    val selected = currentTab == tab
                    val textColor by animateColorAsState(
                        targetValue = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                        animationSpec = tween(180),
                        label = "dockLabelColor",
                    )
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(24.dp))
                            .selectable(
                                selected = selected,
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                role = Role.Tab,
                                onClick = { onSelectTab(tab) },
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = textColor,
                            maxLines = 1,
                            softWrap = false,
                        )
                    }
                }
            }
        }
    }
}
