package com.self.phonetodo.ui.plan

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Flag
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Park
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.model.Habit
import com.self.phonetodo.model.HabitFrequencyKind
import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.PlanMilestone
import com.self.phonetodo.model.PlanStatus
import com.self.phonetodo.model.StageFocus
import com.self.phonetodo.ui.components.AnimatedTodoCheckbox
import com.self.phonetodo.ui.components.EditorSheetContainer
import com.self.phonetodo.ui.components.LocalEditorDraftFlushRegistry
import com.self.phonetodo.ui.components.PointsField
import com.self.phonetodo.ui.components.SubtaskCheckbox
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.TodoPageLayout
import com.self.phonetodo.ui.components.firstLineOpticalOffsets
import com.self.phonetodo.ui.components.parsePointsInput
import com.self.phonetodo.ui.theme.HABIT_COLOR_KEYS
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.contrastForegroundOn
import com.self.phonetodo.ui.theme.habitAccentColor
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors
import java.util.UUID

internal data class PlanEditorResult(
    val title: String,
    val note: String,
    val rewardPoints: Int,
    val milestones: List<PlanMilestone>,
    val parentId: String?,
    val stage: String?,
    val weight: String?,
    val color: String,
    val pinned: Boolean,
)

private data class PeriodStageMeta(
    val key: String,
    val label: String,
    val subtitle: String,
)

private val PERIOD_STAGES = listOf(
    PeriodStageMeta("now", "现在", "当下主战"),
    PeriodStageMeta("next", "之后", "下一阶段"),
    PeriodStageMeta("later", "未来", "长期储备"),
)

private val WEIGHT_OPTIONS = listOf(
    "primary" to "主焦点",
    "secondary" to "推进",
    "maintenance" to "维护",
)

private fun periodFocusForStage(stageFocus: StageFocus, stageKey: String): String {
    if (stageKey == "now") return stageFocus.text.trim()
    val prefix = "$stageKey:"
    return stageFocus.guardrails
        .firstOrNull { it.startsWith(prefix) }
        ?.removePrefix(prefix)
        ?.trim()
        .orEmpty()
}

private fun weightLabel(weight: String?): String = when (weight) {
    "primary" -> "主焦点"
    "maintenance" -> "维护"
    else -> "推进"
}

private fun nextWeight(weight: String?): String = when (weight) {
    "primary" -> "secondary"
    "maintenance" -> "primary"
    else -> "maintenance"
}

private fun weightOrder(weight: String?): Int = when (weight) {
    "primary" -> 0
    "maintenance" -> 2
    else -> 1
}

@Composable
internal fun PlanScreen(
    repository: TodoRepository,
    expandSubplansByDefault: Boolean = false,
    openCreateTrigger: Int = 0,
    bottomPadding: Dp = 108.dp,
    selectedCategoryId: String?,
    onSelectCategory: (String?) -> Unit,
    onOpenPlanEditor: (Plan) -> Unit,
    onRequestDeletePlan: (Plan) -> Unit,
    send: (Plan) -> Unit,
) {
    val data by repository.data.collectAsState()
    val visiblePlans = remember(data) {
        data.activePlans()
            .filter { it.status != PlanStatus.ARCHIVED }
            .sortedWith(
                compareBy<Plan> { it.sortOrder ?: Int.MAX_VALUE }
                    .thenByDescending { it.createdAt }
                    .thenBy { it.id },
            )
    }

    val visibleHabits = remember(data) {
        data.activeHabits()
            .filter { !it.archived }
            .sortedWith(
                compareBy<Habit> { it.sortOrder ?: Int.MAX_VALUE }
                    .thenBy { it.createdAt }
                    .thenBy { it.id },
            )
    }
    val todayKey = remember { PlannerEngine.todayDayKey() }

    PlanScreenContent(
        plans = visiblePlans,
        habits = visibleHabits,
        todayKey = todayKey,
        stageFocus = data.stageFocus,
        expandSubplansByDefault = expandSubplansByDefault,
        openCreateTrigger = openCreateTrigger,
        bottomPadding = bottomPadding,
        selectedCategoryId = selectedCategoryId,
        onSelectCategory = onSelectCategory,
        onToggleDone = { repository.togglePlanDone(it) },
        onSendToToday = send,
        onMoveUp = { id, siblings -> repository.movePlanUp(id, siblings) },
        onOpenPlanEditor = onOpenPlanEditor,
        onRequestDeletePlan = onRequestDeletePlan,
        onSavePeriodFocus = { stage, text -> repository.updatePeriodFocus(stage, text) },
        onMountPlan = { planId, stage, weight ->
            repository.updatePlan(planId) { current ->
                current.copy(
                    stage = stage,
                    weight = if (stage == null) null else (weight ?: current.weight ?: "secondary"),
                )
            }
        },
        onQuickAddDraft = { title, parentId ->
            repository.addPlan(
                title = title,
                parentId = parentId,
                stage = null,
                weight = null,
            )
        },
        onCheckHabit = { habitId, dayKey, allowAnyDay ->
            repository.toggleHabitCheck(habitId, dayKey, allowAnyDay = allowAnyDay)
        },
        onAddHabit = { name, freq, weekdays, monthDays, weeklyTarget, section, scopeKey, reminderTime, strongAlert, points ->
            repository.addHabit(
                name = name,
                frequencyKind = freq,
                weekdays = weekdays,
                monthDays = monthDays,
                weeklyTarget = weeklyTarget,
                section = section,
                scopeKey = scopeKey,
                reminderTime = reminderTime,
                strongAlert = strongAlert,
                rewardPoints = points,
            )
        },
        onUpdateHabit = { repository.updateHabit(it) },
        onDeleteHabit = { repository.deleteHabit(it) },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PlanScreenContent(
    plans: List<Plan>,
    habits: List<Habit> = emptyList(),
    todayKey: String = PlannerEngine.todayDayKey(),
    stageFocus: StageFocus = StageFocus(),
    expandSubplansByDefault: Boolean,
    openCreateTrigger: Int,
    bottomPadding: Dp,
    selectedCategoryId: String? = null,
    onSelectCategory: (String?) -> Unit = {},
    onToggleDone: (String) -> Unit,
    onSendToToday: (Plan) -> Unit,
    onMoveUp: (String, List<String>) -> Unit,
    onOpenPlanEditor: (Plan) -> Unit,
    onRequestDeletePlan: (Plan) -> Unit,
    onSavePeriodFocus: (stage: String, text: String) -> Unit = { _, _ -> },
    onMountPlan: (planId: String, stage: String?, weight: String?) -> Unit = { _, _, _ -> },
    onQuickAddDraft: (title: String, parentId: String) -> Unit = { _, _ -> },
    onCheckHabit: (habitId: String, dayKey: String, allowAnyDay: Boolean) -> Unit = { _, _, _ -> },
    onAddHabit: (
        name: String,
        freq: HabitFrequencyKind,
        weekdays: List<Int>,
        monthDays: List<Int>,
        weeklyTarget: Int,
        section: String?,
        scopeKey: String?,
        reminderTime: String?,
        strongAlert: Boolean,
        points: Int,
    ) -> Unit = { _, _, _, _, _, _, _, _, _, _ -> },
    onUpdateHabit: (Habit) -> Unit = {},
    onDeleteHabit: (String) -> Unit = {},
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val chipColors = warmStudioFilterChipColors()

    val byId = remember(plans) { plans.associateBy { it.id } }
    val themes = remember(plans) { plans.filter { it.parentId == null } }
    val themeIds = remember(themes) { themes.map { it.id }.toSet() }
    val childrenByParent = remember(plans) { plans.filter { it.parentId != null }.groupBy { it.parentId!! } }

    fun isSubTheme(plan: Plan): Boolean =
        plan.parentId != null && plan.parentId in themeIds && (plan.pinned || childrenByParent[plan.id].orEmpty().isNotEmpty())

    val subThemeIds = remember(plans, themeIds, childrenByParent) {
        plans.filter { isSubTheme(it) }.map { it.id }.toSet()
    }
    val subThemesByTheme = remember(plans, subThemeIds) {
        plans.filter { it.id in subThemeIds }.groupBy { it.parentId!! }
    }
    val leafPlans = remember(plans, subThemeIds) {
        plans.filter { it.parentId != null && it.id !in subThemeIds }
    }

    fun themeOf(plan: Plan): Plan? {
        var cur: Plan? = plan
        var guard = 0
        while (cur?.parentId != null && guard < 4) {
            cur = byId[cur.parentId]
            guard++
        }
        return cur?.takeIf { it.parentId == null }
    }

    fun subThemeOf(plan: Plan): Plan? =
        plan.parentId?.takeIf { it in subThemeIds }?.let { byId[it] }

    val selectedNode = selectedCategoryId?.let { byId[it] }
    val activeSubTheme: Plan? = selectedNode?.takeIf { it.id in subThemeIds }
    val activeTheme: Plan? = when {
        activeSubTheme != null -> themeOf(activeSubTheme)
        selectedNode?.parentId == null -> selectedNode
        else -> null
    }
    val defaultParentForNewPlan = activeSubTheme?.id ?: activeTheme?.id ?: themes.firstOrNull()?.id

    val scopedLeaves = remember(leafPlans, activeTheme?.id, activeSubTheme?.id) {
        when {
            activeSubTheme != null -> leafPlans.filter { it.parentId == activeSubTheme.id }
            activeTheme != null -> leafPlans.filter { themeOf(it)?.id == activeTheme.id }
            else -> leafPlans
        }
    }

    val draftPool = remember(scopedLeaves) {
        scopedLeaves.filter { it.stage == null }
    }

    var editingFocusStage by remember { mutableStateOf<PeriodStageMeta?>(null) }
    var mountingPlan by remember { mutableStateOf<Plan?>(null) }
    var quickDraftText by remember { mutableStateOf("") }
    var handledCreateTrigger by remember { mutableStateOf(openCreateTrigger) }

    LaunchedEffect(openCreateTrigger) {
        if (openCreateTrigger > handledCreateTrigger) {
            handledCreateTrigger = openCreateTrigger
            onOpenPlanEditor(Plan(id = "", title = "", parentId = defaultParentForNewPlan, stage = "now", weight = "secondary"))
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .imePadding(),
            contentPadding = TodoPageLayout.padding(bottomPadding, top = TodoPageLayout.top),
            verticalArrangement = Arrangement.spacedBy(TodoPageLayout.gap),
        ) {
            // 0. Pure Evolution Tree Header
            item(key = "plan_tree_header") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = "时期演化树",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.onSurface,
                    )
                    Text(
                        text = "${leafPlans.size} 项",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = studio.surfaceSubtle,
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .clickable {
                                TodoHaptics.tick(view)
                                onOpenPlanEditor(Plan(id = "", title = "", parentId = null, color = "pine"))
                            },
                    ) {
                        Text(
                            text = "+ 主题",
                            style = MaterialTheme.typography.labelMedium,
                            color = studio.terracotta,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        )
                    }
                    if (themes.isNotEmpty()) {
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = colors.primary,
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .clickable {
                                    TodoHaptics.confirm(view)
                                    onOpenPlanEditor(
                                        Plan(
                                            id = "",
                                            title = "",
                                            parentId = defaultParentForNewPlan,
                                            stage = "now",
                                        ),
                                    )
                                },
                        ) {
                            Text(
                                text = "+ 规划",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.onPrimary,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                    }
                }
            }

            if (themes.isEmpty()) {
                item(key = "plans_empty_root") {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = colors.surface,
                        contentColor = colors.onSurface,
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 22.dp, vertical = 28.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = colors.primaryContainer,
                                modifier = Modifier.size(44.dp),
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = Icons.Rounded.Flag,
                                        contentDescription = null,
                                        tint = colors.onPrimaryContainer,
                                        modifier = Modifier.size(22.dp),
                                    )
                                }
                            }
                            Text(
                                text = "开始搭建你的规划树",
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.onSurface,
                            )
                            Text(
                                text = "先建一个主题（如学习、工作、健康），再把不同阶段的重点挂上「此刻 / 下一阶段 / 远期」时间线。",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                            )
                            Spacer(Modifier.height(4.dp))
                            Button(
                                onClick = {
                                    TodoHaptics.confirm(view)
                                    onOpenPlanEditor(Plan(id = "", title = "", parentId = null, color = "pine"))
                                },
                                shape = RoundedCornerShape(12.dp),
                            ) {
                                Text("新建第一个主题", fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            } else {
                // 1.5 Compact Theme Strip so empty/draft themes & sub-themes are always visible, editable & deletable
                item(key = "plan_theme_strip") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val allSelected = activeTheme == null
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = if (allSelected) colors.primaryContainer else studio.surfaceSubtle,
                            border = BorderStroke(0.5.dp, if (allSelected) colors.primary.copy(alpha = 0.45f) else colors.outlineVariant),
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .clickable {
                                    TodoHaptics.tick(view)
                                    onSelectCategory(null)
                                },
                        ) {
                            Text(
                                text = "全部主题 ${themes.size}",
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = if (allSelected) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (allSelected) colors.onPrimaryContainer else colors.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                        themes.forEach { t ->
                            val selected = activeTheme?.id == t.id
                            val tColor = habitAccentColor(t.color, studio.isDark, studio.terracotta)
                            val tCount = leafPlans.count { themeOf(it)?.id == t.id }
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = if (selected) tColor.copy(alpha = if (studio.isDark) 0.24f else 0.14f) else studio.surfaceSubtle,
                                border = BorderStroke(if (selected) 1.dp else 0.5.dp, if (selected) tColor else colors.outlineVariant),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .clickable {
                                        TodoHaptics.tick(view)
                                        onSelectCategory(if (selected) null else t.id)
                                    },
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                ) {
                                    Box(Modifier.size(7.dp).clip(CircleShape).background(tColor))
                                    Text(
                                        text = "${t.title} $tCount",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                        color = if (selected) tColor else colors.onSurface,
                                    )
                                }
                            }
                        }
                    }
                }

                // 2. When a Theme is selected, show compact Theme header & Sub-theme strip
                if (activeTheme != null) {
                    val themeAccent = habitAccentColor(activeTheme.color, studio.isDark, studio.terracotta)
                    val themeSubThemes = subThemesByTheme[activeTheme.id].orEmpty()
                    val headerTarget = activeSubTheme ?: activeTheme
                    item(key = "selected_theme_card_${headerTarget.id}") {
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = colors.surface,
                            contentColor = colors.onSurface,
                            border = BorderStroke(0.5.dp, colors.outlineVariant),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp, vertical = 12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(CircleShape)
                                            .background(themeAccent),
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = if (activeSubTheme != null) "${activeTheme.title} / ${activeSubTheme.title}" else activeTheme.title,
                                            style = MaterialTheme.typography.titleSmall,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.onSurface,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        if (headerTarget.note.isNotBlank()) {
                                            Text(
                                                text = headerTarget.note,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = colors.onSurfaceVariant,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    IconButton(
                                        onClick = {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(headerTarget)
                                        },
                                        modifier = Modifier.size(30.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Edit,
                                            contentDescription = "编辑",
                                            tint = colors.onSurfaceVariant,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                    IconButton(
                                        onClick = {
                                            TodoHaptics.tick(view)
                                            onRequestDeletePlan(headerTarget)
                                        },
                                        modifier = Modifier.size(30.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.DeleteOutline,
                                            contentDescription = "删除",
                                            tint = colors.error,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                }

                                // Sub-theme strip (only grows when sub-themes exist, plus clean "+ 子主题" / "+ 规划" triggers)
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (themeSubThemes.isNotEmpty()) {
                                        val wholeThemeSelected = activeSubTheme == null
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = if (wholeThemeSelected) colors.primaryContainer else studio.surfaceSubtle,
                                            border = BorderStroke(0.5.dp, if (wholeThemeSelected) colors.primary.copy(alpha = 0.4f) else colors.outlineVariant),
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .clickable {
                                                    TodoHaptics.tick(view)
                                                    onSelectCategory(activeTheme.id)
                                                },
                                        ) {
                                            Text(
                                                text = "全部子项",
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = if (wholeThemeSelected) FontWeight.SemiBold else FontWeight.Normal,
                                                color = if (wholeThemeSelected) colors.onPrimaryContainer else colors.onSurfaceVariant,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                            )
                                        }
                                        themeSubThemes.forEach { st ->
                                            val stSelected = activeSubTheme?.id == st.id
                                            val stCount = leafPlans.count { it.parentId == st.id }
                                            Surface(
                                                shape = RoundedCornerShape(999.dp),
                                                color = if (stSelected) themeAccent.copy(alpha = if (studio.isDark) 0.24f else 0.14f) else studio.surfaceSubtle,
                                                border = BorderStroke(0.5.dp, if (stSelected) themeAccent else colors.outlineVariant),
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(999.dp))
                                                    .clickable {
                                                        TodoHaptics.tick(view)
                                                        onSelectCategory(st.id)
                                                    },
                                            ) {
                                                Text(
                                                    text = "${st.title} $stCount",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = if (stSelected) FontWeight.SemiBold else FontWeight.Normal,
                                                    color = if (stSelected) themeAccent else colors.onSurface,
                                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                                )
                                            }
                                        }
                                    }

                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = studio.surfaceSubtle,
                                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .clickable {
                                                TodoHaptics.tick(view)
                                                onOpenPlanEditor(
                                                    Plan(
                                                        id = "",
                                                        title = "",
                                                        parentId = activeTheme.id,
                                                        pinned = true,
                                                        stage = null,
                                                    ),
                                                )
                                            },
                                    ) {
                                        Text(
                                            text = "+ 子主题",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.Medium,
                                            color = colors.onSurfaceVariant,
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                        )
                                    }

                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = colors.primary,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .clickable {
                                                TodoHaptics.confirm(view)
                                                onOpenPlanEditor(
                                                    Plan(
                                                        id = "",
                                                        title = "",
                                                        parentId = defaultParentForNewPlan,
                                                        stage = "now",
                                                        weight = "secondary",
                                                    ),
                                                )
                                            },
                                    ) {
                                        Text(
                                            text = "+ 规划",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.onPrimary,
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // 3. Scheme A: 3-Period Timeline Evolution Tree
                PERIOD_STAGES.forEach { stage ->
                    val stageLeaves = scopedLeaves
                        .filter { it.stage == stage.key }
                        .sortedWith(
                            compareBy<Plan> { it.isCompleted() }
                                .thenBy { it.sortOrder ?: Int.MAX_VALUE }
                                .thenByDescending { it.createdAt },
                        )
                    val activeUndoneCount = stageLeaves.count { !it.isCompleted() }
                    val isNowOverloaded = stage.key == "now" && activeUndoneCount > 5
                    val focusText = periodFocusForStage(stageFocus, stage.key)
                    val stageDotColor = when (stage.key) {
                        "now" -> studio.terracotta
                        "next" -> studio.warning
                        else -> colors.onSurfaceVariant
                    }

                    item(key = "period_${stage.key}") {
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = colors.surface,
                            contentColor = colors.onSurface,
                            border = BorderStroke(
                                width = if (stage.key == "now") 1.dp else 0.5.dp,
                                color = if (stage.key == "now") studio.terracotta.copy(alpha = 0.35f) else colors.outlineVariant,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp, vertical = 12.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                // Period Header
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(9.dp)
                                            .clip(CircleShape)
                                            .background(stageDotColor),
                                    )
                                    Text(
                                        text = stage.label,
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.onSurface,
                                    )
                                    Text(
                                        text = stage.subtitle,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.onSurfaceVariant,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (isNowOverloaded) {
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = studio.warning.copy(alpha = if (studio.isDark) 0.20f else 0.12f),
                                            border = BorderStroke(0.5.dp, studio.warning.copy(alpha = 0.4f)),
                                        ) {
                                            Text(
                                                text = "较满 · 建议聚焦 3–5 项",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = studio.warning,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                            )
                                        }
                                    } else if (stageLeaves.isNotEmpty()) {
                                        Text(
                                            text = "$activeUndoneCount 项",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.onSurfaceVariant,
                                        )
                                    }
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = studio.surfaceSubtle,
                                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .clickable {
                                                TodoHaptics.tap(view)
                                                onOpenPlanEditor(
                                                    Plan(
                                                        id = "",
                                                        title = "",
                                                        parentId = defaultParentForNewPlan,
                                                        stage = stage.key,
                                                    ),
                                                )
                                            },
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Add,
                                            contentDescription = "在${stage.label}新建规划",
                                            tint = colors.onSurfaceVariant,
                                            modifier = Modifier
                                                .padding(horizontal = 6.dp, vertical = 3.dp)
                                                .size(15.dp),
                                        )
                                    }
                                }

                                // Period Focus Banner (tappable inline)
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = if (stage.key == "now") {
                                        studio.terracotta.copy(alpha = if (studio.isDark) 0.14f else 0.08f)
                                    } else {
                                        studio.surfaceSubtle
                                    },
                                    border = BorderStroke(
                                        0.5.dp,
                                        if (stage.key == "now") studio.terracotta.copy(alpha = 0.28f) else colors.outlineVariant,
                                    ),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(12.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            editingFocusStage = stage
                                        },
                                ) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 11.dp, vertical = 8.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            text = "本期重点",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.SemiBold,
                                            color = stageDotColor,
                                        )
                                        Text(
                                            text = focusText.ifBlank { "点击写下「${stage.label}」最核心的一句话重点…" },
                                            style = MaterialTheme.typography.bodySmall,
                                            color = if (focusText.isBlank()) colors.onSurfaceVariant.copy(alpha = 0.72f) else colors.onSurface,
                                            modifier = Modifier.weight(1f),
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Icon(
                                            imageVector = Icons.Rounded.Edit,
                                            contentDescription = "编辑本期重点",
                                            tint = colors.onSurfaceVariant.copy(alpha = 0.7f),
                                            modifier = Modifier.size(13.dp),
                                        )
                                    }
                                }

                                // Clear Layered Theme Containers (Elevated Card per Theme, Nested Box per Sub-theme)
                                if (stageLeaves.isEmpty()) {
                                    Text(
                                        text = "暂未挂入规划，可点右上角 + 新建或从下方草稿池挂上树。",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = colors.onSurfaceVariant.copy(alpha = 0.75f),
                                        modifier = Modifier.padding(horizontal = 2.dp, vertical = 2.dp),
                                    )
                                } else {
                                    val groupedByTheme = stageLeaves.groupBy { themeOf(it) }
                                    val orderedThemes = themes.filter { it in groupedByTheme.keys }
                                    val themeOrderIds = themes.map { it.id }
                                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        orderedThemes.forEachIndexed { themeIdx, theme ->
                                            val itemsInTheme = groupedByTheme[theme].orEmpty()
                                            val themeAccent = habitAccentColor(theme.color, studio.isDark, studio.terracotta)
                                            val directItems = itemsInTheme.filter { subThemeOf(it) == null }
                                            val groupedSubs = itemsInTheme.mapNotNull { p -> subThemeOf(p)?.let { it to p } }
                                                .groupBy({ it.first }, { it.second })
                                            val allThemeSubs = subThemesByTheme[theme.id].orEmpty()
                                            val orderedSubs = allThemeSubs.filter { it in groupedSubs.keys }
                                            val subOrderIds = allThemeSubs.map { it.id }

                                            Surface(
                                                shape = RoundedCornerShape(14.dp),
                                                color = themeAccent.copy(alpha = if (studio.isDark) 0.065f else 0.045f),
                                                border = BorderStroke(0.65.dp, themeAccent.copy(alpha = if (studio.isDark) 0.24f else 0.18f)),
                                                modifier = Modifier.fillMaxWidth(),
                                            ) {
                                                Column(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .padding(horizontal = 11.dp, vertical = 10.dp),
                                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                                ) {
                                                    // Theme Container Header
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth(),
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(7.dp),
                                                    ) {
                                                        Box(
                                                            modifier = Modifier
                                                                .size(8.dp)
                                                                .clip(CircleShape)
                                                                .background(themeAccent),
                                                        )
                                                        Text(
                                                            text = theme.title,
                                                            style = MaterialTheme.typography.labelLarge,
                                                            fontWeight = FontWeight.SemiBold,
                                                            color = colors.onSurface,
                                                            modifier = Modifier
                                                                .weight(1f)
                                                                .clip(RoundedCornerShape(6.dp))
                                                                .clickable {
                                                                    TodoHaptics.tap(view)
                                                                    onOpenPlanEditor(theme)
                                                                },
                                                        )
                                                        if (themeIdx > 0) {
                                                            IconButton(
                                                                onClick = {
                                                                    TodoHaptics.tick(view)
                                                                    onMoveUp(theme.id, themeOrderIds)
                                                                },
                                                                modifier = Modifier.size(24.dp),
                                                            ) {
                                                                Icon(
                                                                    imageVector = Icons.Rounded.KeyboardArrowUp,
                                                                    contentDescription = "上移主题",
                                                                    tint = colors.onSurfaceVariant,
                                                                    modifier = Modifier.size(16.dp),
                                                                )
                                                            }
                                                        }
                                                    }

                                                    // Direct leaf plans inside theme
                                                    if (directItems.isNotEmpty()) {
                                                        val directIds = directItems.map { it.id }
                                                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                            directItems.forEachIndexed { itemIdx, plan ->
                                                                val itemAccent = if (plan.color.isNotBlank()) {
                                                                    habitAccentColor(plan.color, studio.isDark, themeAccent)
                                                                } else {
                                                                    themeAccent
                                                                }
                                                                TreePlanItemCard(
                                                                    plan = plan,
                                                                    accent = itemAccent,
                                                                    canMoveUp = itemIdx > 0,
                                                                    onMoveUp = {
                                                                        TodoHaptics.tick(view)
                                                                        onMoveUp(plan.id, directIds)
                                                                    },
                                                                    onToggleDone = { onToggleDone(plan.id) },
                                                                    onEdit = {
                                                                        TodoHaptics.tap(view)
                                                                        onOpenPlanEditor(plan)
                                                                    },
                                                                )
                                                            }
                                                        }
                                                    }

                                                    // Clean Sub-theme Groups: Hollow Circle Dot + Subtle Divider Line
                                                    orderedSubs.forEachIndexed { subIdx, sub ->
                                                        val subItems = groupedSubs[sub].orEmpty()
                                                        val subItemIds = subItems.map { it.id }
                                                        val subAccent = if (sub.color.isNotBlank()) {
                                                            habitAccentColor(sub.color, studio.isDark, themeAccent)
                                                        } else {
                                                            themeAccent
                                                        }
                                                        Column(
                                                            modifier = Modifier
                                                                .fillMaxWidth()
                                                                .padding(top = 2.dp),
                                                            verticalArrangement = Arrangement.spacedBy(6.dp),
                                                        ) {
                                                            Row(
                                                                modifier = Modifier.fillMaxWidth(),
                                                                verticalAlignment = Alignment.CenterVertically,
                                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                            ) {
                                                                Box(
                                                                    modifier = Modifier
                                                                        .size(7.dp)
                                                                        .border(1.6.dp, subAccent, CircleShape),
                                                                )
                                                                Text(
                                                                    text = sub.title,
                                                                    style = MaterialTheme.typography.labelMedium,
                                                                    fontWeight = FontWeight.Medium,
                                                                    color = colors.onSurfaceVariant,
                                                                    modifier = Modifier
                                                                        .clip(RoundedCornerShape(6.dp))
                                                                        .clickable {
                                                                            TodoHaptics.tap(view)
                                                                            onOpenPlanEditor(sub)
                                                                        },
                                                                )
                                                                HorizontalDivider(
                                                                    modifier = Modifier.weight(1f),
                                                                    thickness = 0.5.dp,
                                                                    color = colors.outlineVariant.copy(alpha = 0.7f),
                                                                )
                                                                if (subIdx > 0) {
                                                                    IconButton(
                                                                        onClick = {
                                                                            TodoHaptics.tick(view)
                                                                            onMoveUp(sub.id, subOrderIds)
                                                                        },
                                                                        modifier = Modifier.size(22.dp),
                                                                    ) {
                                                                        Icon(
                                                                            imageVector = Icons.Rounded.KeyboardArrowUp,
                                                                            contentDescription = "上移子主题",
                                                                            tint = colors.onSurfaceVariant,
                                                                            modifier = Modifier.size(15.dp),
                                                                        )
                                                                    }
                                                                }
                                                            }
                                                            Column(
                                                                modifier = Modifier
                                                                    .fillMaxWidth()
                                                                    .padding(start = 10.dp),
                                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                                            ) {
                                                                subItems.forEachIndexed { itemIdx, plan ->
                                                                    val itemAccent = if (plan.color.isNotBlank()) {
                                                                        habitAccentColor(plan.color, studio.isDark, subAccent)
                                                                    } else {
                                                                        subAccent
                                                                    }
                                                                    TreePlanItemCard(
                                                                        plan = plan,
                                                                        accent = itemAccent,
                                                                        canMoveUp = itemIdx > 0,
                                                                        onMoveUp = {
                                                                            TodoHaptics.tick(view)
                                                                            onMoveUp(plan.id, subItemIds)
                                                                        },
                                                                        onToggleDone = { onToggleDone(plan.id) },
                                                                        onEdit = {
                                                                            TodoHaptics.tap(view)
                                                                            onOpenPlanEditor(plan)
                                                                        },
                                                                    )
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // 4. Unmounted Draft Pool ("未挂树 · 规划草稿池")
                item(key = "draft_pool_card") {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = studio.surfaceSubtle,
                        contentColor = colors.onSurface,
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Park,
                                    contentDescription = null,
                                    tint = colors.onSurfaceVariant,
                                    modifier = Modifier.size(16.dp),
                                )
                                Text(
                                    text = "未挂树 · 规划草稿池",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.onSurface,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = "${draftPool.size} 项",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.onSurfaceVariant,
                                )
                            }

                            // Quick add directly into draft pool
                            if (defaultParentForNewPlan != null) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    OutlinedTextField(
                                        value = quickDraftText,
                                        onValueChange = { quickDraftText = it },
                                        placeholder = { Text("先记一条想法，稍后再挂上树…") },
                                        singleLine = true,
                                        colors = warmStudioTextFieldColors(),
                                        shape = RoundedCornerShape(12.dp),
                                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                        keyboardActions = KeyboardActions(
                                            onDone = {
                                                val clean = quickDraftText.trim()
                                                if (clean.isNotEmpty()) {
                                                    TodoHaptics.confirm(view)
                                                    onQuickAddDraft(clean, defaultParentForNewPlan)
                                                    quickDraftText = ""
                                                }
                                            },
                                        ),
                                        modifier = Modifier.weight(1f),
                                    )
                                    Surface(
                                        shape = RoundedCornerShape(12.dp),
                                        color = if (quickDraftText.isNotBlank()) colors.primary else colors.surfaceVariant,
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(12.dp))
                                            .clickable(enabled = quickDraftText.isNotBlank()) {
                                                val clean = quickDraftText.trim()
                                                if (clean.isNotEmpty()) {
                                                    TodoHaptics.confirm(view)
                                                    onQuickAddDraft(clean, defaultParentForNewPlan)
                                                    quickDraftText = ""
                                                }
                                            },
                                    ) {
                                        Text(
                                            text = "记入",
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.SemiBold,
                                            color = if (quickDraftText.isNotBlank()) colors.onPrimary else colors.onSurfaceVariant,
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                                        )
                                    }
                                }
                            }

                            if (draftPool.isEmpty()) {
                                Text(
                                    text = "所有规划都已挂上时期树，脑海里新冒出的想法可以先丢在这里。",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.onSurfaceVariant,
                                )
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    draftPool.forEach { draft ->
                                        val parentTheme = themeOf(draft)
                                        val parentSub = subThemeOf(draft)
                                        val accent = habitAccentColor(parentTheme?.color ?: "pine", studio.isDark, studio.terracotta)
                                        val done = draft.isCompleted()
                                        Surface(
                                            shape = RoundedCornerShape(12.dp),
                                            color = colors.surface,
                                            border = BorderStroke(0.5.dp, colors.outlineVariant),
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(12.dp))
                                                .clickable {
                                                    TodoHaptics.tap(view)
                                                    onOpenPlanEditor(draft)
                                                },
                                        ) {
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .padding(start = 6.dp, end = 10.dp, top = 4.dp, bottom = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                AnimatedTodoCheckbox(
                                                    checked = done,
                                                    checkedFillColor = studio.success,
                                                    checkmarkColor = contrastForegroundOn(studio.success),
                                                    uncheckedBorderColor = colors.outline,
                                                    onToggle = { onToggleDone(draft.id) },
                                                )
                                                Column(
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .padding(vertical = 6.dp, horizontal = 4.dp),
                                                    verticalArrangement = Arrangement.spacedBy(2.dp),
                                                ) {
                                                    Text(
                                                        text = draft.title,
                                                        style = MaterialTheme.typography.bodyMedium,
                                                        color = if (done) colors.onSurfaceVariant.copy(alpha = 0.6f) else colors.onSurface,
                                                        textDecoration = if (done) TextDecoration.LineThrough else TextDecoration.None,
                                                    )
                                                    val tagText = buildString {
                                                        if (activeTheme == null && parentTheme != null) append(parentTheme.title)
                                                        if (parentSub != null) {
                                                            if (isNotEmpty()) append(" / ")
                                                            append(parentSub.title)
                                                        }
                                                    }
                                                    if (tagText.isNotEmpty()) {
                                                        Row(
                                                            verticalAlignment = Alignment.CenterVertically,
                                                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                        ) {
                                                            Box(
                                                                modifier = Modifier
                                                                    .size(6.dp)
                                                                    .clip(CircleShape)
                                                                    .background(accent),
                                                            )
                                                            Text(
                                                                text = tagText,
                                                                style = MaterialTheme.typography.labelSmall,
                                                                color = colors.onSurfaceVariant,
                                                            )
                                                        }
                                                    }
                                                }
                                                Surface(
                                                    shape = RoundedCornerShape(999.dp),
                                                    color = studio.terracotta.copy(alpha = if (studio.isDark) 0.20f else 0.12f),
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(999.dp))
                                                        .clickable {
                                                            TodoHaptics.tap(view)
                                                            mountingPlan = draft
                                                        },
                                                ) {
                                                    Text(
                                                        text = "挂上树",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = studio.terracotta,
                                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Period Focus Editor Dialog
    editingFocusStage?.let { targetStage ->
        var text by remember(targetStage.key) { mutableStateOf(periodFocusForStage(stageFocus, targetStage.key)) }
        WarmStudioAlertDialog(
            onDismissRequest = { editingFocusStage = null },
            title = { Text("${targetStage.label} · 本期重点", style = MaterialTheme.typography.titleMedium) },
            text = {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    placeholder = { Text("用一句话标出这一时期最核心的重点…") },
                    minLines = 2,
                    maxLines = 4,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        TodoHaptics.confirm(view)
                        onSavePeriodFocus(targetStage.key, text.trim())
                        editingFocusStage = null
                    },
                ) {
                    Text("保存", fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { editingFocusStage = null }) {
                    Text("取消", color = colors.onSurfaceVariant)
                }
            },
        )
    }

    // Quick Mount / Move Period Dialog
    mountingPlan?.let { target ->
        var chosenStage by remember(target.id) { mutableStateOf(target.stage ?: "now") }
        WarmStudioAlertDialog(
            onDismissRequest = { mountingPlan = null },
            title = { Text("挂上时期树", style = MaterialTheme.typography.titleMedium) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(
                        text = target.title,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = colors.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("所属时期", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            PERIOD_STAGES.forEach { st ->
                                val sel = chosenStage == st.key
                                FilterChip(
                                    selected = sel,
                                    onClick = { chosenStage = st.key },
                                    label = { Text(st.label) },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(sel),
                                )
                            }
                            if (target.stage != null) {
                                FilterChip(
                                    selected = chosenStage == "",
                                    onClick = { chosenStage = "" },
                                    label = { Text("退回草稿池") },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(chosenStage == ""),
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        TodoHaptics.confirm(view)
                        onMountPlan(
                            target.id,
                            chosenStage.takeIf { it.isNotEmpty() },
                            null,
                        )
                        mountingPlan = null
                    },
                ) {
                    Text("确定", fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { mountingPlan = null }) {
                    Text("取消", color = colors.onSurfaceVariant)
                }
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TreePlanItemCard(
    plan: Plan,
    accent: Color,
    canMoveUp: Boolean,
    onMoveUp: () -> Unit,
    onToggleDone: () -> Unit,
    onEdit: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val done = plan.isCompleted()
    val hasCustomColor = plan.color.isNotBlank()
    val (boxTop, textTop) = firstLineOpticalOffsets(MaterialTheme.typography.bodyMedium.lineHeight, 36.dp, minTextTopPadding = 7.dp)
    val textBottom = maxOf(textTop, 8.dp)

    val containerBg = if (!done && hasCustomColor) {
        accent.copy(alpha = if (studio.isDark) 0.14f else 0.08f)
    } else {
        colors.surface
    }
    val borderColor = if (!done && hasCustomColor) {
        accent.copy(alpha = if (studio.isDark) 0.45f else 0.35f)
    } else {
        colors.outlineVariant
    }

    Surface(
        shape = RoundedCornerShape(11.dp),
        color = containerBg,
        contentColor = colors.onSurface,
        border = BorderStroke(if (!done && hasCustomColor) 0.85.dp else 0.5.dp, borderColor),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(11.dp))
            .clickable(onClick = onEdit),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 6.dp, end = 6.dp, top = 2.dp, bottom = 2.dp),
            verticalAlignment = Alignment.Top,
        ) {
            SubtaskCheckbox(
                checked = done,
                onToggle = onToggleDone,
                modifier = Modifier.padding(top = boxTop),
            )
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(start = 2.dp, top = textTop, bottom = textBottom),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = plan.title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = if (done) colors.onSurfaceVariant.copy(alpha = 0.6f) else colors.onSurface,
                    textDecoration = if (done) TextDecoration.LineThrough else TextDecoration.None,
                )
                if (plan.note.isNotBlank()) {
                    Text(
                        text = plan.note,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                val msDone = plan.milestones.count { it.done }
                val msTotal = plan.milestones.size
                if (msTotal > 0 || plan.rewardPoints != 0) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (msTotal > 0) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = if (msDone == msTotal) studio.success.copy(alpha = 0.14f) else studio.surfaceSubtle,
                            ) {
                                Text(
                                    text = "里程碑 $msDone/$msTotal",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (msDone == msTotal) studio.success else colors.onSurfaceVariant,
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                )
                            }
                        }
                        if (plan.rewardPoints != 0) {
                            val pos = plan.rewardPoints > 0
                            val ptColor = if (pos) studio.success else studio.danger
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = ptColor.copy(alpha = if (studio.isDark) 0.18f else 0.10f),
                            ) {
                                Text(
                                    text = (if (pos) "+" else "") + "${plan.rewardPoints} 分",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ptColor,
                                    modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                }
            }

            if (canMoveUp) {
                IconButton(
                    onClick = onMoveUp,
                    modifier = Modifier
                        .padding(top = (textTop - 3.dp).coerceAtLeast(2.dp))
                        .size(26.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.KeyboardArrowUp,
                        contentDescription = "上移",
                        tint = colors.onSurfaceVariant,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }
    }
}

@Composable
internal fun PlanDeleteConfirmDialog(
    target: Plan,
    plans: List<Plan>,
    onConfirmDelete: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val childrenByParent = remember(plans) { plans.filter { it.parentId != null }.groupBy { it.parentId!! } }
    val directChildren = childrenByParent[target.id].orEmpty()
    val grandChildrenCount = directChildren.sumOf { childrenByParent[it.id].orEmpty().size }
    val totalDescendants = directChildren.size + grandChildrenCount
    val titleText = if (target.parentId == null) "删除主题" else "删除规划"
    val bodyText = if (totalDescendants > 0) {
        "「${target.title}」下还有 $totalDescendants 项子内容，删除后将一并移除，确定继续吗？"
    } else {
        "确定删除「${target.title}」吗？"
    }
    WarmStudioAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(titleText) },
        text = { Text(bodyText) },
        confirmButton = {
            TextButton(
                onClick = {
                    TodoHaptics.confirm(view)
                    onConfirmDelete(target.id)
                    onDismiss()
                },
            ) {
                Text("删除", color = colors.error, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("取消", color = colors.onSurfaceVariant)
            }
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PlanEditorSheet(
    draft: Plan,
    isCategory: Boolean,
    allPlans: List<Plan> = emptyList(),
    onDismiss: () -> Unit,
    onSave: (PlanEditorResult) -> Unit,
    onRequestDelete: (() -> Unit)?,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val chipColors = warmStudioFilterChipColors()

    val activeAllPlans = remember(allPlans) { allPlans.filter { it.status != PlanStatus.ARCHIVED } }
    val rootThemes = remember(activeAllPlans, draft.id) { activeAllPlans.filter { it.parentId == null && it.id != draft.id } }
    val rootIds = remember(rootThemes) { rootThemes.map { it.id }.toSet() }
    val childrenByParent = remember(activeAllPlans) { activeAllPlans.filter { it.parentId != null }.groupBy { it.parentId!! } }
    val isSubTheme = !isCategory && (draft.pinned || (draft.id.isNotEmpty() && childrenByParent[draft.id].orEmpty().isNotEmpty()))

    val initial = remember(draft.id, draft.parentId, draft.pinned) { draft }
    var title by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.title) }
    var note by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.note) }
    var points by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.rewardPoints.toString()) }
    var milestones by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.milestones) }
    var parentId by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.parentId) }
    var stage by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.stage) }
    var weight by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(initial.weight ?: "secondary") }
    var color by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(if (isCategory) initial.color.ifBlank { "pine" } else initial.color) }
    var newMilestoneTitle by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf("") }
    var savedOrCancelled by remember(draft.id, draft.parentId, draft.pinned) { mutableStateOf(false) }

    val parsedPoints = parsePointsInput(points)
    val canSave = title.isNotBlank() && parsedPoints != null

    fun collectMilestonesWithDraft(): List<PlanMilestone> {
        val clean = newMilestoneTitle.trim()
        return if (clean.isNotEmpty()) {
            val updated = milestones + PlanMilestone(id = "ms_${UUID.randomUUID()}", title = clean, done = false)
            milestones = updated
            newMilestoneTitle = ""
            updated
        } else {
            milestones
        }
    }

    fun buildResult(finalMilestones: List<PlanMilestone>, pts: Int): PlanEditorResult {
        val resolvedStage = if (isCategory || isSubTheme) null else stage
        val resolvedWeight = if (resolvedStage == null) null else weight
        return PlanEditorResult(
            title = title.trim(),
            note = note.trim(),
            rewardPoints = pts,
            milestones = finalMilestones,
            parentId = if (isCategory) null else parentId,
            stage = resolvedStage,
            weight = resolvedWeight,
            color = if (isCategory) color.ifBlank { "pine" } else color,
            pinned = if (isSubTheme) true else draft.pinned,
        )
    }

    fun hasChanges(): Boolean {
        if (initial.id.isEmpty()) {
            return title.trim().isNotEmpty() || note.trim().isNotEmpty() || milestones.isNotEmpty() || newMilestoneTitle.trim().isNotEmpty()
        }
        return title.trim() != initial.title.trim() ||
            note.trim() != initial.note.trim() ||
            parsePointsInput(points) != initial.rewardPoints ||
            milestones != initial.milestones ||
            parentId != initial.parentId ||
            stage != initial.stage ||
            weight != (initial.weight ?: "secondary") ||
            color != initial.color ||
            newMilestoneTitle.trim().isNotEmpty()
    }

    fun flushPendingDraft() {
        if (savedOrCancelled) return
        savedOrCancelled = true
        val finalMilestones = collectMilestonesWithDraft()
        val pts = parsePointsInput(points)
        if (title.isNotBlank() && pts != null && (draft.id.isEmpty() || hasChanges())) {
            onSave(buildResult(finalMilestones, pts))
        }
    }

    val flushRegistry = LocalEditorDraftFlushRegistry.current
    val flushKey = remember(draft.id, draft.parentId, draft.pinned) { Any() }
    val latestFlush by rememberUpdatedState(::flushPendingDraft)
    DisposableEffect(flushRegistry, flushKey) {
        flushRegistry?.register(flushKey) { latestFlush() }
        onDispose { flushRegistry?.unregister(flushKey) }
    }

    EditorSheetContainer(
        topInsetPadding = 64.dp,
        initialHeightDp = 580.dp,
        surfaceModifier = Modifier.imePadding(),
        onAutoSaveAndClose = { controller ->
            if (!controller.isClosing) {
                flushPendingDraft()
                controller.closeWithAnimation(onDismiss)
            }
        },
        headerContent = { controller ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 20.dp, end = 12.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = when {
                        draft.id.isEmpty() && isCategory -> "新建主题"
                        draft.id.isEmpty() && isSubTheme -> "新建子主题"
                        draft.id.isEmpty() -> "新建规划"
                        isCategory -> "编辑主题"
                        isSubTheme -> "编辑子主题"
                        else -> "编辑规划"
                    },
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.onSurface,
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    onClick = {
                        savedOrCancelled = true
                        controller.closeWithAnimation(onDismiss)
                    },
                ) {
                    Text("取消", color = colors.onSurfaceVariant)
                }
                if (onRequestDelete != null) {
                    TextButton(
                        onClick = {
                            savedOrCancelled = true
                            controller.closeWithAnimation(onRequestDelete)
                        },
                    ) {
                        Text("删除", color = colors.error)
                    }
                }
            }
            HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
        },
        bodyContent = { _ ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = {
                        Text(
                            when {
                                isCategory -> "主题名称"
                                isSubTheme -> "子主题名称"
                                else -> "规划标题"
                            },
                        )
                    },
                    placeholder = {
                        Text(
                            when {
                                isCategory -> "例如：学习、工作、健康"
                                isSubTheme -> "例如：后端架构、体能恢复"
                                else -> "写下阶段目标或关键步骤…"
                            },
                        )
                    },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    label = { Text("备注（可选）") },
                    minLines = 2,
                    maxLines = 4,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("框颜色", style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant)
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (!isCategory) {
                            val inheritSelected = color.isBlank()
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = if (inheritSelected) colors.primaryContainer else studio.surfaceSubtle,
                                border = BorderStroke(if (inheritSelected) 1.5.dp else 0.5.dp, if (inheritSelected) colors.primary else colors.outlineVariant),
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .clickable {
                                        TodoHaptics.tick(view)
                                        color = ""
                                    },
                            ) {
                                Text(
                                    text = "默认",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (inheritSelected) colors.onPrimaryContainer else colors.onSurfaceVariant,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                )
                            }
                        }
                        HABIT_COLOR_KEYS.forEach { key ->
                            val swatch = habitAccentColor(key, studio.isDark, studio.terracotta)
                            val selected = color == key
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .background(swatch)
                                    .then(
                                        if (selected) Modifier.border(2.dp, colors.onSurface, CircleShape)
                                        else Modifier,
                                    )
                                    .clickable {
                                        TodoHaptics.tick(view)
                                        color = key
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (selected) {
                                    Icon(
                                        imageVector = Icons.Rounded.Check,
                                        contentDescription = null,
                                        tint = contrastForegroundOn(swatch),
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            }
                        }
                    }
                }

                // Parent theme / sub-theme selector for non-root plans
                if (!isCategory && rootThemes.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = if (isSubTheme) "归属主题" else "归属主题 / 子主题",
                            style = MaterialTheme.typography.labelLarge,
                            color = colors.onSurfaceVariant,
                        )
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            rootThemes.forEach { theme ->
                                val tSelected = parentId == theme.id
                                FilterChip(
                                    selected = tSelected,
                                    onClick = { parentId = theme.id },
                                    label = { Text(theme.title) },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(tSelected),
                                )
                                if (!isSubTheme) {
                                    val subs = childrenByParent[theme.id].orEmpty()
                                        .filter { it.id != draft.id && it.parentId in rootIds && (it.pinned || childrenByParent[it.id].orEmpty().isNotEmpty()) }
                                    subs.forEach { st ->
                                        val sSelected = parentId == st.id
                                        FilterChip(
                                            selected = sSelected,
                                            onClick = { parentId = st.id },
                                            label = { Text("${theme.title} / ${st.title}") },
                                            colors = chipColors,
                                            border = warmStudioFilterChipBorder(sSelected),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // Stage & Weight pickers for leaf plans
                if (!isCategory && !isSubTheme) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("所属时期", style = MaterialTheme.typography.labelLarge, color = colors.onSurfaceVariant)
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            val unmountedSelected = stage == null
                            FilterChip(
                                selected = unmountedSelected,
                                onClick = { stage = null },
                                label = { Text("未挂树") },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(unmountedSelected),
                            )
                            PERIOD_STAGES.forEach { st ->
                                val sel = stage == st.key
                                FilterChip(
                                    selected = sel,
                                    onClick = { stage = st.key },
                                    label = { Text(st.label) },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(sel),
                                )
                            }
                        }
                    }

                    PointsField(points, { points = it })

                    // Milestones editor card
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = studio.surfaceSubtle,
                        contentColor = colors.onSurface,
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = "里程碑",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier.weight(1f),
                                )
                                if (milestones.isNotEmpty()) {
                                    Text(
                                        text = "${milestones.count { it.done }}/${milestones.size}",
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = studio.success,
                                    )
                                }
                            }

                            milestones.forEach { ms ->
                                val (msBoxTop, msTextTop) = firstLineOpticalOffsets(MaterialTheme.typography.bodySmall.lineHeight, 36.dp, minTextTopPadding = 6.dp)
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.Top,
                                ) {
                                    SubtaskCheckbox(
                                        checked = ms.done,
                                        onToggle = {
                                            milestones = milestones.map {
                                                if (it.id == ms.id) it.copy(done = !it.done) else it
                                            }
                                        },
                                        modifier = Modifier.padding(top = msBoxTop),
                                    )
                                    Text(
                                        text = ms.title,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = if (ms.done) colors.onSurfaceVariant.copy(alpha = 0.6f) else colors.onSurface,
                                        textDecoration = if (ms.done) TextDecoration.LineThrough else TextDecoration.None,
                                        modifier = Modifier
                                            .weight(1f)
                                            .padding(top = msTextTop, bottom = msTextTop),
                                    )
                                    IconButton(
                                        onClick = { milestones = milestones.filterNot { it.id == ms.id } },
                                        modifier = Modifier.size(28.dp),
                                    ) {
                                        Icon(
                                            Icons.Rounded.Close,
                                            contentDescription = "删除里程碑",
                                            tint = colors.onSurfaceVariant,
                                            modifier = Modifier.size(14.dp),
                                        )
                                    }
                                }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                OutlinedTextField(
                                    value = newMilestoneTitle,
                                    onValueChange = { newMilestoneTitle = it },
                                    placeholder = { Text("添加里程碑…") },
                                    singleLine = true,
                                    colors = warmStudioTextFieldColors(),
                                    shape = RoundedCornerShape(10.dp),
                                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                    keyboardActions = KeyboardActions(onDone = { collectMilestonesWithDraft() }),
                                    modifier = Modifier.weight(1f),
                                )
                                TextButton(
                                    enabled = newMilestoneTitle.isNotBlank(),
                                    onClick = {
                                        TodoHaptics.tick(view)
                                        collectMilestonesWithDraft()
                                    },
                                ) {
                                    Text("添加")
                                }
                            }
                        }
                    }
                }
            }
        },
        footerContent = { controller ->
            Button(
                enabled = canSave && !controller.isClosing,
                onClick = {
                    val finalMilestones = collectMilestonesWithDraft()
                    val pts = parsePointsInput(points) ?: return@Button
                    savedOrCancelled = true
                    TodoHaptics.confirm(view)
                    onSave(buildResult(finalMilestones, pts))
                    controller.closeWithAnimation(onDismiss)
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text(if (draft.id.isEmpty()) "添加" else "保存", fontWeight = FontWeight.SemiBold)
            }
        },
    )
}
