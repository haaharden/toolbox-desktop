package com.self.phonetodo

import com.self.phonetodo.domain.focus.*
import com.self.phonetodo.focus.*
import com.self.phonetodo.ui.focus.*

import com.self.phonetodo.ui.reward.LocalScoreMotion
import java.lang.ref.WeakReference
import com.self.toolbox.coreui.GlyphCanvas
import com.self.toolbox.coreui.drawTick
import androidx.compose.animation.core.Animatable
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
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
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
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.phonetodo.coordinators.DietGuideActions
import com.self.phonetodo.coordinators.MealActions
import com.self.phonetodo.coordinators.MealMediaPort
import com.self.phonetodo.coordinators.PendingDietUndo
import com.self.phonetodo.coordinators.PlanActions
import com.self.phonetodo.coordinators.ReflectionActions
import com.self.phonetodo.coordinators.TodoCoordinator
import com.self.phonetodo.data.ArticleRepository
import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.data.FiveMinuteStartupRepository
import com.self.phonetodo.data.JournalRepository
import com.self.phonetodo.data.MealImageProcessor
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.data.RewardRepository
import com.self.phonetodo.data.SettingsRepository
import com.self.phonetodo.data.ThoughtRepository
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.data.UsageRepository
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.domain.effectiveReflectionReminderTime
import com.self.phonetodo.domain.editedField
import com.self.phonetodo.domain.reflectionPending
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.model.MainTab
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
import com.self.phonetodo.reminder.ReminderEntry
import com.self.phonetodo.reminder.Interruptions
import com.self.phonetodo.domain.MealRequest
import com.self.phonetodo.domain.textCards
import com.self.phonetodo.ui.meals.CaptureReview
import com.self.phonetodo.ui.meals.ReviewPhoto
import com.self.phonetodo.domain.AlarmDelivery
import com.self.phonetodo.reminder.ReminderBroadcastDelegate
import com.self.phonetodo.reminder.ReminderIntentConstants
import com.self.phonetodo.reminder.ReminderScheduler
import com.self.phonetodo.service.TodoBackgroundServiceController
import com.self.phonetodo.service.TodoBootBroadcastDelegate
import com.self.phonetodo.ui.components.EditorDraftFlushRegistry
import com.self.phonetodo.ui.components.LocalEditorDraftFlushRegistry
import com.self.phonetodo.ui.components.StudioSlidingSegmentedBar
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.importer.ImportScreen
import com.self.phonetodo.ui.meals.DietServices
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
import com.self.phonetodo.ui.shell.AppleFloatingDock
import com.self.phonetodo.ui.shell.TodoMainTopBar
import com.self.phonetodo.ui.shell.TopBarState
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
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId

private enum class OverlayPage { NONE, FOCUS, STATS, IMPORT, SETTINGS, HABITS, REWARD_RULES, REWARD_LEDGER }

private data class ActionBannerState(
    val id: Long,
    val message: String,
    val actionLabel: String = "撤销",
    val onAction: () -> Unit,
    val completion: Boolean = false,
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
        val backupCodec = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        fun <T> validate(name: String, serializer: kotlinx.serialization.KSerializer<T>) {
            val file = File(dir, name)
            if (!file.isFile) return
            val text = file.readText()
            com.self.phonetodo.domain.validateJsonDocument(text)
            backupCodec.decodeFromString(serializer, text)
        }
        validate("data.json", com.self.phonetodo.model.TodoData.serializer())
        validate("rewards.json", com.self.phonetodo.model.RewardData.serializer())
        validate("thoughts.json", com.self.phonetodo.model.ThoughtData.serializer())
        validate("journals.json", com.self.phonetodo.model.JournalData.serializer())
        validate("symptoms/symptoms.json", com.self.phonetodo.model.SymptomData.serializer())
        validate("diet/diet-guide.json", com.self.phonetodo.model.DietGuideData.serializer())
        validate("meals/meals.json", com.self.phonetodo.model.MealData.serializer())
        validate("articles/articles.json", com.self.phonetodo.model.ArticleData.serializer())
    }

    private val cloud get() = (appRef as? com.self.toolbox.pluginapi.CloudOwner)?.cloud
    private val driveTodo get() = cloud?.active("todo") == true || cloud?.active("habits") == true
    override fun cloudScopes(app: Application, storage: com.self.toolbox.pluginapi.PluginStorageSandbox) = listOf(
        FocusCloud { onActivate(app); focus },
        com.self.phonetodo.sync.TodoCloud(::stores, false),
        com.self.phonetodo.sync.TodoCloud(::stores, true),
        com.self.phonetodo.sync.SymptomCloud {
            onActivate(app)
            symptomRepository
        },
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
    override val subtitle: String = "待办与规划"
    override val icon = Icons.Rounded.CheckCircleOutline
    override val accentColor: Color = Color(0xFF227854)
    override val versionName: String = BuildConfig.VERSION_NAME
    override val order: Int = 20

    override val shortcuts: List<PluginShortcut> get() = listOf(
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
            longLabel = "查看规划与进度",
            extras = mapOf(
                "toolbox_plugin" to PLUGIN_ID,
                PhoneTodoComponentNames.EXTRA_OPEN_TAB to "plans",
            ),
        ),
        PluginShortcut(
            id = "open_todo_meals",
            shortLabel = "SIBO",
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

    private var deleteJob: Job? = null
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
    lateinit var symptomRepository: com.self.phonetodo.data.SymptomRepository
        private set
    lateinit var mealRepository: MealRepository
        private set
    lateinit var articleRepository: ArticleRepository
    lateinit var dietGuideRepository: DietGuideRepository
        private set
    internal lateinit var focus: FocusRepository
        private set
    lateinit var usageRepository: UsageRepository
        private set
    lateinit var fiveMinuteStartupRepository: FiveMinuteStartupRepository
        private set
    lateinit var reminderScheduler: ReminderScheduler
        private set
    lateinit var unlockBannerController: UnlockBannerController
        private set

    internal val mealMediaPort: MealMediaPort = object : MealMediaPort {
        override fun compressFile(file: File): Result<ByteArray> = MealImageProcessor.compressFile(file)
        override fun compressUri(context: android.content.Context, uri: android.net.Uri): Result<ByteArray> =
            MealImageProcessor.compressUri(context, uri)
        override fun decodeThumbnail(file: File, targetSizePx: Int): android.graphics.Bitmap? =
            MealImageProcessor.decodeThumbnail(file, targetSizePx)
        override fun decodeFullPreview(file: File, maxEdgePx: Int): android.graphics.Bitmap? =
            MealImageProcessor.decodeFullPreview(file, maxEdgePx)
        override fun saveDraft(file: File, bytes: ByteArray) =
            com.self.phonetodo.data.replaceDurably(file, bytes)
    }

    internal val dietGuideActions: DietGuideActions by lazy {
        val pendingFlow: StateFlow<List<PendingDietUndo>> = dietGuideRepository.undoable
            .map { rows -> rows.map { PendingDietUndo(it.id, it.kind, it.name, it.revision, it.expires) } }
            .stateIn(pluginScope, SharingStarted.Eagerly, emptyList())
        object : DietGuideActions {
            override val undoable: StateFlow<List<PendingDietUndo>> = pendingFlow
            override fun saveRecipe(draft: com.self.phonetodo.model.DietRecipe) = dietGuideRepository.saveRecipe(draft)
            override fun saveItem(draft: com.self.phonetodo.model.DietItem) = dietGuideRepository.saveItem(draft)
            override fun saveNotice(draft: com.self.phonetodo.model.DietNotice) = dietGuideRepository.saveNotice(draft)
            override fun delete(target: com.self.phonetodo.model.DietEntity) = dietGuideRepository.delete(target)
            override fun deferDelete(row: com.self.phonetodo.model.DietEntity) = dietGuideRepository.deferDelete(row)
            override fun undo(entry: PendingDietUndo) = dietGuideRepository.undo(
                com.self.phonetodo.data.PendingDietDelete(entry.id, entry.kind, entry.name, entry.revision, entry.expires),
            )
            override fun orderNotices(ids: List<String>) = dietGuideRepository.orderNotices(ids)
        }
    }

    internal val mealActions: MealActions by lazy {
        object : MealActions {
            override fun addCapturedMeal(
                mealType: MealType,
                jpegBytes: ByteArray,
                capturedAt: Long,
                note: String,
                idOverride: String?,
                textCard: Boolean,
            ) = mealRepository.addCapturedMeal(
                mealType = mealType,
                jpegBytes = jpegBytes,
                capturedAt = capturedAt,
                note = note,
                idOverride = idOverride,
                textCard = textCard,
            )
        }
    }

    internal val planActions: PlanActions by lazy {
        object : PlanActions {
            override fun togglePlanDone(planId: String) {
                todoRepository.togglePlanDone(planId)
            }
            override fun movePlan(move: com.self.phonetodo.domain.PlanMove) = todoRepository.movePlan(move)
            override fun undoPlanMove(undo: com.self.phonetodo.domain.PlanMoveUndo) = todoRepository.undoPlanMove(undo)
            override fun updatePeriodFocus(stage: String, text: String) = todoRepository.updatePeriodFocus(stage, text)
            override fun updatePlan(planId: String, transform: (Plan) -> Plan) = todoRepository.updatePlan(planId, transform)
            override fun deletePlan(planId: String, preserveChildren: Boolean) {
                todoRepository.deletePlan(planId, preserveChildren = preserveChildren)
            }
            override fun addPlan(title: String, parentId: String?, stage: String?, weight: String?) {
                todoRepository.addPlan(title = title, parentId = parentId, stage = stage, weight = weight)
            }
        }
    }

    internal val reflectionActions: ReflectionActions by lazy {
        object : ReflectionActions {
            override val data: StateFlow<com.self.phonetodo.model.JournalData>
                get() = journalRepository.data
            override val rewards: StateFlow<com.self.phonetodo.model.RewardData>
                get() = rewardRepository.data

            override fun saveDailyCheckinWithExercise(
                day: String,
                breathSeverity: Int?,
                aerobicMinutes: Int?,
                anaerobicMinutes: Int?,
                exerciseItems: String,
                strengthDone: Boolean?,
                markCompleted: Boolean,
            ) {
                journalRepository.saveDailyCheckinWithExercise(
                    day,
                    breathSeverity,
                    aerobicMinutes,
                    anaerobicMinutes,
                    exerciseItems,
                    strengthDone,
                    markCompleted,
                )
            }

            override fun saveDailyThought(day: String, question: String, answer: String) {
                journalRepository.saveDailyThought(
                    day = day,
                    question = question,
                    answer = answer,
                    rewards = rewardRepository,
                )
            }

            override fun saveFitnessGoalSettings(
                exerciseType: com.self.phonetodo.model.FitnessExerciseType,
                weeklyAerobicMinutes: Int,
                weeklyStrengthSessions: Int,
                weeklyRewardEnabled: Boolean,
                weeklyRewardPoints: Int,
                todayKey: String,
            ) {
                rewardRepository.saveFitnessGoalSettings(
                    exerciseType = exerciseType,
                    weeklyAerobicMinutes = weeklyAerobicMinutes,
                    weeklyStrengthSessions = weeklyStrengthSessions,
                    weeklyRewardEnabled = weeklyRewardEnabled,
                    weeklyRewardPoints = weeklyRewardPoints,
                    todayKey = todayKey,
                )
                rewardRepository.settleCompletedFitnessWeeks(journalRepository.data.value.dailyCheckins, todayKey)
            }

            override fun saveReflection(topicId: String, day: String, content: String, markDraftCheckin: Boolean): Boolean =
                journalRepository.saveReflection(
                    topicId = topicId,
                    day = day,
                    content = content,
                    rewards = rewardRepository,
                    markDraftCheckin = markDraftCheckin,
                )

            override fun saveTomorrowPlan(day: String, text: String) {
                journalRepository.saveTomorrowPlan(day, text, rewardRepository)
            }

            override fun saveTopic(draft: com.self.phonetodo.model.ReflectionTopic) {
                journalRepository.saveTopic(draft)
            }

            override fun updateTopic(
                topicId: String,
                transform: (com.self.phonetodo.model.ReflectionTopic) -> com.self.phonetodo.model.ReflectionTopic,
            ) {
                journalRepository.updateTopic(topicId, edit = transform)
            }

            override fun deleteTopic(topicId: String) {
                journalRepository.deleteTopic(topicId)
            }

            override fun orderTopics(ids: List<String>) {
                journalRepository.orderTopics(ids)
            }
        }
    }

    private var reminderSyncJob: Job? = null
    private var lastReminderPullAt: Long? = null

    private var hasOverlayPermState by mutableStateOf(false)
    // Retain only outstanding edits across tab changes and configuration recreation.
    internal val reflectionDrafts = mutableStateMapOf<String, String>()
    internal val checkinDrafts = mutableStateMapOf<String, com.self.phonetodo.ui.journal.CheckinDraft>()
    private var requestedReflectionDay by mutableStateOf<String?>(null)
    private var requestedNotices by mutableStateOf(false)
    private var requestedTabState by mutableStateOf<MainTab?>(null)
    private var requestedOverlayState by mutableStateOf<OverlayPage?>(null)
    private var requestedTodoIdState by mutableStateOf<String?>(null)
    private var requestedMealCaptureState by mutableStateOf<Pair<MealRequest, Boolean>?>(null)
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

    internal fun requireFocusRepository(): FocusRepository {
        val app = appRef ?: error("TodoPlugin has no Application bound")
        onActivate(app)
        return focus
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
        if (!::settingsRepository.isInitialized) settingsRepository = SettingsRepository(app)
        // Zero-cost lazy registration: host system component stubs activate Todo ONLY when triggered
        registry.registerLazy(FocusRepository::class.java, id) { onActivate(app); focus }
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

        if (!::settingsRepository.isInitialized) settingsRepository = SettingsRepository(app)
        rewardRepository = RewardRepository(app)
        fiveMinuteStartupRepository = FiveMinuteStartupRepository(app, rewardRepository)
        fiveMinuteStartupRepository.onAwaitingChoice = { session ->
            NotificationHelper.showFiveMinuteStartupChoice(app, session.todoId, session.startedAt)
        }
        todoRepository = TodoRepository(app, rewardRepository)
        thoughtRepository = ThoughtRepository(app)
        journalRepository = JournalRepository(app)
        symptomRepository = com.self.phonetodo.data.SymptomRepository(File(app.filesDir, "phone-todo-data/symptoms")).also {
            it.edited = { if (runtime.active) cloud?.edited("symptoms") }
        }
        mealRepository = MealRepository(app)
        articleRepository = ArticleRepository(app)
        dietGuideRepository = DietGuideRepository(app)
        usageRepository = UsageRepository(app)
        focus = FocusRepository(app, rewardRepository, usageRepository, settingsRepository)
        reminderScheduler = ReminderScheduler(app, todoRepository, journalRepository, settingsRepository, mealRepository, dietGuideRepository) { runtime.active }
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
            // A cloud/disk replacement can carry an entitlement minted by the
            // other client. Rebuild only on non-local commits so a local
            // redemption is extended exactly once by FocusRepository itself.
            if (!triggerSync && ::focus.isInitialized) {
                focus.reconcileRewardEntitlements(System.currentTimeMillis())
            }
            if (!runtime.active) return@changed

            if (triggerSync) cloud?.edited("todo")
        }
        thoughtRepository.onDataMutated = changed@{ _, triggerSync ->
            if (!runtime.active) return@changed

            if (triggerSync) cloud?.edited("todo")
        }
        var lastKnownReflectionTime = effectiveReflectionReminderTime(journalRepository.data.value, settingsRepository.settings.value)
        var lastPendingDay: Pair<String, Boolean>? = null
        var lastCheckinsSnapshot = journalRepository.data.value.dailyCheckins
        journalRepository.onDataMutated = changed@{ updatedJournal, triggerSync ->
            if (!runtime.active) return@changed
            val prevReflectionTime = lastKnownReflectionTime
            lastKnownReflectionTime = effectiveReflectionReminderTime(updatedJournal, settingsRepository.settings.value)
            if (prevReflectionTime != lastKnownReflectionTime) {
                settingsRepository.rearmReflectionIfFuture(prevReflectionTime, lastKnownReflectionTime)
            }
            val day = java.time.LocalDate.now().toString()
            val pending = reflectionPending(updatedJournal, day)
            if (!triggerSync || !pending || lastPendingDay != (day to pending) || prevReflectionTime != lastKnownReflectionTime) {
                reminderScheduler.rescheduleDaily()
            }
            lastPendingDay = day to pending
            if (updatedJournal.dailyCheckins != lastCheckinsSnapshot) {
                lastCheckinsSnapshot = updatedJournal.dailyCheckins
                settleCompletedFitnessWeeks()
            }

            if (triggerSync) cloud?.edited("habits")
        }
        mealRepository.onDataMutated = changed@{ record, triggerSync ->
            if (record != null) cloud?.edited("meals")
            if (!runtime.active) return@changed
            reminderScheduler.syncAll(fireMissed = false)
        }
        mealRepository.onMealEvent = event@{ event ->
            if (!runtime.active) return@event
            when (event) {
                is com.self.phonetodo.data.MealLifecycleEvent.Created -> {
                    val grant = rewardRepository.awardForMealCreated(event.record)
                    if (grant.awarded && grant.totalPoints > 0) {
                        android.os.Handler(android.os.Looper.getMainLooper()).post {
                            Toast.makeText(app, "已记餐 +${grant.totalPoints} 分", Toast.LENGTH_SHORT).show()
                        }
                    }
                }
                is com.self.phonetodo.data.MealLifecycleEvent.Deleted -> {
                    rewardRepository.revokeForMealDeleted(event.record.id)
                }
            }
        }
        mealRepository.onMealsSynced = synced@{ records ->
            if (!runtime.active) return@synced
            records.filter { it.deletedAt != null }.forEach { deleted ->
                rewardRepository.revokeForMealDeleted(deleted.id)
            }
        }
        articleRepository.onDataMutated = changed@{ triggerSync ->
            if (!runtime.active) return@changed
            if (triggerSync) cloud?.edited("articles")
        }
        dietGuideRepository.onDataMutated = changed@{ triggerSync ->
            if (!runtime.active) return@changed
            reminderScheduler.rescheduleDaily()
            if (triggerSync) cloud?.edited("diet")
        }


        usageRepository.refresh()
        runtime.activate()
        NotificationHelper.retireDietNotices(app)
        deleteJob = pluginScope.launch(Dispatchers.IO) { dietGuideRepository.runDeleteQueue() }
        val legacyReflectionTime = settingsRepository.settings.value.reflectionReminderTime
        if (journalRepository.data.value.reflectionReminderUpdatedAt == 0L && legacyReflectionTime != null) {
            journalRepository.migrateLegacyReflectionReminder(legacyReflectionTime)
            val migrated = settingsRepository.update { it.copy(reflectionReminderTime = null) }
            lastKnownReflectionTime = effectiveReflectionReminderTime(journalRepository.data.value, migrated)
        }
        focus.reminders = ReminderCoordinator(focus, settingsRepository, reminderScheduler, unlockBannerController, this).also { it.start() }
        focus.activate()
        syncIfStale(minIntervalMs = 0L)
        settleYesterdayPhoneRewards(force = false)
        settleCompletedFitnessWeeks()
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
            if (::focus.isInitialized) focus.disable()
            runtime.disable(cancelNetwork = {
                deleteJob?.cancel()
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

    override fun onActivityPause(activity: ComponentActivity) {
        if (runtime.active) {
            fiveMinuteStartupRepository.setAppVisible(false)
            focus.setActivityVisible(false)
            focus.reminders?.activity(false)
        }
    }

    override fun onActivityResume(activity: ComponentActivity) {
        if (!activatedFlag || !enabledFlag) return
        fiveMinuteStartupRepository.setAppVisible(true)
        NotificationHelper.cancelFiveMinuteStartupChoice(activity)
        focus.setActivityVisible(true)
        focus.reminders?.activity(true)
        hasOverlayPermState = XiaomiPermissionHelper.hasOverlayPermission(activity)
        resumeTickState++
        focus.refresh(true)
        fiveMinuteStartupRepository.tick(java.time.LocalDate.now().toString())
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
        val fromReminder = ReminderEntry.consume(app, intent)
        if (fromReminder) {
            onActivate(app)
            focus.reminders?.entry()
            requestedOverlayState = null
            requestedTabState = null
            requestedTodoIdState = null
            requestedMealCaptureState = null
        }
        var matched = false
        val tabExtra = intent.getStringExtra(PhoneTodoComponentNames.EXTRA_OPEN_TAB)
            ?: intent.getStringExtra(LEGACY_EXTRA_OPEN_TAB)
        when (tabExtra) {
            "focus" -> { requestedOverlayState = OverlayPage.FOCUS; matched = true }
            "stats" -> {
                requestedOverlayState = OverlayPage.STATS
                matched = true
            }
            "habits" -> {
                requestedOverlayState = OverlayPage.HABITS
                matched = true
            }
            "plans" -> {
                requestedTabState = MainTab.PLANS
                matched = true
            }
            "meals", "diet", "dietNotices" -> {
                requestedNotices = tabExtra == "dietNotices"
                requestedTabState = MainTab.MEALS
                matched = true
            }
            "thoughts", "memos" -> {
                requestedTabState = MainTab.THOUGHTS
                matched = true
            }
            "reflections", "journals", "diary" -> {
                val date = PlannerEngine.parseDayKeyOrNull(intent.getStringExtra(PhoneTodoComponentNames.EXTRA_REFLECTION_DAY))
                val today = java.time.LocalDate.now()
                requestedReflectionDay = (date?.takeIf { it.year >= 1900 && it <= today } ?: today).toString()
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
            if (fromReminder) {
                val request = reminderScheduler.mealRequest(System.currentTimeMillis(), automatic = false)
                if (request != null && request.slot.key == intent.getStringExtra(ReminderEntry.SLOT) &&
                    request.slot.type == mealCaptureType) {
                    requestedMealCaptureState = request to intent.getBooleanExtra(ReminderEntry.PREVIEWED, false)
                }
            }
            intent.removeExtra(PhoneTodoComponentNames.EXTRA_MEAL_CAPTURE_TYPE)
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
        if (runtime.active) requireTodoRepository().data.value.activeTodos().firstOrNull { it.id == todoId } else null

    override fun toggleTodoDone(todoId: String) {
        if (findActiveTodo(todoId) != null) todoRepository.toggleTodoDone(todoId)
    }

    override fun snoozeReminder(todoId: String, minutes: Long) {
        if (findActiveTodo(todoId) != null) todoRepository.snoozeReminder(todoId, minutes)
    }

    override fun snoozeReflectionReminder(minutes: Long) {
        if (!runtime.active) return
        reminderScheduler.snoozeReflection(minutes)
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
        focus.screenOff()
        usageRepository.recordScreenOff()
        refreshWidgetAsync()
    }

    override fun onPhoneUnlocked(nowMs: Long) {
        if (!activatedFlag || !enabledFlag) return
        usageRepository.recordUnlock(nowMs)
        focus.unlock(nowMs)
        refreshWidgetAsync()
    }

    override fun ensureUsageActiveIfInteractive(interactiveAndUnlocked: Boolean) {
        if (activatedFlag && enabledFlag) {
            usageRepository.ensureActiveSessionIfInteractive(interactiveAndUnlocked)
        }
    }

    override fun refreshDailyReminders() {
        if (runtime.active) reminderScheduler.refreshDaily()
    }

    override fun onDailyAlarm() {
        if (!runtime.active) return
        focus.refresh(true)
        settingsRepository.updateFocus(rewardRepository)
        settleCompletedFitnessWeeks()
        // Fire due local daily reminders (reflection, habits, 3 meals) immediately & synchronously
        // while inside the alarm broadcast — never block on network I/O when screen is off!
        reminderScheduler.syncAll(fireMissed = true)
        if (driveTodo) syncIfStale(minIntervalMs = 10_000L)
    }

    override fun onWeeklyReportAlarm() {
        if (!runtime.active) return
        val now = System.currentTimeMillis()
        val zone = ZoneId.systemDefault()
        if (!com.self.phonetodo.domain.WeeklyReportEngine.shouldGenerateAt(now, zone)) return
        val weekKey = PlannerEngine.weekKeyOfDay(Instant.ofEpochMilli(now).atZone(zone).toLocalDate().toString())
        val report = com.self.phonetodo.domain.WeeklyReportEngine.report(
            currentWeekKey = weekKey,
            journal = journalRepository.data.value,
            focus = focus.state.value.data,
            rewards = rewardRepository.data.value,
        )
        NotificationHelper.showWeeklyReport(this.appRef ?: return, report)
    }

    override fun onPeriodicTick() {
        if (!activatedFlag || !enabledFlag) return
        focus.refresh(System.currentTimeMillis() - focus.state.value.lastCheck > 15 * 60_000)
        usageRepository.refresh()
        syncReminders(fireMissed = true)
        settleYesterdayPhoneRewards(force = false)
        settleCompletedFitnessWeeks()
    }

    @Volatile
    private var settlingFitness = false

    fun settleCompletedFitnessWeeks(nowMs: Long = System.currentTimeMillis()): Int {
        if (!activatedFlag || !enabledFlag || settlingFitness) return 0
        settlingFitness = true
        return try {
            val todayKey = PlannerEngine.todayDayKey(nowMs)
            val result = rewardRepository.settleCompletedFitnessWeeks(
                checkins = journalRepository.data.value.dailyCheckins,
                todayKey = todayKey,
                nowMs = nowMs,
            )
            result.newEntries.sumOf { it.pointsDelta }
        } finally {
            settlingFitness = false
        }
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
            focusUnlockGoal = focus.state.value.data.settings.let { it.enabled && it.unlockGoal != null },
        )
        return result.totalPoints
    }

    override fun refreshUsageOverview(nowMs: Long): UsageOverview =
        if (runtime.active) usageRepository.refresh(nowMs) else UsageOverview()

    override fun activePendingTodos(): List<Todo> =
        if (runtime.active) requireTodoRepository().data.value.activeTodos().filter { !it.done } else emptyList()

    @Synchronized
    private fun syncIfStale(minIntervalMs: Long, onlyIfMissed: Boolean = false) {
        if (!activatedFlag || !enabledFlag) return
        val now = System.currentTimeMillis()
        if (driveTodo && ReminderCalculator.needsPullBeforeMissedReminders(
                todoRepository.data.value.todos, now, lastReminderPullAt, minIntervalMs, onlyIfMissed)) {
            if (reminderSyncJob?.isActive == true) {
                refreshDailyReminders()
                return
            }
            lastReminderPullAt = now
            // Local daily reminders must not wait for the pre-delivery todo pull.
            refreshDailyReminders()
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
            if (enabledFlag) {
                refreshDailyReminders()
                ensureMonitorServiceRunning(activity)
            }
        }

        LaunchedEffect(Unit) {
            hasOverlayPermState = XiaomiPermissionHelper.hasOverlayPermission(activity)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !XiaomiPermissionHelper.hasNotificationPermission(activity) &&
                !activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)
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
                requestedReflectionDay = requestedReflectionDay,
                onReflectionDayConsumed = { day -> if (requestedReflectionDay == day) requestedReflectionDay = null },
                requestedNotices = requestedNotices,
                onRequestedTabConsumed = { requestedTabState = null; requestedNotices = false },
                requestedOverlay = requestedOverlayState,
                onRequestedOverlayConsumed = { requestedOverlayState = null },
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
    requestedReflectionDay: String?,
    onReflectionDayConsumed: (String) -> Unit,
    requestedNotices: Boolean,
    onRequestedTabConsumed: () -> Unit,
    requestedOverlay: OverlayPage?,
    onRequestedOverlayConsumed: () -> Unit,
    requestedTodoId: String?,
    onRequestedTodoIdConsumed: () -> Unit,
    requestedMealCapture: Pair<MealRequest, Boolean>?,
    onRequestedMealCaptureConsumed: () -> Unit,
) {
    val todoData by plugin.todoRepository.data.collectAsState()
    val journalData by plugin.journalRepository.data.collectAsState()
    val rewardData by plugin.rewardRepository.data.collectAsState()
    val startupSession by plugin.fiveMinuteStartupRepository.session.collectAsState()
    // Tag the specific ledger revision produced by a gesture. Never retain an old ledger.
    var localScore by remember { mutableStateOf(WeakReference(rewardData)) }
    fun noteScoreChange() {
        localScore = WeakReference(plugin.rewardRepository.data.value)
    }
    val thoughtData by plugin.thoughtRepository.data.collectAsState()
    val drive = (host.application as? com.self.toolbox.pluginapi.CloudOwner)?.cloud
    val mealData by plugin.mealRepository.data.collectAsState()
    val articleData by plugin.articleRepository.data.collectAsState()
    val symptomData by plugin.symptomRepository.data.collectAsState()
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
    var currentTab by rememberSaveable { mutableStateOf(MainTab.TODOS) }
    val quickDraft = remember { mutableStateOf("") }
    var privacyPeek by rememberSaveable { mutableStateOf(false) }
    var todoRange by rememberSaveable { mutableIntStateOf(0) }
    var todoPagerProgress by remember { mutableFloatStateOf(todoRange.toFloat()) }
    var mealsActiveTab by rememberSaveable { mutableIntStateOf(0) }
    var mealsPagerProgress by remember { mutableFloatStateOf(mealsActiveTab.toFloat()) }
    var thoughtSubTab by rememberSaveable { mutableIntStateOf(0) }
    var thoughtPagerProgress by remember { mutableFloatStateOf(thoughtSubTab.toFloat()) }
    var articleReaderOpen by remember { mutableStateOf(false) }
    var selectedMealDate by rememberSaveable { mutableStateOf(PlannerEngine.todayDayKey()) }
    var lastObservedMealToday by remember { mutableStateOf(PlannerEngine.todayDayKey()) }
    var review by remember { mutableStateOf<CaptureReview?>(null) }
    var pendingCaptureCardId by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingCaptureMealKey by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingCaptureFilePath by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingCaptureDateKey by rememberSaveable { mutableStateOf<String?>(null) }
    var measuredDockHeightDp by remember { mutableStateOf(80.dp) }
    var overlayPage by remember { mutableStateOf(OverlayPage.NONE) }
    var habitsReturnPage by remember { mutableStateOf(OverlayPage.NONE) }
    var pendingRuleCreateKind by remember { mutableStateOf<RewardTriggerKind?>(null) }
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
    var selectedPlanColumn by rememberSaveable { mutableStateOf("now") }
    var editingPlanDraft by remember { mutableStateOf<Plan?>(null) }
    var editingPlanColumn by remember { mutableStateOf("now") }
    var pendingDeletePlan by remember { mutableStateOf<Plan?>(null) }

    var showMealSettingsSheet by remember { mutableStateOf(false) }
    var showBotCommandSheet by remember { mutableStateOf(false) }

    var activeViewedDay by remember { mutableStateOf(PlannerEngine.todayDayKey()) }
    var localRequestedReflectionDay by remember { mutableStateOf<String?>(null) }

    val todayKey = remember(nowMillis) { PlannerEngine.todayDayKey(nowMillis) }
    val yesterdayKey = remember(todayKey) { PlannerEngine.shiftDayKey(todayKey, -1L) }

    val coordinator = remember(plugin) {
        TodoCoordinator(
            todoRepository = plugin.todoRepository,
            journalRepository = plugin.journalRepository,
            rewardRepository = plugin.rewardRepository,
            settingsRepository = plugin.settingsRepository,
            reminderScheduler = object : com.self.phonetodo.coordinators.ReminderPort {
                override fun refreshDaily() = plugin.reminderScheduler.refreshDaily()
                override fun snoozeReflection(minutes: Long, nowMs: Long) =
                    plugin.reminderScheduler.snoozeReflection(minutes, nowMs)
                override fun syncAll(fireMissed: Boolean) = plugin.reminderScheduler.syncAll(fireMissed)
            },
        )
    }

    fun handleSendPlanToToday(plan: Plan) {
        Toast.makeText(activity, coordinator.sendPlanToToday(plan), Toast.LENGTH_SHORT).show()
    }

    fun openHabits(from: OverlayPage = OverlayPage.NONE) {
        habitsReturnPage = from
        overlayPage = OverlayPage.HABITS
    }

    fun openStatsOverlay() {
        plugin.usageRepository.refresh()
        overlayPage = OverlayPage.STATS
    }

    fun handleToggleTodo(id: String) {
        val outcome = coordinator.toggleTodo(id)
        noteScoreChange()
        if (outcome == null) return
        actionBanner = ActionBannerState(
            id = System.nanoTime(),
            message = outcome.message,
            actionLabel = outcome.actionLabel,
            onAction = outcome.onAction,
            completion = true,
        )
    }

    fun handleToggleHabit(id: String, day: String) {
        coordinator.toggleHabit(id, day)
        noteScoreChange()
    }

    fun addCustomEntry(title: String, pts: Int, detail: String) {
        coordinator.addCustomBonus(title, pts, detail, todayKey).onSuccess { outcome ->
            noteScoreChange()
            actionBanner = ActionBannerState(
                id = System.nanoTime(),
                message = outcome.message,
                actionLabel = outcome.actionLabel,
                onAction = outcome.onAction,
            )
        }.onFailure { err ->
            Toast.makeText(activity, err.message ?: "记录失败", Toast.LENGTH_SHORT).show()
        }
    }

    fun triggerManualRule(rule: RewardRule) {
        coordinator.triggerManualRule(rule, todayKey).onSuccess { outcome ->
            noteScoreChange()
            actionBanner = ActionBannerState(
                id = System.nanoTime(),
                message = outcome.message,
                actionLabel = outcome.actionLabel,
                onAction = outcome.onAction,
            )
        }.onFailure { err ->
            Toast.makeText(activity, err.message ?: "暂时无法记分", Toast.LENGTH_SHORT).show()
        }
    }

    fun setReflectionTime(time: String?) {
        coordinator.setReflectionTime(time)
    }

    fun handleSnoozeReflection() {
        val now = System.currentTimeMillis()
        val zone = ZoneId.systemDefault()
        val endOfDay = Instant.ofEpochMilli(now).atZone(zone).toLocalDate().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val target = com.self.phonetodo.domain.computeReflectionSnoozeUntil(now, zone = zone)
        coordinator.snoozeReflectionReminder(nowMs = now)
        val msg = if (target < endOfDay) "已延后 30 分钟提醒（今日仍待完成）" else "今晚不再提醒（今日仍待完成）"
        Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
    }

    fun handleOpenTodayReflection() {
        NotificationHelper.cancelReflection(activity)
        localRequestedReflectionDay = todayKey
        currentTab = MainTab.REFLECTIONS
        overlayPage = OverlayPage.NONE
    }

    fun setMealReminderTime(mealType: MealType, time: String?) {
        coordinator.setMealReminderTime(mealType, time)
    }

    fun resolveMealCapturedAt(targetDateKey: String): Long =
        coordinator.resolveMealCapturedAt(targetDateKey)

    fun saveMealCapture(
        type: MealType,
        targetDate: String,
        fallbackError: String,
        cardId: String?,
        onSavedCleanup: (() -> Unit)? = null,
        compress: () -> Result<ByteArray>,
    ) {
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                compress().mapCatching { bytes ->
                    if (cardId != null) plugin.mealRepository.replaceMealPhoto(cardId, bytes)
                    else plugin.mealRepository.addCapturedMeal(
                        mealType = type,
                        jpegBytes = bytes,
                        capturedAt = resolveMealCapturedAt(targetDate),
                    )
                }
            }
            result.onSuccess {
                onSavedCleanup?.invoke()
                Toast.makeText(activity, "已保存", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                Toast.makeText(activity, fallbackError, Toast.LENGTH_SHORT).show()
            }
        }
    }

    val mealCameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        plugin.focus.reminders?.returned()
        val path = pendingCaptureFilePath
        val type = MealType.fromKey(pendingCaptureMealKey) ?: MealType.SNACK
        val targetDate = pendingCaptureDateKey ?: todayKey
        val cardId = pendingCaptureCardId
        pendingCaptureCardId = null
        pendingCaptureFilePath = null
        pendingCaptureMealKey = null
        pendingCaptureDateKey = null
        val file = path?.let(::File)
        if (success && file != null && file.isFile) {
            saveMealCapture(
                type = type,
                targetDate = targetDate,
                fallbackError = if (cardId == null) "处理照片失败" else "补照失败，请检查原记录后重试",
                cardId = cardId,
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
        plugin.focus.reminders?.returned()
        val type = MealType.fromKey(pendingCaptureMealKey) ?: MealType.SNACK
        val targetDate = pendingCaptureDateKey ?: todayKey
        val cardId = pendingCaptureCardId
        pendingCaptureCardId = null
        pendingCaptureMealKey = null
        pendingCaptureDateKey = null
        if (uri != null) {
            saveMealCapture(type, targetDate, if (cardId == null) "读取相册照片失败" else "补照失败，请检查原记录后重试", cardId) {
                MealImageProcessor.compressUri(activity, uri)
            }
        }
    }

    fun launchMealCamera(mealType: MealType, targetDateKey: String = selectedMealDate, cardId: String? = null) {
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
        pendingCaptureCardId = cardId
        pendingCaptureMealKey = mealType.key
        pendingCaptureFilePath = file.absolutePath
        pendingCaptureDateKey = targetDateKey
        runCatching {
            plugin.focus.reminders?.media(true)
            mealCameraLauncher.launch(uri)
        }.onFailure {
            plugin.focus.reminders?.returned()
            pendingCaptureMealKey = null
            pendingCaptureCardId = null
            pendingCaptureFilePath = null
            pendingCaptureDateKey = null
            runCatching { file.delete() }
            Toast.makeText(activity, "无法打开系统相机，请改用相册选择", Toast.LENGTH_SHORT).show()
        }
    }

    fun launchMealGallery(mealType: MealType, targetDateKey: String = selectedMealDate, cardId: String? = null) {
        pendingCaptureCardId = cardId
        pendingCaptureMealKey = mealType.key
        pendingCaptureDateKey = targetDateKey
        runCatching {
            plugin.focus.reminders?.media(false)
            mealGalleryLauncher.launch("image/*")
        }.onFailure {
            plugin.focus.reminders?.returned()
            pendingCaptureMealKey = null
            pendingCaptureCardId = null
            pendingCaptureDateKey = null
            Toast.makeText(activity, "无法打开系统相册", Toast.LENGTH_SHORT).show()
        }
    }


    fun take(type: MealType, day: String, camera: Boolean, id: String?) {
        if (Interruptions.inCall(activity)) return
        if (camera) launchMealCamera(type, day, id) else launchMealGallery(type, day, id)
    }

    fun reviewPhoto(
        type: MealType, day: String, camera: Boolean, previewed: Boolean,
        explicit: String? = null, request: MealRequest? = null,
    ) {
        if (Interruptions.inCall(activity)) return
        val cards = (request?.cards ?: plugin.mealRepository.data.value.textCards(day, type))
            .filter { explicit == null || explicit == it.id }
        if (explicit != null && cards.isEmpty()) return
        val notes = if (previewed) emptyList() else plugin.dietGuideRepository.data.value.activeNotices().map { it.text }
        if (notes.isEmpty() && cards.size <= 1) {
            if (request != null) plugin.reminderScheduler.markMeal(request)
            take(type, day, camera, cards.singleOrNull()?.id)
        } else review = CaptureReview(type, day, camera, cards, notes, request)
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

    fun flushAndDismissEditors(keepTodoId: String? = null): Boolean {
        val keepActiveTodo = keepTodoId != null && showTodoEditor && editingTodo?.id == keepTodoId
        // Strict invariant: every flushed editor is immediately dismissed/unmounted below;
        // any editor intentionally kept mounted (keepActiveTodo) is excluded from flushing.
        try {
            editorFlushRegistry.flushAll(excludeKey = if (keepActiveTodo) keepTodoId else null)
        } catch (_: Exception) {
            Toast.makeText(activity, "未保存，草稿已保留，请重试", Toast.LENGTH_LONG).show()
            return false
        }
        review = null
        showThoughtEditor = false
        editingThought = null
        showRewardEditor = false
        editingRewardItem = null
        editingPlanDraft = null
        pendingDeletePlan = null
        showMealSettingsSheet = false
        showBotCommandSheet = false
        reschedulingTodo = null
        if (!keepActiveTodo) {
            showTodoEditor = false
            editingTodo = null
            returnToParentTodoId = null
        }
        return true
    }

    LaunchedEffect(requestedTab) {
        if (requestedTab != null) {
            if (!flushAndDismissEditors()) return@LaunchedEffect
            currentTab = requestedTab
            if (requestedTab == MainTab.MEALS) mealsActiveTab = if (requestedNotices) com.self.phonetodo.ui.meals.MealPage.NOTICES.ordinal else 0
            if (requestedTab == MainTab.THOUGHTS) thoughtSubTab = 0
            overlayPage = OverlayPage.NONE
            if (requestedTab == MainTab.TODOS) {
                todoRange = 0
            } else if (requestedTab == MainTab.REFLECTIONS) {
                nowMillis = System.currentTimeMillis()
            }
            onRequestedTabConsumed()
        }
    }

    LaunchedEffect(requestedMealCapture) {
        if (requestedMealCapture != null) {
            if (!flushAndDismissEditors()) return@LaunchedEffect
            currentTab = MainTab.MEALS
            overlayPage = OverlayPage.NONE
            mealsActiveTab = 0
            val (request, previewed) = requestedMealCapture
            selectedMealDate = request.slot.day
            onRequestedMealCaptureConsumed()
            if (plugin.reminderScheduler.mealRequest(System.currentTimeMillis(), false) == request) {
                reviewPhoto(request.slot.type, request.slot.day, true, previewed, request = request)
            }
        }
    }

    review?.let { capture ->
        fun valid(): Boolean = !Interruptions.inCall(activity) && (capture.request == null ||
            plugin.reminderScheduler.mealRequest(System.currentTimeMillis(), false) == capture.request)
        LaunchedEffect(capture) {
            if (valid()) capture.request?.let { plugin.reminderScheduler.markMeal(it) }
            while (valid()) delay(250)
            if (review == capture) review = null
        }
        ReviewPhoto(capture, close = {
            review = null
            capture.request?.let { plugin.reminderScheduler.markMeal(it, skipped = true) }
        }) { id ->
            review = null
            if (valid()) take(capture.type, capture.day, capture.camera, id)
        }
    }

    LaunchedEffect(requestedOverlay) {
        if (requestedOverlay != null) {
            if (!flushAndDismissEditors()) return@LaunchedEffect
            when (requestedOverlay) {
                OverlayPage.HABITS -> openHabits()
                OverlayPage.FOCUS -> overlayPage = OverlayPage.FOCUS
                else -> openStatsOverlay()
            }
            onRequestedOverlayConsumed()
        }
    }

    LaunchedEffect(requestedTodoId, todoData) {
        if (requestedTodoId != null) {
            val alreadyEditingTarget = showTodoEditor && editingTodo?.id == requestedTodoId
            if (!flushAndDismissEditors(keepTodoId = if (alreadyEditingTarget) requestedTodoId else null)) return@LaunchedEffect
            val latestTodos = plugin.requireTodoRepository().data.value.activeTodos()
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

    val anyEditorOpen = showTodoEditor || showThoughtEditor || showRewardEditor || showMealSettingsSheet || showBotCommandSheet || editingPlanDraft != null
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
    CompositionLocalProvider(
        LocalEditorDraftFlushRegistry provides editorFlushRegistry,
        LocalScoreMotion provides (localScore.get() === rewardData),
    ) {
    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background,
        contentColor = MaterialTheme.colorScheme.onBackground,
    ) {
    Box(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding(),
        ) {
            val activeTodosForBar = remember(todoData) { todoData.activeTodos() }
            val todosByIdForBar = remember(activeTodosForBar) { activeTodosForBar.associateBy { it.id } }
            val todayPendingCount = remember(activeTodosForBar, todayKey, todosByIdForBar) {
                activeTodosForBar.count { !it.done && PlannerEngine.todoRangeIndex(it, todayKey, todosByIdForBar) == 0 }
            }
            val allPendingCount = remember(activeTodosForBar) {
                activeTodosForBar.count { !it.done }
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
            val selectedDayMealCount = remember(mealData, symptomData, selectedMealDate) {
                mealData.recordsForDate(selectedMealDate).size + symptomData.records.count { it.deletedAt == null && it.occurredAt.take(10) == selectedMealDate }
            }
            val leafPlanCount = remember(activePlans) {
                activePlans.count {
                    it.status != PlanStatus.ARCHIVED && (it.stage != null || it.weight != null && !it.pinned)
                }
            }
            val rewardBalance = remember(rewardData) { rewardData.availableBalance() }

            TodoMainTopBar(
                state = TopBarState(
                    currentTab = currentTab,
                    todayPendingCount = todayPendingCount,
                    thisWeekCount = thisWeekCount,
                    allPendingCount = allPendingCount,
                    todoPagerProgress = todoPagerProgress,
                    leafPlanCount = leafPlanCount,
                    canAddPlanLeaf = true,
                    mealCounts = remember(dietGuideData, selectedDayMealCount) {
                        with(dietGuideData) {
                            listOf(selectedDayMealCount, activeIngredients().size, activeSeasonings().size,
                                activeRecipes().size, activeNotices().size, activeMinefields().size)
                        }
                    },
                    mealsPagerProgress = mealsPagerProgress,
                    activeThoughtCount = activeThoughts.size,
                    activeArticleCount = activeArticles.size,
                    thoughtPagerProgress = thoughtPagerProgress,
                    todayFormatted = todayFormatted,
                    rewardBalance = rewardBalance,
                    addingTodo = showTodoEditor && editingTodo == null,
                ),
                pluginMenu = { LocalToolboxPluginMenu.current.invoke() },
                onOpenPluginSwitcher = { host.openPluginSwitcher() },
                onSelectTodoRange = { todoRange = it },
                onAddTodo = {
                    returnToParentTodoId = null
                    editingTodo = null
                    todoEditorDefaultPlanId = null
                    showTodoEditor = true
                },
                onAddTheme = {
                    editingPlanColumn = "now"
                    editingPlanDraft = Plan(id = "", title = "", parentId = null, color = "pine")
                },
                onAddPlan = {
                    val targetParent = selectedPlanCategoryId?.takeIf { id ->
                        activePlans.any { it.id == id && it.status != PlanStatus.ARCHIVED }
                    }
                    editingPlanColumn = if (targetParent == null) "now" else selectedPlanColumn
                    editingPlanDraft = Plan(id = "", title = "", parentId = targetParent, stage = editingPlanColumn, weight = "secondary")
                },
                onSelectMealsTab = { mealsActiveTab = it },
                onSelectThoughtSubTab = { thoughtSubTab = it },
                onOpenStats = ::openStatsOverlay,
                onOpenSettings = { overlayPage = OverlayPage.SETTINGS },
            )

            val pageBottomPadding = measuredDockHeightDp + 16.dp
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when (currentTab) {
                    MainTab.TODOS -> TodoScreen(
                        data = todoData,
                        rewardData = rewardData,
                        settings = settings,
                        today = todayKey,
                        range = todoRange,
                        onRangeChange = { todoRange = it },
                        privacyPeek = privacyPeek,
                        onPrivacy = { privacyPeek = !privacyPeek },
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
                        manageHabits = { openHabits() },
                        checkHabit = ::handleToggleHabit,
                        updateHabitReminder = { habit, nextTime ->
                            plugin.todoRepository.updateHabit(habit.copy(reminderTime = nextTime))
                        },
                        focusContent = {
                            FocusCard(
                                plugin.focus, settings.focusTracker, privacyPeek,
                                open = { overlayPage = OverlayPage.FOCUS },
                                startFiveMinute = todoData.activeTodos().firstOrNull { !it.done }?.let { task ->
                                    {
                                        plugin.fiveMinuteStartupRepository.start(task.id)
                                        Toast.makeText(activity, "已开始 5 分钟启动", Toast.LENGTH_SHORT).show()
                                    }
                                },
                            )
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
                        startupSession = startupSession,
                        onTickFiveMinute = { plugin.fiveMinuteStartupRepository.tick(todayKey) },
                        onChooseFiveMinuteFormal = { enterFormal ->
                            val startup = plugin.fiveMinuteStartupRepository.chooseFormalFocus(enterFormal)
                            if (enterFormal && startup != null) {
                                // Count the completed startup block only after the
                                // user explicitly chooses formal focus, then start
                                // the configured formal round for the bound task.
                                plugin.focus.recordStartupFocus(
                                    todoId = startup.todoId,
                                    startedAt = startup.startedAt,
                                    endedAt = startup.endsAt,
                                )
                                val minutes = plugin.focus.state.value.prefs.minutes ?: 25
                                plugin.focus.start(minutes, plugin.focus.state.value.prefs.restrict)
                                overlayPage = OverlayPage.FOCUS
                            }
                        },
                        onFailFiveMinute = {
                            plugin.fiveMinuteStartupRepository.fail()
                            NotificationHelper.cancelFiveMinuteStartupChoice(activity)
                        },
                    )

                    MainTab.PLANS -> PlanScreen(
                        actions = plugin.planActions,
                        data = todoData,
                        quickDraft = quickDraft,
                        expandSubplansByDefault = settings.plansExpandSubplansByDefault,
                        openCreateTrigger = 0,
                        bottomPadding = pageBottomPadding,
                        selectedCategoryId = selectedPlanCategoryId,
                        onSelectCategory = { selectedPlanCategoryId = it },
                        onOpenPlanEditor = { plan, column ->
                            editingPlanColumn = column
                            editingPlanDraft = plan
                        },
                        onRequestDeletePlan = { pendingDeletePlan = it },
                        send = ::handleSendPlanToToday,
                    )

                    MainTab.MEALS -> MealsScreenContent(
                        symptomData = symptomData,
                        onSaveSymptom = { draft, remove -> plugin.symptomRepository.edit(draft, remove) },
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
                        onCaptureCamera = { mealType -> reviewPhoto(mealType, selectedMealDate, true, previewed = false) },
                        onPickGallery = { mealType -> reviewPhoto(mealType, selectedMealDate, false, previewed = false) },
                        onAttachCardPhoto = { record, camera ->
                            reviewPhoto(record.resolvedMealType(), record.dateKey, camera, false, record.id)
                        },
                        onUpdateNote = { mealId, note ->
                            plugin.mealRepository.updateNote(mealId, note)
                        },
                        onUpdateMeal = { mealId, mealType, note, capturedAt ->
                            plugin.mealRepository.updateMeal(mealId, mealType, note, capturedAt)
                        },
                        onDeleteMeal = { mealId ->
                            plugin.mealRepository.deleteMeal(mealId)
                        },
                        onSetMealReminder = ::setMealReminderTime,
                        onOpenSettings = { showMealSettingsSheet = true },
                        onSyncNow = {
                            if (listOf("meals", "diet", "symptoms").none { drive?.active(it) == true }) host.openToolboxSettings()
                            else if (!isMealSyncing && drive != null) scope.launch {
                                isMealSyncing = true
                                try { drive.sync() } finally { isMealSyncing = false }
                            }
                        },
                        onCopyDietMenu = { text ->
                            val clipboard = activity.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("饮食清单", text))
                            Toast.makeText(activity, "已复制", Toast.LENGTH_SHORT).show()
                        },
                        onQuickAddMinefield = { name, reaction, severity ->
                            plugin.dietGuideRepository.saveItem(
                                com.self.phonetodo.model.DietItem(
                                    id = com.self.phonetodo.domain.newDietId("dit"), kind = "minefield",
                                    name = name, safety = "avoid", severity = severity, reaction = reaction,
                                ),
                            )
                            Toast.makeText(activity, "已保存", Toast.LENGTH_SHORT).show()
                        },
                        services = remember(plugin, coordinator, selectedMealDate) {
                            DietServices(
                                plugin.dietGuideActions, plugin.mealActions, plugin.mealMediaPort,
                                { date -> coordinator.resolveMealCapturedAt(date) },
                                { type, camera -> reviewPhoto(type, selectedMealDate, camera, true) },
                                { camera -> if (camera == null) plugin.focus.reminders?.returned() else plugin.focus.reminders?.media(camera) },
                            )
                        },
                        nowMillis = nowMillis,
                    )

                    MainTab.REFLECTIONS -> {
                        val todayThoughtTitles = remember(activeThoughts, todoData.memos, todayKey) {
                            val fromThoughts = activeThoughts.filter {
                                com.self.phonetodo.domain.PlannerEngine.todayDayKey(it.updatedAt) == todayKey ||
                                    com.self.phonetodo.domain.PlannerEngine.todayDayKey(it.createdAt) == todayKey
                            }.mapNotNull { it.title.trim().takeIf(String::isNotEmpty) }
                            val fromMemos = todoData.memos.filter { memo ->
                                memo.deletedAt == null && (
                                    com.self.phonetodo.domain.PlannerEngine.todayDayKey(memo.updatedAt) == todayKey ||
                                        com.self.phonetodo.domain.PlannerEngine.todayDayKey(memo.createdAt) == todayKey ||
                                        (memo.archivedAt != null && com.self.phonetodo.domain.PlannerEngine.todayDayKey(memo.archivedAt) == todayKey)
                                    )
                            }.mapNotNull { it.content.trim().lineSequence().firstOrNull()?.take(24)?.takeIf(String::isNotEmpty) }
                            (fromThoughts + fromMemos).distinct()
                        }
                        val todayThoughtSummary = when (todayThoughtTitles.size) {
                            0 -> "推进思考栏内容"
                            1 -> "推进《${todayThoughtTitles.first()}》"
                            else -> "推进《${todayThoughtTitles.first()}》等 ${todayThoughtTitles.size} 项"
                        }
                        com.self.phonetodo.ui.journal.ReflectionsScreen(
                        actions = plugin.reflectionActions,
                        todayKey = todayKey,
                        requestedDay = localRequestedReflectionDay ?: requestedReflectionDay,
                        onDayConsumed = {
                            if (localRequestedReflectionDay != null) {
                                localRequestedReflectionDay = null
                            } else {
                                requestedReflectionDay?.let(onReflectionDayConsumed)
                            }
                        },
                        schedule = plugin.reminderScheduler.dailySchedule.collectAsState().value,
                        retrySchedule = plugin.reminderScheduler::refreshDaily,
                        testReminder = {
                            val posted = NotificationHelper.showReflection(activity, java.time.LocalDate.now(), test = true)
                            host.showToast(if (posted) "已提交通知，请查看通知栏" else "未能提交通知，请检查通知设置")
                        },
                        bottomPadding = pageBottomPadding,
                        drafts = plugin.reflectionDrafts,
                        checkinDrafts = plugin.checkinDrafts,
                        focusSummary = { day ->
                            if (!privacyPeek) {
                                val checkin = journalData.activeDailyCheckin(day)
                                FocusSummary(
                                    plugin.focus,
                                    day,
                                    (checkin?.aerobicMinutes ?: 0) + (checkin?.anaerobicMinutes ?: 0),
                                )
                            }
                        },
                        setTime = ::setReflectionTime,
                        onSaveDailyCheckin = { day, breath, aerobic, anaerobic, exerciseItems, strength, markCompleted ->
                            val wasCompleted = com.self.phonetodo.domain.isReflectionCompleted(journalData, day)
                            val inferredStrength = strength ?: if (anaerobic != null) anaerobic > 0 else null
                            val saved = coordinator.saveDailyReflectionCheckin(
                                dateKey = day,
                                breathSeverity = breath,
                                aerobicMinutes = aerobic,
                                anaerobicMinutes = anaerobic,
                                exerciseItems = exerciseItems,
                                strengthDone = inferredStrength,
                                markCompleted = markCompleted,
                            )
                            checkNotNull(saved)
                            if (markCompleted) plugin.rewardRepository.awardReflection(day)
                            val exerciseMinutes = (aerobic ?: 0) + (anaerobic ?: 0)
                            if (exerciseMinutes > 0 || (anaerobic ?: 0) > 0) {
                                plugin.rewardRepository.settleDailyExercise(day, exerciseMinutes, anaerobic ?: 0)
                            }
                            run {
                                val msg = when {
                                    markCompleted && !wasCompleted -> "已完成今日反思"
                                    markCompleted -> "已更新今日反思"
                                    day == todayKey -> "已保留状态与运动草稿，请先填写固定反思题"
                                    else -> "已保存当日记录"
                                }
                                Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
                            }
                        },
                        onSnoozeReminder = ::handleSnoozeReflection,
                        thoughtProgressedToday = todayThoughtTitles.isNotEmpty(),
                        thoughtProgressSummary = todayThoughtSummary,
                        onOpenThoughts = {
                            currentTab = MainTab.THOUGHTS
                            thoughtSubTab = 0
                        },
                    )
                    }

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
                            if (thoughtPagerState.currentPage != clampedThoughtTab) {
                                thoughtPagerState.scrollToPage(clampedThoughtTab)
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
                                    creating = showThoughtEditor && editingThought == null,
                                    nowMillis = nowMillis,
                                    expandByDefault = settings.thoughtsExpandByDefault,
                                    bottomPadding = pageBottomPadding,
                                    onEditThought = { editingThought = it; showThoughtEditor = true },
                                    onTogglePin = { item ->
                                        plugin.thoughtRepository.togglePinned(item.id)
                                        plugin.journalRepository.saveDailyThought(
                                            todayKey,
                                            "推进《${item.title.trim().ifEmpty { "思考主题" }.take(24)}》",
                                            "yes",
                                            plugin.rewardRepository,
                                        )
                                    },
                                    onCreateNew = { editingThought = null; showThoughtEditor = true },
                                    pendingQuestions = todoData.activeMemos(),
                                    archivedQuestions = todoData.archivedMemos(),
                                    onAddQuestion = { content ->
                                        plugin.todoRepository.addMemo(content)?.let {
                                            plugin.journalRepository.saveDailyThought(todayKey, "推进《${content.trim().take(24)}》", "yes", plugin.rewardRepository)
                                        }
                                    },
                                    onUpdateQuestion = { id, content ->
                                        plugin.todoRepository.updateMemo(id, content)
                                        plugin.journalRepository.saveDailyThought(todayKey, "推进《${content.trim().take(24)}》", "yes", plugin.rewardRepository)
                                    },
                                    onArchiveQuestion = { id ->
                                        val title = todoData.activeMemos().firstOrNull { it.id == id }?.content?.trim()?.take(24)
                                            ?.takeIf { it.isNotEmpty() }?.let { "推进《$it》" } ?: "推进思考栏内容"
                                        plugin.todoRepository.archiveMemo(id)
                                        plugin.journalRepository.saveDailyThought(todayKey, title, "yes", plugin.rewardRepository)
                                    },
                                    onUnarchiveQuestion = { plugin.todoRepository.unarchiveMemo(it) },
                                    onDeleteQuestion = { plugin.todoRepository.deleteMemo(it) },
                                )
                            } else {
                                val articleProgressMap = remember(articleData.progresses) {
                                    articleData.progresses.associateBy { it.articleId }
                                }
                                com.self.phonetodo.ui.article.ArticleScreen(
                                    articles = activeArticles,
                                    progresses = articleProgressMap,
                                    pendingCommandCount = pendingBotCommandCount,
                                    bottomPadding = pageBottomPadding,
                                    resolveAssetFile = { plugin.articleRepository.assetFile(it) },
                                    onToggleRead = { plugin.articleRepository.setRead(it.id, !it.read) },
                                    onSaveReadProgress = { art, p -> plugin.articleRepository.setReadProgress(art.id, p) },
                                    onDeleteArticle = { plugin.articleRepository.deleteArticle(it.id) },
                                    onCreateArticle = { title, markdown, source, sourceUrl ->
                                        plugin.articleRepository.addArticle(title, markdown, source, sourceUrl)
                                    },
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
                                noteScoreChange()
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
                        onRedeemReward = { item, redemptionId ->
                            plugin.focus.redeemCatalogReward(item, todayKey, redemptionId = redemptionId).onSuccess { entry ->
                                noteScoreChange()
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
                        onRedeemCustomReward = { title, cost, globalUnlock, durationMinutes, idempotencyKey ->
                            plugin.focus.redeemCustomReward(
                                title = title,
                                cost = cost,
                                globalUnlock = globalUnlock,
                                durationMinutes = durationMinutes,
                                idempotencyKey = idempotencyKey,
                            ).onSuccess { entry ->
                                noteScoreChange()
                                actionBanner = ActionBannerState(
                                    id = System.nanoTime(),
                                    message = "已兑换「$title」-${-entry.pointsDelta} 分",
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

        // Centered floating navigation dock (no floating '+' FAB blocking content)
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

        if (overlayVisible) {
            BackHandler {
                overlayPage = when (overlayPage) {
                    OverlayPage.IMPORT -> OverlayPage.SETTINGS
                    OverlayPage.HABITS -> habitsReturnPage
                    else -> OverlayPage.NONE
                }
            }
        }
        if (overlayVisible) {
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
                Box(Modifier.fillMaxSize()) {
                    when (overlayPage) {
                        OverlayPage.FOCUS -> FocusPage(plugin.focus) { overlayPage = OverlayPage.NONE }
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
                            onAddHabit = { hName, freq, wds, mDays, wTarget, col, time, strong, points ->
                                plugin.todoRepository.addHabit(
                                    name = hName,
                                    frequencyKind = freq,
                                    weekdays = wds,
                                    monthDays = mDays,
                                    weeklyTarget = wTarget,
                                    color = col,
                                    reminderTime = time,
                                    strongAlert = strong,
                                    rewardPoints = points,
                                )
                            },
                            onUpdateHabit = { plugin.todoRepository.updateHabit(it) },
                            onToggleHabitCheck = ::handleToggleHabit,
                            onDeleteHabit = { plugin.todoRepository.deleteHabit(it) },
                            onBack = { overlayPage = habitsReturnPage },
                        )

                        OverlayPage.REWARD_RULES -> RewardRulesScreen(
                            rules = rewardData.activeRules(),
                            categories = todoData.activeCategories(),
                            plans = activePlans,
                            habits = todoData.activeHabits(),
                            mealReward = rewardData.mealReward,
                            fitnessGoal = rewardData.fitnessGoal,
                            pointsRules = rewardData.pointsRules,
                            onSaveUnifiedRules = { exUpdate, mealUpdate, prUpdate ->
                                exUpdate?.let { ex ->
                                    plugin.settleCompletedFitnessWeeks()
                                    plugin.rewardRepository.saveFitnessGoalSettings(
                                        exerciseType = com.self.phonetodo.model.FitnessExerciseType.AEROBIC,
                                        weeklyAerobicMinutes = ex.weeklyAerobicMinutes,
                                        weeklyStrengthSessions = 0,
                                        weeklyAerobicIdealMinutes = ex.weeklyAerobicMinutes,
                                        weeklyStrengthIdealSessions = 0,
                                        weeklyRewardEnabled = false,
                                        weeklyRewardPoints = 0,
                                        dailyRateEnabled = ex.dailyRateEnabled,
                                        dailyUnitMinutes = ex.dailyUnitMinutes,
                                        dailyUnitPoints = ex.dailyUnitPoints,
                                        anaerobicEnabled = ex.anaerobicEnabled,
                                        anaerobicMinMinutes = ex.anaerobicMinMinutes,
                                        anaerobicPoints = ex.anaerobicPoints,
                                        todayKey = todayKey,
                                    )
                                }
                                mealUpdate?.let { (enabled, points) ->
                                    plugin.rewardRepository.saveMealRewardSettings(enabled, points)
                                }
                                prUpdate?.let { pr ->
                                    plugin.rewardRepository.savePointsRules(pr)
                                }
                                Toast.makeText(activity, "已保存积分规则", Toast.LENGTH_SHORT).show()
                            },
                            initialCreateKind = pendingRuleCreateKind,
                            onInitialCreateConsumed = { pendingRuleCreateKind = null },
                            onSaveRule = { initial, rule, autoSaved ->
                                val saved = plugin.rewardRepository.saveRule(initial, rule)
                                if (saved != null && !autoSaved) {
                                    Toast.makeText(activity, "已保存", Toast.LENGTH_SHORT).show()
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
                                    Toast.makeText(activity, "已记录 $sign$pts 分", Toast.LENGTH_SHORT).show()
                                }
                            },
                            onRecalculateYesterdayUsage = {
                                val refreshed = plugin.usageRepository.refresh()
                                if (!refreshed.hasYesterdayData) {
                                    Toast.makeText(activity, "昨日用机数据不完整，不发放用机积分", Toast.LENGTH_SHORT).show()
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
                                reflectionReminderTime = effectiveReflectionReminderTime(plugin.journalRepository.data.collectAsState().value, settings),
                                mealReward = rewardData.mealReward,
                                fitnessGoal = rewardData.fitnessGoal,
                            ),
                            actions = SettingsActions(
                                onSetReflectionTime = ::setReflectionTime,
                                onSaveMealReward = { enabled, points ->
                                    plugin.rewardRepository.saveMealRewardSettings(enabled, points)
                                    Toast.makeText(activity, if (enabled) "已开启：每餐 +$points 分" else "已关闭饮食自动加分", Toast.LENGTH_SHORT).show()
                                },
                                onSaveFitnessGoal = { type, aero, strength, rewardEnabled, rewardPoints ->
                                    plugin.rewardRepository.saveFitnessGoalSettings(
                                        exerciseType = type,
                                        weeklyAerobicMinutes = aero,
                                        weeklyStrengthSessions = strength,
                                        weeklyRewardEnabled = rewardEnabled,
                                        weeklyRewardPoints = rewardPoints,
                                        todayKey = todayKey,
                                    )
                                    plugin.settleCompletedFitnessWeeks()
                                    Toast.makeText(activity, "已保存运动目标", Toast.LENGTH_SHORT).show()
                                },
                                onManageHabits = { openHabits(OverlayPage.SETTINGS) },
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
                .padding(bottom = if (overlayVisible) 24.dp else measuredDockHeightDp + 4.dp),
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
                        // The completed row may already be gone. Finish its stroke here without
                        // delaying the write, holding a list slot or duplicating the row.
                        if (activeBanner.completion) {
                            val trace = remember(activeBanner.id) { Animatable(0f) }
                            LaunchedEffect(trace) { trace.animateTo(1f, tween(210)) }
                            val ink = MaterialTheme.colorScheme.inverseOnSurface
                            GlyphCanvas(Modifier.size(16.dp)) { drawTick(trace.value, ink) }
                            Spacer(Modifier.width(4.dp))
                        }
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
                                noteScoreChange()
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
                onSave = { text, catId, reminder, strongAlert, pinned, pScope, pTarget, pId, points, _ ->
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
                },
                onEdit = { todoId, _, edit ->
                    val saved = plugin.todoRepository.updateTodo(todoId, edit = edit)
                    if (!saved) {
                        Toast.makeText(activity, "该待办已删除", Toast.LENGTH_SHORT).show()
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
                onSave = { title, content, pinned, _, closeSheet ->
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
                    plugin.journalRepository.saveDailyThought(todayKey, "推进《${title.trim().take(24)}》", "yes", plugin.rewardRepository)
                    if (closeSheet) {
                        showThoughtEditor = false
                        editingThought = null
                    }
                    if (savedAsNew) {
                        Toast.makeText(activity, "原思考已被其他设备删除，已另存为新思考", Toast.LENGTH_SHORT).show()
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
                    if (saved != null && !autoSaved) Toast.makeText(activity, "已保存", Toast.LENGTH_SHORT).show()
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
            val isRootThemeDraft = liveDraft.parentId == null && liveDraft.stage == null && liveDraft.weight == null
            PlanEditorSheet(
                draft = liveDraft,
                isCategory = isRootThemeDraft,
                themeStage = editingPlanColumn,
                allPlans = activePlans,
                onDismiss = { editingPlanDraft = null },
                onSave = savePlan@{ result ->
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
                            themeStage = result.themeStage,
                        )
                        if (created == null) return@savePlan false
                        if (result.parentId == null && result.stage == null && result.weight == null) {
                            selectedPlanCategoryId = created.id
                            selectedPlanColumn = result.themeStage
                        }
                    } else {
                        if (activePlans.none { it.id == liveDraft.id }) return@savePlan false
                        if (result.move != null && plugin.todoRepository.movePlan(result.move) == null) return@savePlan false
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
                    true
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
                mealReward = rewardData.mealReward,
                onSaveMealReward = { enabled, points ->
                    plugin.rewardRepository.saveMealRewardSettings(enabled, points)
                    Toast.makeText(activity, if (enabled) "已开启：每餐 +$points 分" else "已关闭饮食自动加分", Toast.LENGTH_SHORT).show()
                },
                openCloud = host::openToolboxSettings,
                onSetMealReminder = ::setMealReminderTime,
                onDismiss = { showMealSettingsSheet = false },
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
                onConfirmDelete = {
                    val keep = deletePlanTarget.stage == null && (deletePlanTarget.weight == null ||
                        deletePlanTarget.nowPlacement != null || deletePlanTarget.laterPlacement != null)
                    plugin.todoRepository.deletePlan(it, preserveChildren = keep)
                },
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
