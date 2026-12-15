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
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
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
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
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

private fun isRootThemePlan(plan: Plan): Boolean =
    plan.parentId == null && plan.stage == null && plan.weight == null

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
        onPinMainline = { themeId ->
            visiblePlans.filter { isRootThemePlan(it) && it.pinned && it.id != themeId }.forEach { old ->
                repository.updatePlan(old.id) { it.copy(pinned = false) }
            }
            repository.updatePlan(themeId) { it.copy(pinned = true) }
        },
        onDeleteThemeSafely = { theme, isRoot ->
            if (isRoot) {
                val subIds = visiblePlans
                    .filter { it.parentId == theme.id && (it.pinned || (it.stage == null && visiblePlans.any { c -> c.parentId == it.id })) }
                    .map { it.id }
                    .toSet()
                visiblePlans
                    .filter { (it.parentId == theme.id && it.id !in subIds) || (it.parentId != null && it.parentId in subIds) }
                    .forEach { child ->
                        repository.updatePlan(child.id) { it.copy(parentId = null, weight = it.weight ?: "secondary") }
                    }
            } else {
                visiblePlans
                    .filter { it.parentId == theme.id }
                    .forEach { child ->
                        repository.updatePlan(child.id) { it.copy(parentId = theme.parentId, weight = it.weight ?: "secondary") }
                    }
            }
            repository.deletePlan(theme.id)
        },
        onMountPlan = { planId, stage, weight ->
            repository.updatePlan(planId) { current ->
                current.copy(
                    stage = stage,
                    weight = weight ?: current.weight ?: "secondary",
                )
            }
        },
        onQuickAddDraft = { title, parentId ->
            repository.addPlan(
                title = title,
                parentId = parentId,
                stage = null,
                weight = "secondary",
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
    onPinMainline: (themeId: String) -> Unit = {},
    onDeleteThemeSafely: (theme: Plan, isRoot: Boolean) -> Unit = { _, _ -> },
    onMountPlan: (planId: String, stage: String?, weight: String?) -> Unit = { _, _, _ -> },
    onQuickAddDraft: (title: String, parentId: String?) -> Unit = { _, _ -> },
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
    val themes = remember(plans) { plans.filter { isRootThemePlan(it) } }
    val themeIds = remember(themes) { themes.map { it.id }.toSet() }
    val childrenByParent = remember(plans) { plans.filter { it.parentId != null }.groupBy { it.parentId!! } }

    fun isSubTheme(plan: Plan): Boolean =
        plan.parentId != null && plan.parentId in themeIds &&
            (plan.pinned || (plan.stage == null && childrenByParent[plan.id].orEmpty().isNotEmpty()))

    val subThemeIds = remember(plans, themeIds, childrenByParent) {
        plans.filter { isSubTheme(it) }.map { it.id }.toSet()
    }
    val subThemesByTheme = remember(plans, subThemeIds) {
        plans.filter { it.id in subThemeIds }.groupBy { it.parentId!! }
    }
    val actionablePlans = remember(plans, subThemeIds) {
        plans.filter { !isRootThemePlan(it) && it.id !in subThemeIds }
    }
    val freeRootPlans = remember(actionablePlans) {
        actionablePlans.filter { it.parentId == null }
    }

    fun themeOf(plan: Plan): Plan? {
        var cur: Plan? = plan
        var guard = 0
        while (cur?.parentId != null && guard < 4) {
            cur = byId[cur.parentId]
            guard++
        }
        return cur?.takeIf { isRootThemePlan(it) }
    }

    fun subThemeOf(plan: Plan): Plan? =
        plan.parentId?.takeIf { it in subThemeIds }?.let { byId[it] }

    var filterFreeOnly by rememberSaveable { mutableStateOf(false) }
    val selectedNode = if (filterFreeOnly) null else selectedCategoryId?.let { byId[it] }
    val activeSubTheme: Plan? = selectedNode?.takeIf { it.id in subThemeIds }
    val activeTheme: Plan? = when {
        activeSubTheme != null -> themeOf(activeSubTheme)
        selectedNode != null && isRootThemePlan(selectedNode) -> selectedNode
        else -> null
    }
    val defaultParentForNewPlan: String? = if (filterFreeOnly) null else (activeSubTheme?.id ?: activeTheme?.id)

    val scopedLeaves = remember(actionablePlans, activeTheme?.id, activeSubTheme?.id, filterFreeOnly) {
        when {
            filterFreeOnly -> actionablePlans.filter { it.parentId == null || themeOf(it) == null }
            activeSubTheme != null -> actionablePlans.filter { it.parentId == activeSubTheme.id }
            activeTheme != null -> actionablePlans.filter { themeOf(it)?.id == activeTheme.id }
            else -> actionablePlans
        }
    }

    val draftPool = remember(scopedLeaves, actionablePlans) {
        val actionableIds = actionablePlans.map { it.id }.toSet()
        scopedLeaves.filter { it.stage == null && (it.parentId == null || it.parentId !in actionableIds) }
    }

    var editingFocusStage by remember { mutableStateOf<PeriodStageMeta?>(null) }
    var mountingPlan by remember { mutableStateOf<Plan?>(null) }
    var showThemeManager by remember { mutableStateOf(false) }
    var pendingSafeDeleteTheme by remember { mutableStateOf<Pair<Plan, Boolean>?>(null) }
    var quickDraftText by remember { mutableStateOf("") }
    var handledCreateTrigger by remember { mutableStateOf(openCreateTrigger) }
    val collapsedBranches = remember { mutableStateMapOf<String, Boolean>() }

    LaunchedEffect(openCreateTrigger) {
        if (openCreateTrigger > handledCreateTrigger) {
            handledCreateTrigger = openCreateTrigger
            onOpenPlanEditor(Plan(id = "", title = "", parentId = defaultParentForNewPlan, stage = "now", weight = "secondary"))
        }
    }

    val treeLineColor = if (studio.isDark) Color(0xFF2F2E2A) else Color(0xFFDDDAD3)
    val subTreeLineColor = if (studio.isDark) Color(0xFF282724) else Color(0xFFE7E4DD)

    @Composable
    fun PeriodTreeSection(stage: PeriodStageMeta) {
        val isNow = stage.key == "now"
        val stageFreeRoots = remember(freeRootPlans, stage.key, activeTheme?.id, activeSubTheme?.id, filterFreeOnly) {
            if (activeTheme != null || activeSubTheme != null) emptyList()
            else freeRootPlans.filter { it.stage == stage.key }
                .sortedWith(compareBy<Plan> { it.isCompleted() }.thenBy { it.sortOrder ?: Int.MAX_VALUE }.thenByDescending { it.createdAt })
        }
        val stageThemeItems = remember(scopedLeaves, stage.key, filterFreeOnly) {
            if (filterFreeOnly) emptyList()
            else scopedLeaves.filter { it.stage == stage.key && themeOf(it) != null }
                .sortedWith(compareBy<Plan> { it.isCompleted() }.thenBy { it.sortOrder ?: Int.MAX_VALUE }.thenByDescending { it.createdAt })
        }
        val freeChildrenCount = stageFreeRoots.sumOf { childrenByParent[it.id].orEmpty().size }
        val totalCount = stageFreeRoots.size + freeChildrenCount + stageThemeItems.size
        val activeUndoneCount = stageFreeRoots.count { !it.isCompleted() } + stageThemeItems.count { !it.isCompleted() }
        val isNowOverloaded = isNow && activeUndoneCount > 5
        val focusText = periodFocusForStage(stageFocus, stage.key)

        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Clean Period Header (zero border chrome)
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = stage.label,
                    style = if (isNow) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = if (isNow) studio.terracotta else colors.onSurface,
                )
                Text(
                    text = "${stage.subtitle} · $totalCount",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )
                if (focusText.isBlank()) {
                    Text(
                        text = "+ 重点",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.onSurfaceVariant.copy(alpha = 0.8f),
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .clickable {
                                TodoHaptics.tap(view)
                                editingFocusStage = stage
                            }
                            .padding(horizontal = 6.dp, vertical = 3.dp),
                    )
                }
                if (isNowOverloaded) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = studio.warning.copy(alpha = if (studio.isDark) 0.18f else 0.11f),
                    ) {
                        Text(
                            text = "较满 · 建议 3–5 项",
                            style = MaterialTheme.typography.labelSmall,
                            color = studio.warning,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                }
                Text(
                    text = "+ 添加",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Medium,
                    color = colors.onSurfaceVariant,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .clickable {
                            TodoHaptics.tap(view)
                            onOpenPlanEditor(
                                Plan(
                                    id = "",
                                    title = "",
                                    parentId = defaultParentForNewPlan,
                                    stage = stage.key,
                                    weight = "secondary",
                                ),
                            )
                        }
                        .padding(horizontal = 6.dp, vertical = 3.dp),
                )
            }

            // Quiet left-accent Focus quote (hidden when empty)
            if (focusText.isNotBlank()) {
                val barColor = if (isNow) studio.terracotta else colors.outline
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable {
                            TodoHaptics.tap(view)
                            editingFocusStage = stage
                        }
                        .padding(vertical = 2.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .width(2.dp)
                            .fillMaxHeight()
                            .background(barColor, RoundedCornerShape(2.dp)),
                    )
                    Text(
                        text = focusText,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (isNow) colors.onSurface else colors.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                }
            }

            if (stageFreeRoots.isEmpty() && stageThemeItems.isEmpty()) {
                Text(
                    text = "暂无规划，点右上角「+ 添加」直接写。",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant.copy(alpha = 0.72f),
                    modifier = Modifier.padding(vertical = 2.dp),
                )
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    // 1. Free-standing root plans (no forced theme!) + optional rounded-connector children
                    val freeIds = stageFreeRoots.map { it.id }
                    stageFreeRoots.forEachIndexed { idx, freePlan ->
                        val kids = childrenByParent[freePlan.id].orEmpty()
                            .sortedWith(compareBy<Plan> { it.isCompleted() }.thenBy { it.sortOrder ?: Int.MAX_VALUE }.thenByDescending { it.createdAt })
                        val branchKey = "${stage.key}:free:${freePlan.id}"
                        val isCollapsed = collapsedBranches[branchKey] == true
                        val itemAccent = if (freePlan.color.isNotBlank()) {
                            habitAccentColor(freePlan.color, studio.isDark, studio.terracotta)
                        } else {
                            studio.terracotta
                        }
                        TreePlanRow(
                            plan = freePlan,
                            accent = itemAccent,
                            showCustomDot = freePlan.color.isNotBlank() && freePlan.color != "pine",
                            canMoveUp = idx > 0,
                            onMoveUp = {
                                TodoHaptics.tick(view)
                                onMoveUp(freePlan.id, freeIds)
                            },
                            onToggleDone = { onToggleDone(freePlan.id) },
                            onEdit = {
                                TodoHaptics.tap(view)
                                onOpenPlanEditor(freePlan)
                            },
                        )
                        if (kids.isNotEmpty() && !isCollapsed) {
                            val kidIds = kids.map { it.id }
                            Column(modifier = Modifier.fillMaxWidth()) {
                                kids.forEachIndexed { kidIdx, child ->
                                    TreeBranchItem(
                                        isLast = kidIdx == kids.lastIndex,
                                        lineColor = treeLineColor,
                                    ) {
                                        val childAccent = if (child.color.isNotBlank()) {
                                            habitAccentColor(child.color, studio.isDark, itemAccent)
                                        } else {
                                            itemAccent
                                        }
                                        TreePlanRow(
                                            plan = child,
                                            accent = childAccent,
                                            showCustomDot = child.color.isNotBlank() && child.color != freePlan.color && child.color != "pine",
                                            canMoveUp = kidIdx > 0,
                                            onMoveUp = {
                                                TodoHaptics.tick(view)
                                                onMoveUp(child.id, kidIds)
                                            },
                                            onToggleDone = { onToggleDone(child.id) },
                                            onEdit = {
                                                TodoHaptics.tap(view)
                                                onOpenPlanEditor(child)
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // 2. Self-created Theme Branches (ZERO nested card boxes — silky rounded L-connectors!)
                    val groupedByTheme = stageThemeItems.groupBy { themeOf(it) }
                    val orderedThemes = themes.filter { it in groupedByTheme.keys }
                    val themeOrderIds = themes.map { it.id }
                    orderedThemes.forEachIndexed { themeIdx, theme ->
                        val itemsInTheme = groupedByTheme[theme].orEmpty()
                        val themeAccent = habitAccentColor(theme.color, studio.isDark, studio.terracotta)
                        val directItems = itemsInTheme.filter { subThemeOf(it) == null }
                        val groupedSubs = itemsInTheme.mapNotNull { p -> subThemeOf(p)?.let { it to p } }
                            .groupBy({ it.first }, { it.second })
                        val allThemeSubs = subThemesByTheme[theme.id].orEmpty()
                        val orderedSubs = allThemeSubs.filter { it in groupedSubs.keys }
                        val themeBranchKey = "${stage.key}:theme:${theme.id}"
                        val themeCollapsed = collapsedBranches[themeBranchKey] == true

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = if (themeIdx > 0 || stageFreeRoots.isNotEmpty()) 6.dp else 0.dp),
                        ) {
                            // Flat foldable Theme header
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable {
                                        TodoHaptics.tick(view)
                                        collapsedBranches[themeBranchKey] = !themeCollapsed
                                    }
                                    .padding(vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(
                                    imageVector = if (themeCollapsed) Icons.AutoMirrored.Rounded.KeyboardArrowRight else Icons.Rounded.KeyboardArrowDown,
                                    contentDescription = if (themeCollapsed) "展开主题" else "收起主题",
                                    tint = colors.onSurfaceVariant,
                                    modifier = Modifier.size(16.dp),
                                )
                                Text(
                                    text = theme.title,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(theme)
                                        },
                                )
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = studio.surfaceSubtle,
                                ) {
                                    Text(
                                        text = "${itemsInTheme.size}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                                    )
                                }
                                Spacer(Modifier.weight(1f))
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
                                            modifier = Modifier.size(15.dp),
                                        )
                                    }
                                }
                                Text(
                                    text = "+",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(
                                                Plan(id = "", title = "", parentId = theme.id, stage = stage.key, weight = "secondary"),
                                            )
                                        }
                                        .padding(horizontal = 6.dp, vertical = 1.dp),
                                )
                            }

                            if (!themeCollapsed) {
                                val totalBranchChildren = directItems.size + orderedSubs.size
                                val directIds = directItems.map { it.id }

                                // Direct leaf plans under theme with rounded L-connectors
                                directItems.forEachIndexed { itemIdx, plan ->
                                    val isLastInTheme = (itemIdx == totalBranchChildren - 1)
                                    val itemAccent = if (plan.color.isNotBlank()) {
                                        habitAccentColor(plan.color, studio.isDark, themeAccent)
                                    } else {
                                        themeAccent
                                    }
                                    TreeBranchItem(
                                        isLast = isLastInTheme,
                                        lineColor = treeLineColor,
                                    ) {
                                        TreePlanRow(
                                            plan = plan,
                                            accent = itemAccent,
                                            showCustomDot = plan.color.isNotBlank() && plan.color != theme.color && plan.color != "pine",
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

                                // Subtheme branches with unmistakable "子主题 · N" pill & nested rounded L-connectors
                                val subOrderIds = allThemeSubs.map { it.id }
                                orderedSubs.forEachIndexed { subIdx, sub ->
                                    val isLastInTheme = (directItems.size + subIdx == totalBranchChildren - 1)
                                    val subItems = groupedSubs[sub].orEmpty()
                                    val subItemIds = subItems.map { it.id }
                                    val subKey = "${stage.key}:sub:${sub.id}"
                                    val subCollapsed = collapsedBranches[subKey] == true
                                    val subAccent = if (sub.color.isNotBlank()) {
                                        habitAccentColor(sub.color, studio.isDark, themeAccent)
                                    } else {
                                        themeAccent
                                    }

                                    TreeBranchItem(
                                        isLast = isLastInTheme,
                                        lineColor = treeLineColor,
                                    ) {
                                        Column(modifier = Modifier.fillMaxWidth()) {
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .clickable {
                                                        TodoHaptics.tick(view)
                                                        collapsedBranches[subKey] = !subCollapsed
                                                    }
                                                    .padding(vertical = 5.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Icon(
                                                    imageVector = if (subCollapsed) Icons.AutoMirrored.Rounded.KeyboardArrowRight else Icons.Rounded.KeyboardArrowDown,
                                                    contentDescription = if (subCollapsed) "展开子主题" else "收起子主题",
                                                    tint = colors.onSurfaceVariant,
                                                    modifier = Modifier.size(15.dp),
                                                )
                                                Text(
                                                    text = sub.title,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    fontWeight = FontWeight.Medium,
                                                    color = colors.onSurface,
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .clickable {
                                                            TodoHaptics.tap(view)
                                                            onOpenPlanEditor(sub)
                                                        },
                                                )
                                                Surface(
                                                    shape = RoundedCornerShape(999.dp),
                                                    color = studio.surfaceSubtle,
                                                ) {
                                                    Text(
                                                        text = "子主题 · ${subItems.size}",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = colors.onSurfaceVariant,
                                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp),
                                                    )
                                                }
                                                Spacer(Modifier.weight(1f))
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
                                                            modifier = Modifier.size(14.dp),
                                                        )
                                                    }
                                                }
                                                Text(
                                                    text = "+",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    color = colors.onSurfaceVariant,
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .clickable {
                                                            TodoHaptics.tap(view)
                                                            onOpenPlanEditor(
                                                                Plan(id = "", title = "", parentId = sub.id, stage = stage.key, weight = "secondary"),
                                                            )
                                                        }
                                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                                )
                                            }

                                            if (!subCollapsed) {
                                                subItems.forEachIndexed { itemIdx, plan ->
                                                    val itemAccent = if (plan.color.isNotBlank()) {
                                                        habitAccentColor(plan.color, studio.isDark, subAccent)
                                                    } else {
                                                        subAccent
                                                    }
                                                    TreeBranchItem(
                                                        isLast = itemIdx == subItems.lastIndex,
                                                        lineColor = subTreeLineColor,
                                                    ) {
                                                        TreePlanRow(
                                                            plan = plan,
                                                            accent = itemAccent,
                                                            showCustomDot = plan.color.isNotBlank() && plan.color != sub.color && plan.color != "pine",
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

    val leadTheme: Plan? = remember(themes, actionablePlans) {
        themes.firstOrNull { it.pinned }
            ?: themes.firstOrNull { t -> actionablePlans.any { it.stage == "now" && themeOf(it)?.id == t.id } }
            ?: themes.firstOrNull()
    }
    var showDraftPool by rememberSaveable { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .imePadding(),
            contentPadding = TodoPageLayout.padding(bottomPadding, top = TodoPageLayout.top),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // 1. Unified Mainline Hero Card ("唯一主线" + Focus Statement + Pinned Mainline Branch)
            item(key = "mainline_hero_card") {
                val nowItemsAll = remember(actionablePlans) { actionablePlans.filter { it.stage == "now" } }
                val leadItems = remember(nowItemsAll, leadTheme?.id) {
                    if (leadTheme == null) emptyList()
                    else nowItemsAll.filter { themeOf(it)?.id == leadTheme.id }
                        .sortedWith(compareBy<Plan> { it.isCompleted() }.thenBy { it.sortOrder ?: Int.MAX_VALUE }.thenByDescending { it.createdAt })
                }
                val leadDone = leadItems.count { it.isCompleted() }
                val focusText = periodFocusForStage(stageFocus, "now")
                val dashIdx = focusText.indexOf(" —— ")
                val focusHead = if (dashIdx >= 0) focusText.substring(0, dashIdx) else focusText
                val focusSub = if (dashIdx >= 0) focusText.substring(dashIdx + 4) else ""
                val undoneNowTotal = nowItemsAll.count { !it.isCompleted() }

                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.surface,
                    contentColor = colors.onSurface,
                    border = BorderStroke(0.75.dp, studio.terracotta.copy(alpha = if (studio.isDark) 0.30f else 0.24f)),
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
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = studio.terracotta.copy(alpha = if (studio.isDark) 0.16f else 0.10f),
                            ) {
                                Text(
                                    text = "唯一主线",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = studio.terracotta,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                            if (undoneNowTotal > 5) {
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = studio.warning.copy(alpha = if (studio.isDark) 0.18f else 0.11f),
                                ) {
                                    Text(
                                        text = "较满 · 建议 3–5 项",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = studio.warning,
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                    )
                                }
                            }
                            Spacer(Modifier.weight(1f))
                            if (leadItems.isNotEmpty()) {
                                Text(
                                    text = "$leadDone/${leadItems.size} 完成",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.onSurfaceVariant,
                                )
                            }
                        }

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    TodoHaptics.tap(view)
                                    editingFocusStage = PERIOD_STAGES[0]
                                }
                                .padding(vertical = 1.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = focusHead.ifBlank { "点此写下当下最核心的主线宣言…" },
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = if (focusHead.isNotBlank()) FontWeight.SemiBold else FontWeight.Normal,
                                color = if (focusHead.isNotBlank()) colors.onSurface else colors.onSurfaceVariant,
                            )
                            if (focusSub.isNotBlank()) {
                                Text(
                                    text = focusSub,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.onSurfaceVariant,
                                )
                            }
                        }

                        if (leadTheme != null) {
                            HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
                            val leadAccent = habitAccentColor(leadTheme.color, studio.isDark, studio.terracotta)
                            val leadDirect = leadItems.filter { subThemeOf(it) == null }
                            val leadDirectIds = leadDirect.map { it.id }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = leadTheme.title,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(leadTheme)
                                        },
                                )
                                Surface(shape = RoundedCornerShape(999.dp), color = studio.surfaceSubtle) {
                                    Text(
                                        text = "${leadItems.size}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                                    )
                                }
                                Spacer(Modifier.weight(1f))
                                Text(
                                    text = "+子主题",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(Plan(id = "", title = "", parentId = leadTheme.id, pinned = true, stage = null))
                                        }
                                        .padding(horizontal = 5.dp, vertical = 2.dp),
                                )
                                Text(
                                    text = "+ 规划",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(Plan(id = "", title = "", parentId = leadTheme.id, stage = "now", weight = "secondary"))
                                        }
                                        .padding(horizontal = 5.dp, vertical = 2.dp),
                                )
                                IconButton(
                                    onClick = {
                                        TodoHaptics.tap(view)
                                        pendingSafeDeleteTheme = leadTheme to true
                                    },
                                    modifier = Modifier.size(24.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.DeleteOutline,
                                        contentDescription = "删除主题",
                                        tint = colors.onSurfaceVariant.copy(alpha = 0.72f),
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            }
                            val leadSubs = subThemesByTheme[leadTheme.id].orEmpty()
                            val leadGroupedSubs = leadItems.mapNotNull { p -> subThemeOf(p)?.let { it to p } }.groupBy({ it.first }, { it.second })
                            val leadTotalChildren = leadDirect.size + leadSubs.size
                            Column(modifier = Modifier.fillMaxWidth()) {
                                leadDirect.forEachIndexed { idx, plan ->
                                    TreeBranchItem(isLast = idx == leadTotalChildren - 1, lineColor = treeLineColor) {
                                        TreePlanRow(
                                            plan = plan,
                                            accent = if (plan.color.isNotBlank()) habitAccentColor(plan.color, studio.isDark, leadAccent) else leadAccent,
                                            showCustomDot = plan.color.isNotBlank() && plan.color != leadTheme.color && plan.color != "pine",
                                            canMoveUp = idx > 0,
                                            onMoveUp = {
                                                TodoHaptics.tick(view)
                                                onMoveUp(plan.id, leadDirectIds)
                                            },
                                            onToggleDone = { onToggleDone(plan.id) },
                                            onEdit = {
                                                TodoHaptics.tap(view)
                                                onOpenPlanEditor(plan)
                                            },
                                        )
                                    }
                                }
                                leadSubs.forEachIndexed { subIdx, sub ->
                                    val subItems = leadGroupedSubs[sub].orEmpty()
                                    val subItemIds = subItems.map { it.id }
                                    val subKey = "now:lead:sub:${sub.id}"
                                    val subCollapsed = collapsedBranches[subKey] == true
                                    TreeBranchItem(isLast = leadDirect.size + subIdx == leadTotalChildren - 1, lineColor = treeLineColor) {
                                        Column(modifier = Modifier.fillMaxWidth()) {
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .clickable {
                                                        TodoHaptics.tick(view)
                                                        collapsedBranches[subKey] = !subCollapsed
                                                    }
                                                    .padding(vertical = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Icon(
                                                    imageVector = if (subCollapsed) Icons.AutoMirrored.Rounded.KeyboardArrowRight else Icons.Rounded.KeyboardArrowDown,
                                                    contentDescription = null,
                                                    tint = colors.onSurfaceVariant,
                                                    modifier = Modifier.size(15.dp),
                                                )
                                                Text(
                                                    text = sub.title,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    fontWeight = FontWeight.Medium,
                                                    color = colors.onSurface,
                                                    modifier = Modifier.clickable { TodoHaptics.tap(view); onOpenPlanEditor(sub) },
                                                )
                                                Surface(
                                                    shape = RoundedCornerShape(999.dp),
                                                    color = studio.terracotta.copy(alpha = if (studio.isDark) 0.16f else 0.10f),
                                                ) {
                                                    Text(
                                                        text = "子主题 · ${subItems.size}",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = studio.terracotta,
                                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                                                    )
                                                }
                                                Spacer(Modifier.weight(1f))
                                                Text(
                                                    text = "+",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    color = colors.onSurfaceVariant,
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .clickable {
                                                            TodoHaptics.tap(view)
                                                            onOpenPlanEditor(Plan(id = "", title = "", parentId = sub.id, stage = "now", weight = "secondary"))
                                                        }
                                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                                )
                                                IconButton(
                                                    onClick = {
                                                        TodoHaptics.tap(view)
                                                        pendingSafeDeleteTheme = sub to false
                                                    },
                                                    modifier = Modifier.size(22.dp),
                                                ) {
                                                    Icon(
                                                        imageVector = Icons.Rounded.DeleteOutline,
                                                        contentDescription = "删除子主题",
                                                        tint = colors.onSurfaceVariant.copy(alpha = 0.72f),
                                                        modifier = Modifier.size(14.dp),
                                                    )
                                                }
                                            }
                                            if (!subCollapsed) {
                                                subItems.forEachIndexed { itemIdx, plan ->
                                                    TreeBranchItem(isLast = itemIdx == subItems.lastIndex, lineColor = subTreeLineColor) {
                                                        TreePlanRow(
                                                            plan = plan,
                                                            accent = if (plan.color.isNotBlank()) habitAccentColor(plan.color, studio.isDark, leadAccent) else leadAccent,
                                                            showCustomDot = plan.color.isNotBlank() && plan.color != sub.color && plan.color != "pine",
                                                            canMoveUp = itemIdx > 0,
                                                            onMoveUp = { TodoHaptics.tick(view); onMoveUp(plan.id, subItemIds) },
                                                            onToggleDone = { onToggleDone(plan.id) },
                                                            onEdit = { TodoHaptics.tap(view); onOpenPlanEditor(plan) },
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

            // 2. Parallel Active Flow ("同步推进" — other themes + free-standing plans in "now")
            item(key = "period_now_parallel") {
                val otherThemesNow = remember(themes, leadTheme?.id) { themes.filter { it.id != leadTheme?.id } }
                val nowFree = remember(freeRootPlans) {
                    freeRootPlans.filter { it.stage == "now" }
                        .sortedWith(compareBy<Plan> { it.isCompleted() }.thenBy { it.sortOrder ?: Int.MAX_VALUE }.thenByDescending { it.createdAt })
                }
                val nowOtherItems = remember(actionablePlans, leadTheme?.id) {
                    actionablePlans.filter { it.stage == "now" && themeOf(it)?.id != leadTheme?.id && themeOf(it) != null }
                        .sortedWith(compareBy<Plan> { it.isCompleted() }.thenBy { it.sortOrder ?: Int.MAX_VALUE }.thenByDescending { it.createdAt })
                }
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "同步推进",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.onSurfaceVariant,
                        )
                        HorizontalDivider(modifier = Modifier.weight(1f), thickness = 0.5.dp, color = colors.outlineVariant)
                        Text(
                            text = "管理主题",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable {
                                    TodoHaptics.tap(view)
                                    showThemeManager = true
                                }
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                        Text(
                            text = "+ 记一条",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable {
                                    TodoHaptics.tap(view)
                                    onOpenPlanEditor(Plan(id = "", title = "", parentId = null, stage = "now", weight = "secondary"))
                                }
                                .padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }

                    val groupedOther = nowOtherItems.groupBy { themeOf(it) }
                    val themeOrderIds = themes.map { it.id }
                    otherThemesNow.forEachIndexed { themeIdx, theme ->
                        val itemsInTheme = groupedOther[theme].orEmpty()
                        val themeAccent = habitAccentColor(theme.color, studio.isDark, studio.terracotta)
                        val directItems = itemsInTheme.filter { subThemeOf(it) == null }
                        val groupedSubs = itemsInTheme.mapNotNull { p -> subThemeOf(p)?.let { it to p } }.groupBy({ it.first }, { it.second })
                        val allThemeSubs = subThemesByTheme[theme.id].orEmpty()
                        val orderedSubs = allThemeSubs
                        val themeBranchKey = "now:parallel:${theme.id}"
                        val themeCollapsed = collapsedBranches[themeBranchKey] == true

                        Column(modifier = Modifier.fillMaxWidth()) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable {
                                        TodoHaptics.tick(view)
                                        collapsedBranches[themeBranchKey] = !themeCollapsed
                                    }
                                    .padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(
                                    imageVector = if (themeCollapsed) Icons.AutoMirrored.Rounded.KeyboardArrowRight else Icons.Rounded.KeyboardArrowDown,
                                    contentDescription = if (themeCollapsed) "展开主题" else "收起主题",
                                    tint = colors.onSurfaceVariant,
                                    modifier = Modifier.size(16.dp),
                                )
                                Text(
                                    text = theme.title,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(theme)
                                        },
                                )
                                Surface(shape = RoundedCornerShape(999.dp), color = studio.surfaceSubtle) {
                                    Text(
                                        text = "${itemsInTheme.size}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                                    )
                                }
                                Spacer(Modifier.weight(1f))
                                Text(
                                    text = "设主线",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = studio.terracotta,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.confirm(view)
                                            onPinMainline(theme.id)
                                        }
                                        .padding(horizontal = 5.dp, vertical = 2.dp),
                                )
                                Text(
                                    text = "+子主题",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(Plan(id = "", title = "", parentId = theme.id, pinned = true, stage = null))
                                        }
                                        .padding(horizontal = 5.dp, vertical = 2.dp),
                                )
                                Text(
                                    text = "+",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = colors.onSurfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            onOpenPlanEditor(Plan(id = "", title = "", parentId = theme.id, stage = "now", weight = "secondary"))
                                        }
                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                )
                                IconButton(
                                    onClick = {
                                        TodoHaptics.tap(view)
                                        pendingSafeDeleteTheme = theme to true
                                    },
                                    modifier = Modifier.size(24.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.DeleteOutline,
                                        contentDescription = "删除主题",
                                        tint = colors.onSurfaceVariant.copy(alpha = 0.72f),
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            }

                            if (!themeCollapsed) {
                                val totalChildren = directItems.size + orderedSubs.size
                                val directIds = directItems.map { it.id }
                                directItems.forEachIndexed { idx, plan ->
                                    TreeBranchItem(isLast = idx == totalChildren - 1, lineColor = treeLineColor) {
                                        TreePlanRow(
                                            plan = plan,
                                            accent = if (plan.color.isNotBlank()) habitAccentColor(plan.color, studio.isDark, themeAccent) else themeAccent,
                                            showCustomDot = plan.color.isNotBlank() && plan.color != theme.color && plan.color != "pine",
                                            canMoveUp = idx > 0,
                                            onMoveUp = { TodoHaptics.tick(view); onMoveUp(plan.id, directIds) },
                                            onToggleDone = { onToggleDone(plan.id) },
                                            onEdit = { TodoHaptics.tap(view); onOpenPlanEditor(plan) },
                                        )
                                    }
                                }
                                orderedSubs.forEachIndexed { subIdx, sub ->
                                    val subItems = groupedSubs[sub].orEmpty()
                                    val subItemIds = subItems.map { it.id }
                                    val subKey = "now:parallel:sub:${sub.id}"
                                    val subCollapsed = collapsedBranches[subKey] == true
                                    TreeBranchItem(isLast = directItems.size + subIdx == totalChildren - 1, lineColor = treeLineColor) {
                                        Column(modifier = Modifier.fillMaxWidth()) {
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .clickable {
                                                        TodoHaptics.tick(view)
                                                        collapsedBranches[subKey] = !subCollapsed
                                                    }
                                                    .padding(vertical = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Icon(
                                                    imageVector = if (subCollapsed) Icons.AutoMirrored.Rounded.KeyboardArrowRight else Icons.Rounded.KeyboardArrowDown,
                                                    contentDescription = null,
                                                    tint = colors.onSurfaceVariant,
                                                    modifier = Modifier.size(15.dp),
                                                )
                                                Text(
                                                    text = sub.title,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    fontWeight = FontWeight.Medium,
                                                    color = colors.onSurface,
                                                    modifier = Modifier.clickable { TodoHaptics.tap(view); onOpenPlanEditor(sub) },
                                                )
                                                Surface(
                                                    shape = RoundedCornerShape(999.dp),
                                                    color = studio.terracotta.copy(alpha = if (studio.isDark) 0.16f else 0.10f),
                                                ) {
                                                    Text(
                                                        text = "子主题 · ${subItems.size}",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = studio.terracotta,
                                                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                                                    )
                                                }
                                                Spacer(Modifier.weight(1f))
                                                Text(
                                                    text = "+",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    color = colors.onSurfaceVariant,
                                                    modifier = Modifier
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .clickable {
                                                            TodoHaptics.tap(view)
                                                            onOpenPlanEditor(Plan(id = "", title = "", parentId = sub.id, stage = "now", weight = "secondary"))
                                                        }
                                                        .padding(horizontal = 5.dp, vertical = 1.dp),
                                                )
                                                IconButton(
                                                    onClick = {
                                                        TodoHaptics.tap(view)
                                                        pendingSafeDeleteTheme = sub to false
                                                    },
                                                    modifier = Modifier.size(22.dp),
                                                ) {
                                                    Icon(
                                                        imageVector = Icons.Rounded.DeleteOutline,
                                                        contentDescription = "删除子主题",
                                                        tint = colors.onSurfaceVariant.copy(alpha = 0.72f),
                                                        modifier = Modifier.size(14.dp),
                                                    )
                                                }
                                            }
                                            if (!subCollapsed) {
                                                subItems.forEachIndexed { itemIdx, plan ->
                                                    TreeBranchItem(isLast = itemIdx == subItems.lastIndex, lineColor = subTreeLineColor) {
                                                        TreePlanRow(
                                                            plan = plan,
                                                            accent = if (plan.color.isNotBlank()) habitAccentColor(plan.color, studio.isDark, themeAccent) else themeAccent,
                                                            showCustomDot = plan.color.isNotBlank() && plan.color != sub.color && plan.color != "pine",
                                                            canMoveUp = itemIdx > 0,
                                                            onMoveUp = { TodoHaptics.tick(view); onMoveUp(plan.id, subItemIds) },
                                                            onToggleDone = { onToggleDone(plan.id) },
                                                            onEdit = { TodoHaptics.tap(view); onOpenPlanEditor(plan) },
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

                    // Free-standing active plans (no theme needed)
                    if (nowFree.isNotEmpty()) {
                        val freeIds = nowFree.map { it.id }
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                text = "自由推进 · ${nowFree.size}",
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.onSurfaceVariant,
                                modifier = Modifier.padding(vertical = 3.dp),
                            )
                            nowFree.forEachIndexed { idx, plan ->
                                TreePlanRow(
                                    plan = plan,
                                    accent = if (plan.color.isNotBlank()) habitAccentColor(plan.color, studio.isDark, studio.terracotta) else studio.terracotta,
                                    showCustomDot = plan.color.isNotBlank() && plan.color != "pine",
                                    canMoveUp = idx > 0,
                                    onMoveUp = { TodoHaptics.tick(view); onMoveUp(plan.id, freeIds) },
                                    onToggleDone = { onToggleDone(plan.id) },
                                    onEdit = { TodoHaptics.tap(view); onOpenPlanEditor(plan) },
                                )
                            }
                        }
                    }
                }
            }

            // 3. Quiet Queue Panel ("之后" + "未来" — Grouped by Theme & Subtheme with rounded L-connectors)
            item(key = "period_queue") {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = studio.surfaceSubtle,
                    contentColor = colors.onSurface,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        PeriodTreeSection(PERIOD_STAGES[1])
                        HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
                        PeriodTreeSection(PERIOD_STAGES[2])
                    }
                }
            }

            // 4. Quiet Collapsible Draft Pool (collapsed when empty to keep vertical density high)
            item(key = "draft_pool_card") {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .clickable {
                                TodoHaptics.tick(view)
                                showDraftPool = !showDraftPool
                            }
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = if (showDraftPool || draftPool.isNotEmpty()) Icons.Rounded.KeyboardArrowDown else Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = null,
                            tint = colors.onSurfaceVariant,
                            modifier = Modifier.size(16.dp),
                        )
                        Text(
                            text = "草稿池 · ${draftPool.size}",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier.weight(1f),
                        )
                    }

                    if (showDraftPool || draftPool.isNotEmpty()) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            OutlinedTextField(
                                value = quickDraftText,
                                onValueChange = { quickDraftText = it },
                                placeholder = { Text("先记一条想法，稍后再挂上…") },
                                singleLine = true,
                                colors = warmStudioTextFieldColors(),
                                shape = RoundedCornerShape(12.dp),
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(
                                    onDone = {
                                        val clean = quickDraftText.trim()
                                        if (clean.isNotEmpty()) {
                                            TodoHaptics.confirm(view)
                                            onQuickAddDraft(clean, null)
                                            quickDraftText = ""
                                        }
                                    },
                                ),
                                modifier = Modifier.weight(1f),
                            )
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = if (quickDraftText.isNotBlank()) colors.primary else studio.surfaceSubtle,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(12.dp))
                                    .clickable(enabled = quickDraftText.isNotBlank()) {
                                        val clean = quickDraftText.trim()
                                        if (clean.isNotEmpty()) {
                                            TodoHaptics.confirm(view)
                                            onQuickAddDraft(clean, null)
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

                        if (draftPool.isNotEmpty()) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                draftPool.forEach { draft ->
                                    val done = draft.isCompleted()
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(10.dp))
                                            .clickable {
                                                TodoHaptics.tap(view)
                                                onOpenPlanEditor(draft)
                                            }
                                            .padding(horizontal = 2.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        AnimatedTodoCheckbox(
                                            checked = done,
                                            checkedFillColor = studio.success,
                                            checkmarkColor = contrastForegroundOn(studio.success),
                                            uncheckedBorderColor = colors.outline,
                                            onToggle = { onToggleDone(draft.id) },
                                        )
                                        Text(
                                            text = draft.title,
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = if (done) colors.onSurfaceVariant.copy(alpha = 0.6f) else colors.onSurface,
                                            textDecoration = if (done) TextDecoration.LineThrough else TextDecoration.None,
                                            modifier = Modifier
                                                .weight(1f)
                                                .padding(horizontal = 4.dp),
                                        )
                                        Surface(
                                            shape = RoundedCornerShape(999.dp),
                                            color = studio.terracotta.copy(alpha = if (studio.isDark) 0.18f else 0.11f),
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .clickable {
                                                    TodoHaptics.tap(view)
                                                    mountingPlan = draft
                                                },
                                        ) {
                                            Text(
                                                text = "挂入",
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.SemiBold,
                                                color = studio.terracotta,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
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

    if (showThemeManager) {
        WarmStudioAlertDialog(
            onDismissRequest = { showThemeManager = false },
            title = { Text("管理主题") },
            text = {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (themes.isEmpty()) {
                        Text(
                            text = "还没有主题，可点击下方「+ 新建主题」。",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant,
                        )
                    } else {
                        themes.forEach { theme ->
                            val isLead = theme.id == leadTheme?.id
                            val count = actionablePlans.count { themeOf(it)?.id == theme.id }
                            val subs = subThemesByTheme[theme.id].orEmpty()
                            val dot = habitAccentColor(theme.color, studio.isDark, studio.terracotta)
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = studio.surfaceSubtle,
                                border = BorderStroke(0.5.dp, colors.outlineVariant),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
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
                                                .clip(CircleShape)
                                                .background(dot),
                                        )
                                        Text(
                                            text = theme.title,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.onSurface,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier
                                                .weight(1f)
                                                .clickable {
                                                    showThemeManager = false
                                                    onOpenPlanEditor(theme)
                                                },
                                        )
                                        Text(
                                            text = "${count}项",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.onSurfaceVariant,
                                        )
                                        if (isLead) {
                                            Text(
                                                text = "主线",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = studio.terracotta,
                                                fontWeight = FontWeight.SemiBold,
                                            )
                                        } else {
                                            Text(
                                                text = "设主线",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = studio.terracotta,
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(6.dp))
                                                    .clickable {
                                                        TodoHaptics.confirm(view)
                                                        onPinMainline(theme.id)
                                                    }
                                                    .padding(horizontal = 4.dp, vertical = 2.dp),
                                            )
                                        }
                                        IconButton(
                                            onClick = {
                                                TodoHaptics.tap(view)
                                                pendingSafeDeleteTheme = theme to true
                                            },
                                            modifier = Modifier.size(26.dp),
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.DeleteOutline,
                                                contentDescription = "删除主题",
                                                tint = colors.error,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                    }
                                    if (subs.isNotEmpty()) {
                                        HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
                                        subs.forEach { sub ->
                                            val subCount = actionablePlans.count { it.parentId == sub.id }
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .padding(start = 12.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Text(
                                                    text = sub.title,
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = colors.onSurfaceVariant,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                    modifier = Modifier
                                                        .weight(1f)
                                                        .clickable {
                                                            showThemeManager = false
                                                            onOpenPlanEditor(sub)
                                                        },
                                                )
                                                Text(
                                                    text = "子主题 · $subCount",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = studio.terracotta,
                                                )
                                                IconButton(
                                                    onClick = {
                                                        TodoHaptics.tap(view)
                                                        pendingSafeDeleteTheme = sub to false
                                                    },
                                                    modifier = Modifier.size(24.dp),
                                                ) {
                                                    Icon(
                                                        imageVector = Icons.Rounded.DeleteOutline,
                                                        contentDescription = "删除子主题",
                                                        tint = colors.error,
                                                        modifier = Modifier.size(15.dp),
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Text(
                        text = "删除主题时，下属规划会自动保留为自由推进，不会丢失。",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.onSurfaceVariant.copy(alpha = 0.8f),
                    )
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        TodoHaptics.tap(view)
                        showThemeManager = false
                        onOpenPlanEditor(Plan(id = "", title = "", parentId = null, stage = null, weight = null, color = "pine"))
                    },
                ) {
                    Text("+ 新建主题", fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showThemeManager = false }) {
                    Text("关闭", color = colors.onSurfaceVariant)
                }
            },
        )
    }

    pendingSafeDeleteTheme?.let { (target, isRoot) ->
        val affectedCount = if (isRoot) {
            actionablePlans.count { themeOf(it)?.id == target.id }
        } else {
            actionablePlans.count { it.parentId == target.id }
        }
        val titleText = if (isRoot) "删除主题" else "删除子主题"
        val bodyText = when {
            isRoot && affectedCount > 0 -> "确定删除主题「${target.title}」吗？下属 $affectedCount 项规划将自动保留为「自由推进」，不会丢失。"
            !isRoot && affectedCount > 0 -> "确定删除子主题「${target.title}」吗？下属 $affectedCount 项规划将自动回到所属主题下，不会丢失。"
            else -> "确定删除「${target.title}」吗？"
        }
        WarmStudioAlertDialog(
            onDismissRequest = { pendingSafeDeleteTheme = null },
            title = { Text(titleText) },
            text = { Text(bodyText) },
            confirmButton = {
                TextButton(
                    onClick = {
                        TodoHaptics.confirm(view)
                        onDeleteThemeSafely(target, isRoot)
                        pendingSafeDeleteTheme = null
                    },
                ) {
                    Text("删除", color = colors.error, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingSafeDeleteTheme = null }) {
                    Text("取消", color = colors.onSurfaceVariant)
                }
            },
        )
    }
}

@Composable
private fun TreeBranchItem(
    isLast: Boolean,
    lineColor: Color,
    content: @Composable () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .drawBehind {
                val strokeWidth = 1.25.dp.toPx()
                val trunkX = 7.dp.toPx()
                val elbowY = 19.dp.toPx().coerceAtMost(size.height * 0.55f)
                val radius = 8.dp.toPx().coerceAtMost(elbowY)
                val endX = 19.dp.toPx()
                val stroke = Stroke(width = strokeWidth, cap = StrokeCap.Round)

                val elbow = Path().apply {
                    moveTo(trunkX, 0f)
                    lineTo(trunkX, (elbowY - radius).coerceAtLeast(0f))
                    quadraticTo(trunkX, elbowY, trunkX + radius, elbowY)
                    lineTo(endX, elbowY)
                }
                drawPath(path = elbow, color = lineColor, style = stroke)

                if (!isLast) {
                    drawLine(
                        color = lineColor,
                        start = Offset(trunkX, (elbowY - radius).coerceAtLeast(0f)),
                        end = Offset(trunkX, size.height),
                        strokeWidth = strokeWidth,
                        cap = StrokeCap.Round,
                    )
                }
            }
            .padding(start = 22.dp),
    ) {
        content()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TreePlanRow(
    plan: Plan,
    accent: Color,
    showCustomDot: Boolean,
    canMoveUp: Boolean,
    onMoveUp: () -> Unit,
    onToggleDone: () -> Unit,
    onEdit: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val done = plan.isCompleted()
    val (boxTop, textTop) = firstLineOpticalOffsets(MaterialTheme.typography.bodyMedium.lineHeight, 36.dp, minTextTopPadding = 7.dp)
    val textBottom = maxOf(textTop, 7.dp)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onEdit)
            .padding(end = 2.dp),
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
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = plan.title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = if (done) colors.onSurfaceVariant.copy(alpha = 0.55f) else colors.onSurface,
                    textDecoration = if (done) TextDecoration.LineThrough else TextDecoration.None,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (showCustomDot && !done) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(accent),
                    )
                }
            }
            if (plan.note.isNotBlank()) {
                Text(
                    text = plan.note,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant.copy(alpha = 0.85f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            val msDone = plan.milestones.count { it.done }
            val msTotal = plan.milestones.size
            if (msTotal > 0 || plan.rewardPoints != 0) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (msTotal > 0) {
                        Text(
                            text = "里程碑 $msDone/$msTotal",
                            style = MaterialTheme.typography.labelSmall,
                            color = if (msDone == msTotal) studio.success else colors.onSurfaceVariant,
                        )
                    }
                    if (plan.rewardPoints != 0) {
                        val pos = plan.rewardPoints > 0
                        Text(
                            text = (if (pos) "+" else "") + "${plan.rewardPoints} 分",
                            style = MaterialTheme.typography.labelSmall,
                            color = if (pos) studio.success else studio.danger,
                        )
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
                    tint = colors.onSurfaceVariant.copy(alpha = 0.75f),
                    modifier = Modifier.size(15.dp),
                )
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
    val rootThemes = remember(activeAllPlans, draft.id) { activeAllPlans.filter { isRootThemePlan(it) && it.id != draft.id } }
    val rootIds = remember(rootThemes) { rootThemes.map { it.id }.toSet() }
    val childrenByParent = remember(activeAllPlans) { activeAllPlans.filter { it.parentId != null }.groupBy { it.parentId!! } }
    val isSubTheme = !isCategory && draft.parentId != null && draft.parentId in rootIds && (draft.pinned || (draft.stage == null && draft.id.isNotEmpty() && childrenByParent[draft.id].orEmpty().isNotEmpty()))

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
        val resolvedWeight = if (isCategory || isSubTheme) null else (weight.ifBlank { "secondary" })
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

                // Parent theme / sub-theme selector for non-root plans (always allows "不限主题")
                if (!isCategory && (!isSubTheme || rootThemes.isNotEmpty())) {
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
                            if (!isSubTheme) {
                                val freeSelected = parentId == null
                                FilterChip(
                                    selected = freeSelected,
                                    onClick = { parentId = null },
                                    label = { Text("不限主题") },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(freeSelected),
                                )
                            }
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
