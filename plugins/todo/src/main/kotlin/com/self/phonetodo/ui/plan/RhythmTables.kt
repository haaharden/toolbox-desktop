package com.self.phonetodo.ui.plan

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.LocalFireDepartment
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.model.Habit
import com.self.phonetodo.model.HabitFrequencyKind
import com.self.phonetodo.ui.components.CompactTimePill
import com.self.phonetodo.ui.components.PointsField
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.parsePointsInput
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors
import java.time.YearMonth

internal enum class PlanSubTab(val label: String) {
    TREE("演化树"),
    DAILY("习惯"),
    WEEKLY("本周规划"),
    MONTHLY("本月规划"),
}

internal fun habitEffectiveSection(habit: Habit): String =
    habit.section ?: if (habit.frequencyKind == HabitFrequencyKind.MONTHLY) "month" else "habit"

private val WEEKDAY_CHIPS = listOf(
    1 to "周一",
    2 to "周二",
    3 to "周三",
    4 to "周四",
    5 to "周五",
    6 to "周六",
    0 to "周日",
)
private val MONTH_DAY_CHIPS = listOf(1, 5, 10, 15, 20, 25, -1)
private val WEEKLY_TARGET_CHIPS = listOf(1, 2, 3, 4, 5, 6)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RhythmTableContent(
    tab: PlanSubTab,
    habits: List<Habit>,
    todayKey: String,
    onCheckHabit: (habitId: String, dayKey: String, allowAnyDay: Boolean) -> Unit,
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
    ) -> Unit,
    onUpdateHabit: (Habit) -> Unit,
    onDeleteHabit: (String) -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val chipColors = warmStudioFilterChipColors()

    val thisWeekKey = remember(todayKey) { PlannerEngine.weekKeyOfDay(todayKey) }
    val thisMonthKey = remember(todayKey) { todayKey.take(7) }
    val thisWeekDays = remember(thisWeekKey) { PlannerEngine.daysOfWeek(thisWeekKey) }
    val recentWeeks = remember(thisWeekKey) {
        listOf(-3, -2, -1, 0).map { offset ->
            val wk = PlannerEngine.shiftWeekKey(thisWeekKey, offset.toLong())
            Triple(wk, PlannerEngine.daysOfWeek(wk), when (offset) { 0 -> "本周"; -1 -> "上周"; else -> "W$offset" })
        }
    }
    val recentMonths = remember(todayKey) {
        val ref = YearMonth.from(PlannerEngine.parseDayKey(todayKey))
        (5 downTo 0).map { offset ->
            val ym = ref.minusMonths(offset.toLong())
            ym.toString() to if (offset == 0) "本月" else "${ym.monthValue}月"
        }
    }

    val filtered = remember(habits, tab, thisWeekKey, thisMonthKey) {
        habits.filter { h ->
            val sec = habitEffectiveSection(h)
            when (tab) {
                PlanSubTab.DAILY -> sec == "habit"
                PlanSubTab.WEEKLY -> sec == "week" && (h.scopeKey == null || h.scopeKey == thisWeekKey)
                PlanSubTab.MONTHLY -> sec == "month" && (h.scopeKey == null || h.scopeKey == thisMonthKey)
                PlanSubTab.TREE -> false
            }
        }
    }

    var title by remember(tab) { mutableStateOf("") }
    var reminderTime by remember(tab) {
        mutableStateOf<String?>(
            when (tab) {
                PlanSubTab.DAILY -> "09:00"
                PlanSubTab.WEEKLY -> "20:00"
                else -> "10:00"
            },
        )
    }
    var pointsText by remember(tab) {
        mutableStateOf(
            when (tab) {
                PlanSubTab.DAILY -> "5"
                PlanSubTab.WEEKLY -> "15"
                else -> "20"
            },
        )
    }
    var strongAlert by remember(tab) { mutableStateOf(false) }
    var habitFreq by remember(tab) { mutableStateOf(HabitFrequencyKind.DAILY) }
    var weeklyTarget by remember(tab) { mutableIntStateOf(3) }
    var repeatPeriod by remember(tab) { mutableStateOf(false) }
    var pickedWeekdays by remember(tab) { mutableStateOf(listOf(0)) }
    var pickedMonthDays by remember(tab) { mutableStateOf(listOf(1)) }
    var editingHabit by remember { mutableStateOf<Habit?>(null) }

    fun submitNew() {
        val clean = title.trim()
        if (clean.isEmpty()) return
        val pts = parsePointsInput(pointsText) ?: 0
        val section = when (tab) {
            PlanSubTab.DAILY -> "habit"
            PlanSubTab.WEEKLY -> "week"
            else -> "month"
        }
        val freq = when (tab) {
            PlanSubTab.DAILY -> habitFreq
            PlanSubTab.WEEKLY -> HabitFrequencyKind.WEEKDAYS
            else -> HabitFrequencyKind.MONTHLY
        }
        val scopeKey = when (tab) {
            PlanSubTab.DAILY -> null
            PlanSubTab.WEEKLY -> if (repeatPeriod) null else thisWeekKey
            else -> if (repeatPeriod) null else thisMonthKey
        }
        TodoHaptics.confirm(view)
        onAddHabit(
            clean,
            freq,
            if (freq == HabitFrequencyKind.WEEKDAYS) pickedWeekdays else emptyList(),
            if (freq == HabitFrequencyKind.MONTHLY) pickedMonthDays else emptyList(),
            if (freq == HabitFrequencyKind.WEEKLY_COUNT) weeklyTarget else 3,
            section,
            scopeKey,
            reminderTime,
            reminderTime != null && strongAlert,
            pts,
        )
        title = ""
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // Quick Add Composer Card
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = colors.surface,
            contentColor = colors.onSurface,
            border = BorderStroke(0.75.dp, studio.terracotta.copy(alpha = 0.35f)),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    placeholder = {
                        Text(
                            when (tab) {
                                PlanSubTab.DAILY -> "添加习惯（支持每天、每周几次或指定周几）…"
                                PlanSubTab.WEEKLY -> "添加本周规划（可设置是否每周重复）…"
                                else -> "添加本月规划（可设置是否每月重复）…"
                            },
                        )
                    },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submitNew() }),
                    modifier = Modifier.fillMaxWidth(),
                )

                // Cadence / Repeat options per tab
                if (tab == PlanSubTab.DAILY) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        listOf(
                            HabitFrequencyKind.DAILY to "每天",
                            HabitFrequencyKind.WEEKLY_COUNT to "每周几次",
                            HabitFrequencyKind.WEEKDAYS to "指定周几",
                        ).forEach { (k, lbl) ->
                            val sel = habitFreq == k
                            FilterChip(
                                selected = sel,
                                onClick = { habitFreq = k },
                                label = { Text(lbl, style = MaterialTheme.typography.labelSmall) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(sel),
                            )
                        }
                    }
                    if (habitFreq == HabitFrequencyKind.WEEKLY_COUNT) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            WEEKLY_TARGET_CHIPS.forEach { n ->
                                val sel = weeklyTarget == n
                                FilterChip(
                                    selected = sel,
                                    onClick = { weeklyTarget = n },
                                    label = { Text("${n}次/周", style = MaterialTheme.typography.labelSmall) },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(sel),
                                )
                            }
                        }
                    } else if (habitFreq == HabitFrequencyKind.WEEKDAYS) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            WEEKDAY_CHIPS.forEach { (wd, label) ->
                                val selected = wd in pickedWeekdays
                                FilterChip(
                                    selected = selected,
                                    onClick = {
                                        pickedWeekdays = if (selected) {
                                            if (pickedWeekdays.size > 1) pickedWeekdays - wd else pickedWeekdays
                                        } else pickedWeekdays + wd
                                    },
                                    label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(selected),
                                )
                            }
                        }
                    }
                } else if (tab == PlanSubTab.WEEKLY) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = !repeatPeriod,
                            onClick = { repeatPeriod = false },
                            label = { Text("仅本周", style = MaterialTheme.typography.labelSmall) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(!repeatPeriod),
                        )
                        FilterChip(
                            selected = repeatPeriod,
                            onClick = { repeatPeriod = true },
                            leadingIcon = { Icon(Icons.Rounded.Repeat, contentDescription = null, modifier = Modifier.size(14.dp)) },
                            label = { Text("每周重复", style = MaterialTheme.typography.labelSmall) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(repeatPeriod),
                        )
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        WEEKDAY_CHIPS.forEach { (wd, label) ->
                            val selected = wd in pickedWeekdays
                            FilterChip(
                                selected = selected,
                                onClick = {
                                    pickedWeekdays = if (selected) {
                                        if (pickedWeekdays.size > 1) pickedWeekdays - wd else pickedWeekdays
                                    } else pickedWeekdays + wd
                                },
                                label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(selected),
                            )
                        }
                    }
                } else if (tab == PlanSubTab.MONTHLY) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = !repeatPeriod,
                            onClick = { repeatPeriod = false },
                            label = { Text("仅本月", style = MaterialTheme.typography.labelSmall) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(!repeatPeriod),
                        )
                        FilterChip(
                            selected = repeatPeriod,
                            onClick = { repeatPeriod = true },
                            leadingIcon = { Icon(Icons.Rounded.Repeat, contentDescription = null, modifier = Modifier.size(14.dp)) },
                            label = { Text("每月重复", style = MaterialTheme.typography.labelSmall) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(repeatPeriod),
                        )
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        MONTH_DAY_CHIPS.forEach { day ->
                            val selected = day in pickedMonthDays
                            FilterChip(
                                selected = selected,
                                onClick = {
                                    pickedMonthDays = if (selected) {
                                        if (pickedMonthDays.size > 1) pickedMonthDays - day else pickedMonthDays
                                    } else pickedMonthDays + day
                                },
                                label = { Text(if (day == -1) "月末" else "${day}日", style = MaterialTheme.typography.labelSmall) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(selected),
                            )
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    CompactTimePill(
                        value = reminderTime,
                        onChange = { reminderTime = it },
                        emptyLabel = "设提醒",
                        dialogTitle = "设置到点提醒时间",
                        defaultHour = if (tab == PlanSubTab.DAILY) 9 else 20,
                        defaultMinute = 0,
                    )
                    if (reminderTime != null) {
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = if (strongAlert) studio.terracotta.copy(alpha = if (studio.isDark) 0.22f else 0.14f) else studio.surfaceSubtle,
                            border = BorderStroke(0.5.dp, if (strongAlert) studio.terracotta.copy(alpha = 0.5f) else colors.outlineVariant),
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .clickable {
                                    TodoHaptics.tick(view)
                                    strongAlert = !strongAlert
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.NotificationsActive,
                                    contentDescription = null,
                                    tint = if (strongAlert) studio.terracotta else colors.onSurfaceVariant,
                                    modifier = Modifier.size(13.dp),
                                )
                                Text(
                                    text = "强提醒",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = if (strongAlert) studio.terracotta else colors.onSurfaceVariant,
                                )
                            }
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = if (title.isNotBlank()) colors.primary else colors.surfaceVariant,
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(enabled = title.isNotBlank(), onClick = ::submitNew),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Add,
                                contentDescription = null,
                                tint = if (title.isNotBlank()) colors.onPrimary else colors.onSurfaceVariant,
                                modifier = Modifier.size(15.dp),
                            )
                            Text(
                                text = "加入",
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = if (title.isNotBlank()) colors.onPrimary else colors.onSurfaceVariant,
                            )
                        }
                    }
                }

                PointsField(pointsText, { pointsText = it })

                Text(
                    text = "到选定时间会自动提醒；不挪入今日待办，提醒本身不加分，点击完成后才加分。",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
                )
            }
        }

        // Rhythm Items List
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = colors.surface,
            contentColor = colors.onSurface,
            border = BorderStroke(0.5.dp, colors.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (filtered.isEmpty()) {
                Text(
                    text = when (tab) {
                        PlanSubTab.DAILY -> "还没有习惯，在上方选好频率和提醒时间即可开始。"
                        PlanSubTab.WEEKLY -> "本周还没有规划，在上方写下本周要推进的事项，可按需开启每周重复。"
                        else -> "本月还没有规划，在上方写下本月要完成的事项，可按需开启每月重复。"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                    modifier = Modifier.padding(16.dp),
                )
            } else {
                Column(modifier = Modifier.fillMaxWidth()) {
                    filtered.forEachIndexed { idx, habit ->
                        if (idx > 0) {
                            HorizontalDivider(
                                thickness = 0.5.dp,
                                color = colors.outlineVariant,
                                modifier = Modifier.padding(horizontal = 14.dp),
                            )
                        }
                        val streak = remember(habit, todayKey) { PlannerEngine.habitStreak(habit, todayKey) }
                        val freqLabel = remember(habit) { PlannerEngine.describeHabitFrequency(habit) }
                        val weekDoneCount = remember(habit, thisWeekKey) { PlannerEngine.habitWeeklyCompletedCount(habit, thisWeekKey) }
                        val isOneShot = habit.scopeKey != null
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    TodoHaptics.tap(view)
                                    editingHabit = habit
                                }
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    text = habit.name,
                                    style = MaterialTheme.typography.bodyLarge,
                                    fontWeight = FontWeight.Medium,
                                    color = colors.onSurface,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (habit.rewardPoints != 0) {
                                    val pos = habit.rewardPoints > 0
                                    val ptColor = if (pos) studio.success else studio.danger
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = ptColor.copy(alpha = if (studio.isDark) 0.18f else 0.10f),
                                    ) {
                                        Text(
                                            text = (if (pos) "+" else "") + "${habit.rewardPoints}分",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.SemiBold,
                                            color = ptColor,
                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                                IconButton(
                                    onClick = {
                                        TodoHaptics.tap(view)
                                        editingHabit = habit
                                    },
                                    modifier = Modifier.size(28.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Edit,
                                        contentDescription = "编辑",
                                        tint = colors.onSurfaceVariant,
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            }

                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                if (tab == PlanSubTab.WEEKLY || tab == PlanSubTab.MONTHLY) {
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = if (!isOneShot) studio.terracotta.copy(alpha = if (studio.isDark) 0.18f else 0.10f) else studio.surfaceSubtle,
                                        border = BorderStroke(0.5.dp, if (!isOneShot) studio.terracotta.copy(alpha = 0.45f) else colors.outlineVariant),
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .clickable {
                                                TodoHaptics.tick(view)
                                                val nextScope = if (isOneShot) null else if (tab == PlanSubTab.WEEKLY) thisWeekKey else thisMonthKey
                                                onUpdateHabit(habit.copy(scopeKey = nextScope))
                                            },
                                    ) {
                                        Text(
                                            text = if (!isOneShot) (if (tab == PlanSubTab.WEEKLY) "每周重复" else "每月重复")
                                            else (if (tab == PlanSubTab.WEEKLY) "仅本周" else "仅本月"),
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = if (!isOneShot) FontWeight.SemiBold else FontWeight.Normal,
                                            color = if (!isOneShot) studio.terracotta else colors.onSurfaceVariant,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                        )
                                    }
                                }
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = if (habit.strongAlert) studio.terracotta.copy(alpha = if (studio.isDark) 0.18f else 0.10f) else studio.surfaceSubtle,
                                    border = BorderStroke(0.5.dp, if (habit.strongAlert) studio.terracotta.copy(alpha = 0.4f) else colors.outlineVariant),
                                ) {
                                    Text(
                                        text = buildString {
                                            append(freqLabel)
                                            habit.reminderTime?.let { append(" · $it") }
                                            if (habit.strongAlert && habit.reminderTime != null) append(" 强提醒")
                                        },
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (habit.strongAlert) studio.terracotta else colors.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                    )
                                }
                                if (tab == PlanSubTab.DAILY && habit.frequencyKind == HabitFrequencyKind.DAILY && streak > 0) {
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = studio.terracotta.copy(alpha = if (studio.isDark) 0.16f else 0.09f),
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(2.dp),
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.LocalFireDepartment,
                                                contentDescription = null,
                                                tint = studio.terracotta,
                                                modifier = Modifier.size(12.dp),
                                            )
                                            Text(
                                                text = "连打 ${streak}天",
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.Medium,
                                                color = studio.terracotta,
                                            )
                                        }
                                    }
                                }
                                if (tab == PlanSubTab.DAILY && habit.frequencyKind == HabitFrequencyKind.WEEKLY_COUNT) {
                                    val target = habit.weeklyTarget.coerceAtLeast(1)
                                    val met = weekDoneCount >= target
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = if (met) studio.success.copy(alpha = 0.15f) else studio.surfaceSubtle,
                                    ) {
                                        Text(
                                            text = "本周 $weekDoneCount/$target 次",
                                            style = MaterialTheme.typography.labelSmall,
                                            fontWeight = FontWeight.Medium,
                                            color = if (met) studio.success else colors.onSurfaceVariant,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                                        )
                                    }
                                }
                            }

                            // Check-in Matrix / Completion Row
                            when (tab) {
                                PlanSubTab.DAILY -> {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        val labels = listOf("一", "二", "三", "四", "五", "六", "日")
                                        thisWeekDays.forEachIndexed { dIdx, dk ->
                                            val done = dk in habit.completedDates
                                            val isToday = dk == todayKey
                                            val isFuture = dk > todayKey
                                            MatrixCell(
                                                label = labels[dIdx],
                                                done = done,
                                                isCurrent = isToday,
                                                enabled = !isFuture,
                                                modifier = Modifier.weight(1f),
                                                onClick = {
                                                    TodoHaptics.confirm(view)
                                                    onCheckHabit(habit.id, dk, true)
                                                },
                                            )
                                        }
                                    }
                                }
                                PlanSubTab.WEEKLY -> {
                                    if (isOneShot) {
                                        val doneDay = thisWeekDays.firstOrNull { it in habit.completedDates }
                                        val done = doneDay != null
                                        Surface(
                                            shape = RoundedCornerShape(10.dp),
                                            color = if (done) studio.success else studio.terracotta.copy(alpha = if (studio.isDark) 0.18f else 0.10f),
                                            border = BorderStroke(0.5.dp, if (done) studio.success else studio.terracotta.copy(alpha = 0.5f)),
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(10.dp))
                                                .clickable {
                                                    TodoHaptics.confirm(view)
                                                    onCheckHabit(habit.id, doneDay ?: todayKey, true)
                                                },
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Rounded.Check,
                                                    contentDescription = null,
                                                    tint = if (done) colors.onPrimary else studio.terracotta,
                                                    modifier = Modifier.size(15.dp),
                                                )
                                                Text(
                                                    text = if (done) "本周已完成" else "标记本周完成",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = if (done) colors.onPrimary else studio.terracotta,
                                                )
                                            }
                                        }
                                    } else {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            recentWeeks.forEachIndexed { wIdx, (_, wkDays, lbl) ->
                                                val doneDay = wkDays.firstOrNull { it in habit.completedDates }
                                                val isCurrent = wIdx == recentWeeks.lastIndex
                                                MatrixCell(
                                                    label = lbl,
                                                    done = doneDay != null,
                                                    isCurrent = isCurrent,
                                                    enabled = isCurrent,
                                                    modifier = Modifier.weight(1f),
                                                    onClick = {
                                                        TodoHaptics.confirm(view)
                                                        onCheckHabit(habit.id, doneDay ?: todayKey, true)
                                                    },
                                                )
                                            }
                                        }
                                    }
                                }
                                PlanSubTab.MONTHLY -> {
                                    if (isOneShot) {
                                        val doneDay = habit.completedDates.firstOrNull { it.startsWith(thisMonthKey) }
                                        val done = doneDay != null
                                        Surface(
                                            shape = RoundedCornerShape(10.dp),
                                            color = if (done) studio.success else studio.terracotta.copy(alpha = if (studio.isDark) 0.18f else 0.10f),
                                            border = BorderStroke(0.5.dp, if (done) studio.success else studio.terracotta.copy(alpha = 0.5f)),
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(10.dp))
                                                .clickable {
                                                    TodoHaptics.confirm(view)
                                                    onCheckHabit(habit.id, doneDay ?: todayKey, true)
                                                },
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(5.dp),
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Rounded.Check,
                                                    contentDescription = null,
                                                    tint = if (done) colors.onPrimary else studio.terracotta,
                                                    modifier = Modifier.size(15.dp),
                                                )
                                                Text(
                                                    text = if (done) "本月已完成" else "标记本月完成",
                                                    style = MaterialTheme.typography.labelMedium,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = if (done) colors.onPrimary else studio.terracotta,
                                                )
                                            }
                                        }
                                    } else {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            recentMonths.forEachIndexed { mIdx, (mk, lbl) ->
                                                val doneDay = habit.completedDates.firstOrNull { it.startsWith(mk) }
                                                val isCurrent = mIdx == recentMonths.lastIndex
                                                MatrixCell(
                                                    label = lbl,
                                                    done = doneDay != null,
                                                    isCurrent = isCurrent,
                                                    enabled = isCurrent,
                                                    modifier = Modifier.weight(1f),
                                                    onClick = {
                                                        TodoHaptics.confirm(view)
                                                        onCheckHabit(habit.id, doneDay ?: todayKey, true)
                                                    },
                                                )
                                            }
                                        }
                                    }
                                }
                                PlanSubTab.TREE -> {}
                            }
                        }
                    }
                }
            }
        }
    }

    editingHabit?.let { target ->
        RhythmItemEditDialog(
            habit = target,
            thisWeekKey = thisWeekKey,
            thisMonthKey = thisMonthKey,
            onDismiss = { editingHabit = null },
            onSave = { updated ->
                onUpdateHabit(updated)
                editingHabit = null
            },
            onDelete = {
                onDeleteHabit(target.id)
                editingHabit = null
            },
        )
    }
}

@Composable
private fun MatrixCell(
    label: String,
    done: Boolean,
    isCurrent: Boolean,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
            color = if (isCurrent) studio.terracotta else colors.onSurfaceVariant,
        )
        val bg = when {
            done && isCurrent -> studio.success
            done -> studio.success.copy(alpha = if (studio.isDark) 0.22f else 0.14f)
            isCurrent -> studio.terracotta.copy(alpha = if (studio.isDark) 0.14f else 0.08f)
            else -> studio.surfaceSubtle
        }
        val border = when {
            done -> studio.success.copy(alpha = 0.6f)
            isCurrent -> studio.terracotta
            else -> colors.outlineVariant
        }
        Surface(
            shape = RoundedCornerShape(8.dp),
            color = bg,
            border = BorderStroke(if (isCurrent) 1.dp else 0.5.dp, border),
            modifier = Modifier
                .size(28.dp)
                .clip(RoundedCornerShape(8.dp))
                .clickable(enabled = enabled, onClick = onClick),
        ) {
            Box(contentAlignment = Alignment.Center) {
                if (done) {
                    Icon(
                        imageVector = Icons.Rounded.Check,
                        contentDescription = "已完成",
                        tint = if (isCurrent) colors.onPrimary else studio.success,
                        modifier = Modifier.size(15.dp),
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RhythmItemEditDialog(
    habit: Habit,
    thisWeekKey: String,
    thisMonthKey: String,
    onDismiss: () -> Unit,
    onSave: (Habit) -> Unit,
    onDelete: () -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val chipColors = warmStudioFilterChipColors()
    var name by remember(habit.id) { mutableStateOf(habit.name) }
    var section by remember(habit.id) { mutableStateOf(habitEffectiveSection(habit)) }
    var freq by remember(habit.id) { mutableStateOf(habit.frequencyKind) }
    var weeklyTarget by remember(habit.id) { mutableIntStateOf(habit.weeklyTarget.coerceIn(1, 7)) }
    var repeatPeriod by remember(habit.id) { mutableStateOf(habit.scopeKey == null) }
    var weekdays by remember(habit.id) { mutableStateOf(if (habit.weekdays.isEmpty()) listOf(0) else habit.weekdays) }
    var monthDays by remember(habit.id) { mutableStateOf(if (habit.monthDays.isEmpty()) listOf(1) else habit.monthDays) }
    var reminderTime by remember(habit.id) { mutableStateOf(habit.reminderTime) }
    var strongAlert by remember(habit.id) { mutableStateOf(habit.strongAlert) }
    var points by remember(habit.id) { mutableStateOf(habit.rewardPoints.toString()) }
    val parsedPts = parsePointsInput(points)

    WarmStudioAlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("编辑事项", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                IconButton(
                    onClick = {
                        TodoHaptics.confirm(view)
                        onDelete()
                    },
                    modifier = Modifier.size(30.dp),
                ) {
                    Icon(Icons.Rounded.DeleteOutline, contentDescription = "删除", tint = colors.error, modifier = Modifier.size(18.dp))
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("名称") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("habit" to "习惯", "week" to "本周规划", "month" to "本月规划").forEach { (sec, label) ->
                        val sel = section == sec
                        FilterChip(
                            selected = sel,
                            onClick = {
                                section = sec
                                freq = when (sec) {
                                    "week" -> HabitFrequencyKind.WEEKDAYS
                                    "month" -> HabitFrequencyKind.MONTHLY
                                    else -> if (freq == HabitFrequencyKind.MONTHLY) HabitFrequencyKind.DAILY else freq
                                }
                            },
                            label = { Text(label) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(sel),
                        )
                    }
                }
                if (section == "habit") {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(
                            HabitFrequencyKind.DAILY to "每天",
                            HabitFrequencyKind.WEEKLY_COUNT to "每周几次",
                            HabitFrequencyKind.WEEKDAYS to "指定周几",
                        ).forEach { (k, label) ->
                            val sel = freq == k
                            FilterChip(
                                selected = sel,
                                onClick = { freq = k },
                                label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(sel),
                            )
                        }
                    }
                    if (freq == HabitFrequencyKind.WEEKLY_COUNT) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            WEEKLY_TARGET_CHIPS.forEach { n ->
                                val sel = weeklyTarget == n
                                FilterChip(
                                    selected = sel,
                                    onClick = { weeklyTarget = n },
                                    label = { Text("${n}次/周", style = MaterialTheme.typography.labelSmall) },
                                    colors = chipColors,
                                    border = warmStudioFilterChipBorder(sel),
                                )
                            }
                        }
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = !repeatPeriod,
                            onClick = { repeatPeriod = false },
                            label = { Text(if (section == "week") "仅本周" else "仅本月", style = MaterialTheme.typography.labelSmall) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(!repeatPeriod),
                        )
                        FilterChip(
                            selected = repeatPeriod,
                            onClick = { repeatPeriod = true },
                            label = { Text(if (section == "week") "每周重复" else "每月重复", style = MaterialTheme.typography.labelSmall) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(repeatPeriod),
                        )
                    }
                }

                if (freq == HabitFrequencyKind.WEEKDAYS) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        WEEKDAY_CHIPS.forEach { (wd, label) ->
                            val sel = wd in weekdays
                            FilterChip(
                                selected = sel,
                                onClick = {
                                    weekdays = if (sel) {
                                        if (weekdays.size > 1) weekdays - wd else weekdays
                                    } else weekdays + wd
                                },
                                label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(sel),
                            )
                        }
                    }
                } else if (freq == HabitFrequencyKind.MONTHLY) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        MONTH_DAY_CHIPS.forEach { day ->
                            val sel = day in monthDays
                            FilterChip(
                                selected = sel,
                                onClick = {
                                    monthDays = if (sel) {
                                        if (monthDays.size > 1) monthDays - day else monthDays
                                    } else monthDays + day
                                },
                                label = { Text(if (day == -1) "月末" else "${day}日", style = MaterialTheme.typography.labelSmall) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(sel),
                            )
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CompactTimePill(
                        value = reminderTime,
                        onChange = { reminderTime = it },
                        emptyLabel = "设置提醒时间",
                        dialogTitle = "提醒时间",
                        defaultHour = 20,
                        defaultMinute = 0,
                    )
                    if (reminderTime != null) {
                        Spacer(Modifier.weight(1f))
                        Text("强提醒", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                        Switch(checked = strongAlert, onCheckedChange = { strongAlert = it })
                    }
                }
                PointsField(points, { points = it })
            }
        },
        confirmButton = {
            TextButton(
                enabled = name.isNotBlank() && parsedPts != null,
                onClick = {
                    val pts = parsePointsInput(points) ?: return@TextButton
                    val nextScope = when (section) {
                        "week" -> if (repeatPeriod) null else thisWeekKey
                        "month" -> if (repeatPeriod) null else thisMonthKey
                        else -> null
                    }
                    TodoHaptics.confirm(view)
                    onSave(
                        habit.copy(
                            name = name.trim(),
                            section = section,
                            scopeKey = nextScope,
                            frequencyKind = freq,
                            weeklyTarget = weeklyTarget,
                            weekdays = if (freq == HabitFrequencyKind.WEEKDAYS) weekdays else emptyList(),
                            monthDays = if (freq == HabitFrequencyKind.MONTHLY) monthDays else emptyList(),
                            reminderTime = reminderTime,
                            strongAlert = reminderTime != null && strongAlert,
                            rewardPoints = pts,
                        ),
                    )
                },
            ) {
                Text("保存", fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("取消", color = colors.onSurfaceVariant)
            }
        },
    )
}
