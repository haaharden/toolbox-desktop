package com.self.phonetodo.ui.reward

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.self.phonetodo.model.FitnessGoalSettings
import com.self.phonetodo.model.MAX_MEAL_REWARD_POINTS
import com.self.phonetodo.model.MAX_WEEKLY_AEROBIC_MINUTES
import com.self.phonetodo.model.MealRewardSettings
import com.self.phonetodo.model.PointsRules
import com.self.phonetodo.ui.theme.studioColors

data class UnifiedExerciseRulesUpdate(
    val weeklyAerobicMinutes: Int,
    val dailyRateEnabled: Boolean,
    val dailyUnitMinutes: Int,
    val dailyUnitPoints: Int,
    val anaerobicEnabled: Boolean,
    val anaerobicMinMinutes: Int,
    val anaerobicPoints: Int,
)

private enum class RuleRowId(val key: String, val label: String) {
    DAILY_EXERCISE("dailyExercise", "每日运动"),
    ANAEROBIC("anaerobic", "无氧运动"),
    MEAL("meal", "记录饮食"),
    REFLECTION("reflection", "每日反思"),
    DAILY_THOUGHT("dailyThought", "今日思考推进"),
    START_5M("procrastinationStart5m", "启动 5 分钟"),
    TOMORROW_PLAN("tomorrowPlan", "明天计划"),
    STOP_SCROLLING("activeStopScrolling", "主动结束刷屏"),
    FOCUS_RETURN("focusReturn", "分心后回到任务"),
}

private const val PREF_FILE = "toolbox_points_rules_ui"
private const val PREF_ORDER_KEY = "order_v1"

private fun loadRuleOrder(context: Context): List<RuleRowId> {
    val raw = runCatching {
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE).getString(PREF_ORDER_KEY, null)
    }.getOrNull()
    val all = RuleRowId.entries
    if (raw.isNullOrBlank()) return all
    val byKey = all.associateBy { it.key }
    val parsed = raw.split(',').mapNotNull { byKey[it.trim()] }.distinct()
    val missing = all.filter { it !in parsed }
    return parsed + missing
}

private fun saveRuleOrder(context: Context, order: List<RuleRowId>) {
    runCatching {
        context.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            .edit()
            .putString(PREF_ORDER_KEY, order.joinToString(",") { it.key })
            .apply()
    }
}

@Composable
internal fun UnifiedPointsRulesCard(
    mealReward: MealRewardSettings,
    fitnessGoal: FitnessGoalSettings,
    pointsRules: PointsRules,
    onSave: (
        exercise: UnifiedExerciseRulesUpdate?,
        meal: Pair<Boolean, Int>?,
        pointsRules: PointsRules?,
    ) -> Unit,
) {
    val context = LocalContext.current
    val colors = MaterialTheme.colorScheme
    val gold = MaterialTheme.studioColors.warning
    val fg = remember(fitnessGoal) { fitnessGoal.normalized() }
    val mr = remember(mealReward) { mealReward.normalized() }

    var order by remember { mutableStateOf(loadRuleOrder(context)) }
    var moreOpen by remember { mutableStateOf(false) }
    var errorText by remember { mutableStateOf<String?>(null) }

    var dailyRateEnabled by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.effectiveDailyRateEnabled()) }
    var dailyUnitMin by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.effectiveDailyUnitMinutes().toString()) }
    var dailyUnitPts by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.effectiveDailyUnitPoints().toString()) }
    var anaerobicEnabled by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.effectiveAnaerobicEnabled()) }
    var anaerobicMin by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.effectiveAnaerobicMinMinutes().toString()) }
    var anaerobicPts by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.effectiveAnaerobicPoints().toString()) }
    var weeklyGoalMin by remember(fg.version, fg.updatedAt) { mutableStateOf(fg.weeklyAerobicMinutes.toString()) }

    var mealEnabled by remember(mr.enabled, mr.updatedAt) { mutableStateOf(mr.enabled) }
    var mealPts by remember(mr.points, mr.updatedAt) { mutableStateOf((if (mr.points > 0) mr.points else 5).toString()) }

    var refEnabled by remember(pointsRules) { mutableStateOf(pointsRules.reflection.enabled) }
    var refPts by remember(pointsRules) { mutableStateOf(pointsRules.reflection.points.toString()) }
    var thoughtEnabled by remember(pointsRules) { mutableStateOf(pointsRules.dailyThought.enabled) }
    var thoughtPts by remember(pointsRules) { mutableStateOf(pointsRules.dailyThought.points.toString()) }
    var start5mEnabled by remember(pointsRules) { mutableStateOf(pointsRules.procrastinationStart5m.enabled) }
    var start5mPts by remember(pointsRules) { mutableStateOf(pointsRules.procrastinationStart5m.points.toString()) }
    var start5mLim by remember(pointsRules) { mutableStateOf(pointsRules.procrastinationStart5m.dailyLimit.toString()) }
    var tomorrowEnabled by remember(pointsRules) { mutableStateOf(pointsRules.tomorrowPlan.enabled) }
    var tomorrowPts by remember(pointsRules) { mutableStateOf(pointsRules.tomorrowPlan.points.toString()) }
    var tomorrowLim by remember(pointsRules) { mutableStateOf(pointsRules.tomorrowPlan.dailyLimit.toString()) }
    var scrollEnabled by remember(pointsRules) { mutableStateOf(pointsRules.activeStopScrolling.enabled) }
    var scrollPts by remember(pointsRules) { mutableStateOf(pointsRules.activeStopScrolling.points.toString()) }
    var scrollLim by remember(pointsRules) { mutableStateOf(pointsRules.activeStopScrolling.dailyLimit.toString()) }
    var returnEnabled by remember(pointsRules) { mutableStateOf(pointsRules.focusReturn.enabled) }
    var returnPts by remember(pointsRules) { mutableStateOf(pointsRules.focusReturn.points.toString()) }
    var returnLim by remember(pointsRules) { mutableStateOf(pointsRules.focusReturn.dailyLimit.toString()) }

    val exerciseDirty = dailyRateEnabled != fg.effectiveDailyRateEnabled() ||
        dailyUnitMin.toIntOrNull() != fg.effectiveDailyUnitMinutes() ||
        dailyUnitPts.toIntOrNull() != fg.effectiveDailyUnitPoints() ||
        anaerobicEnabled != fg.effectiveAnaerobicEnabled() ||
        anaerobicMin.toIntOrNull() != fg.effectiveAnaerobicMinMinutes() ||
        anaerobicPts.toIntOrNull() != fg.effectiveAnaerobicPoints() ||
        weeklyGoalMin.toIntOrNull() != fg.weeklyAerobicMinutes

    val mealDirty = mealEnabled != mr.enabled || mealPts.toIntOrNull() != mr.points

    val behaviorDirty = refEnabled != pointsRules.reflection.enabled ||
        (refPts.toIntOrNull() ?: 0) != pointsRules.reflection.points ||
        thoughtEnabled != pointsRules.dailyThought.enabled ||
        (thoughtPts.toIntOrNull() ?: 0) != pointsRules.dailyThought.points ||
        start5mEnabled != pointsRules.procrastinationStart5m.enabled ||
        (start5mPts.toIntOrNull() ?: 0) != pointsRules.procrastinationStart5m.points ||
        (start5mLim.toIntOrNull() ?: 0) != pointsRules.procrastinationStart5m.dailyLimit ||
        tomorrowEnabled != pointsRules.tomorrowPlan.enabled ||
        (tomorrowPts.toIntOrNull() ?: 0) != pointsRules.tomorrowPlan.points ||
        (tomorrowLim.toIntOrNull() ?: 0) != pointsRules.tomorrowPlan.dailyLimit ||
        scrollEnabled != pointsRules.activeStopScrolling.enabled ||
        (scrollPts.toIntOrNull() ?: 0) != pointsRules.activeStopScrolling.points ||
        (scrollLim.toIntOrNull() ?: 0) != pointsRules.activeStopScrolling.dailyLimit ||
        returnEnabled != pointsRules.focusReturn.enabled ||
        (returnPts.toIntOrNull() ?: 0) != pointsRules.focusReturn.points ||
        (returnLim.toIntOrNull() ?: 0) != pointsRules.focusReturn.dailyLimit

    val anyDirty = exerciseDirty || mealDirty || behaviorDirty

    val enabledCount = listOf(
        dailyRateEnabled, anaerobicEnabled, mealEnabled, refEnabled, thoughtEnabled,
        start5mEnabled, tomorrowEnabled, scrollEnabled, returnEnabled,
    ).count { it }

    fun moveItem(from: Int, to: Int) {
        if (from == to || to !in order.indices) return
        val next = order.toMutableList()
        val item = next.removeAt(from)
        next.add(to, item)
        order = next
        saveRuleOrder(context, next)
    }

    fun handleSave() {
        errorText = null
        val uMin = dailyUnitMin.toIntOrNull()
        val uPts = dailyUnitPts.toIntOrNull()
        val aMin = anaerobicMin.toIntOrNull()
        val aPts = anaerobicPts.toIntOrNull()
        val wMin = weeklyGoalMin.toIntOrNull()
        val mPts = mealPts.toIntOrNull()

        val exUpdate = if (exerciseDirty) {
            if (uMin == null || uMin !in 1..180) { errorText = "每日运动分钟需在 1–180"; return }
            if (uPts == null || uPts !in 0..1000) { errorText = "每日运动分值需在 0–1000"; return }
            if (aMin == null || aMin !in 1..300) { errorText = "无氧门槛分钟需在 1–300"; return }
            if (aPts == null || aPts !in 0..1000) { errorText = "无氧分值需在 0–1000"; return }
            if (wMin == null || wMin !in 1..MAX_WEEKLY_AEROBIC_MINUTES) {
                errorText = "每周运动目标需在 1–$MAX_WEEKLY_AEROBIC_MINUTES 分钟"
                return
            }
            UnifiedExerciseRulesUpdate(
                weeklyAerobicMinutes = wMin,
                dailyRateEnabled = dailyRateEnabled,
                dailyUnitMinutes = uMin,
                dailyUnitPoints = uPts,
                anaerobicEnabled = anaerobicEnabled,
                anaerobicMinMinutes = aMin,
                anaerobicPoints = aPts,
            )
        } else null

        val mealUpdate = if (mealDirty) {
            if (mPts == null || mPts !in 0..MAX_MEAL_REWARD_POINTS) {
                errorText = "记录饮食分值需在 0–$MAX_MEAL_REWARD_POINTS"
                return
            }
            if (mealEnabled && mPts < 1) {
                errorText = "开启记录饮食加分时分值需至少为 1"
                return
            }
            mealEnabled to mPts
        } else null

        val prUpdate = if (behaviorDirty) {
            pointsRules.copy(
                reflection = pointsRules.reflection.copy(enabled = refEnabled, points = (refPts.toIntOrNull() ?: 0).coerceAtLeast(0)),
                dailyThought = pointsRules.dailyThought.copy(enabled = thoughtEnabled, points = (thoughtPts.toIntOrNull() ?: 0).coerceAtLeast(0)),
                procrastinationStart5m = pointsRules.procrastinationStart5m.copy(
                    enabled = start5mEnabled,
                    points = (start5mPts.toIntOrNull() ?: 0).coerceAtLeast(0),
                    dailyLimit = (start5mLim.toIntOrNull() ?: 0).coerceAtLeast(0),
                ),
                tomorrowPlan = pointsRules.tomorrowPlan.copy(
                    enabled = tomorrowEnabled,
                    points = (tomorrowPts.toIntOrNull() ?: 0).coerceAtLeast(0),
                    dailyLimit = (tomorrowLim.toIntOrNull() ?: 0).coerceAtLeast(0),
                ),
                activeStopScrolling = pointsRules.activeStopScrolling.copy(
                    enabled = scrollEnabled,
                    points = (scrollPts.toIntOrNull() ?: 0).coerceAtLeast(0),
                    dailyLimit = (scrollLim.toIntOrNull() ?: 0).coerceAtLeast(0),
                ),
                focusReturn = pointsRules.focusReturn.copy(
                    enabled = returnEnabled,
                    points = (returnPts.toIntOrNull() ?: 0).coerceAtLeast(0),
                    dailyLimit = (returnLim.toIntOrNull() ?: 0).coerceAtLeast(0),
                ),
            )
        } else null

        onSave(exUpdate, mealUpdate, prUpdate)
    }

    fun isRowEnabled(id: RuleRowId): Boolean = when (id) {
        RuleRowId.DAILY_EXERCISE -> dailyRateEnabled
        RuleRowId.ANAEROBIC -> anaerobicEnabled
        RuleRowId.MEAL -> mealEnabled
        RuleRowId.REFLECTION -> refEnabled
        RuleRowId.DAILY_THOUGHT -> thoughtEnabled
        RuleRowId.START_5M -> start5mEnabled
        RuleRowId.TOMORROW_PLAN -> tomorrowEnabled
        RuleRowId.STOP_SCROLLING -> scrollEnabled
        RuleRowId.FOCUS_RETURN -> returnEnabled
    }

    fun setRowEnabled(id: RuleRowId, checked: Boolean) {
        errorText = null
        when (id) {
            RuleRowId.DAILY_EXERCISE -> dailyRateEnabled = checked
            RuleRowId.ANAEROBIC -> anaerobicEnabled = checked
            RuleRowId.MEAL -> mealEnabled = checked
            RuleRowId.REFLECTION -> refEnabled = checked
            RuleRowId.DAILY_THOUGHT -> thoughtEnabled = checked
            RuleRowId.START_5M -> start5mEnabled = checked
            RuleRowId.TOMORROW_PLAN -> tomorrowEnabled = checked
            RuleRowId.STOP_SCROLLING -> scrollEnabled = checked
            RuleRowId.FOCUS_RETURN -> returnEnabled = checked
        }
    }

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = "自动与行为积分",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.onSurface,
                    )
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = colors.surfaceVariant,
                    ) {
                        Text(
                            text = "$enabledCount/${order.size}",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 1.dp),
                        )
                    }
                }
                if (anyDirty) {
                    Button(
                        onClick = ::handleSave,
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                        modifier = Modifier.height(30.dp),
                    ) {
                        Text("保存", style = MaterialTheme.typography.labelMedium)
                    }
                }
            }

            Spacer(Modifier.height(8.dp))
            HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)

            order.forEachIndexed { idx, rowId ->
                if (idx > 0) {
                    HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant.copy(alpha = 0.65f))
                }
                val checked = isRowEnabled(rowId)
                Column(modifier = Modifier.fillMaxWidth().padding(vertical = 7.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = checked,
                            onCheckedChange = { setRowEnabled(rowId, it) },
                            colors = CheckboxDefaults.colors(
                                checkedColor = colors.primary,
                                uncheckedColor = colors.outline,
                            ),
                            modifier = Modifier.size(32.dp),
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = rowId.label,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = if (checked) FontWeight.Medium else FontWeight.Normal,
                            color = if (checked) colors.onSurface else colors.onSurfaceVariant.copy(alpha = 0.65f),
                            modifier = Modifier.weight(1f),
                        )

                        if (rowId != RuleRowId.DAILY_EXERCISE && rowId != RuleRowId.ANAEROBIC) {
                            val ptsValue = when (rowId) {
                                RuleRowId.MEAL -> mealPts
                                RuleRowId.REFLECTION -> refPts
                                RuleRowId.DAILY_THOUGHT -> thoughtPts
                                RuleRowId.START_5M -> start5mPts
                                RuleRowId.TOMORROW_PLAN -> tomorrowPts
                                RuleRowId.STOP_SCROLLING -> scrollPts
                                RuleRowId.FOCUS_RETURN -> returnPts
                                else -> "0"
                            }
                            QuietPointsChip(
                                value = ptsValue,
                                enabled = checked,
                                color = gold,
                                onValueChange = { raw ->
                                    val digits = raw.filter(Char::isDigit).take(5)
                                    errorText = null
                                    when (rowId) {
                                        RuleRowId.MEAL -> mealPts = digits
                                        RuleRowId.REFLECTION -> refPts = digits
                                        RuleRowId.DAILY_THOUGHT -> thoughtPts = digits
                                        RuleRowId.START_5M -> start5mPts = digits
                                        RuleRowId.TOMORROW_PLAN -> tomorrowPts = digits
                                        RuleRowId.STOP_SCROLLING -> scrollPts = digits
                                        RuleRowId.FOCUS_RETURN -> returnPts = digits
                                        else -> Unit
                                    }
                                },
                            )
                        }

                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(
                                onClick = { moveItem(idx, idx - 1) },
                                enabled = idx > 0,
                                modifier = Modifier.size(26.dp),
                            ) {
                                Icon(
                                    Icons.Rounded.KeyboardArrowUp,
                                    contentDescription = "上移",
                                    tint = colors.onSurfaceVariant.copy(alpha = if (idx > 0) 0.7f else 0.2f),
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                            IconButton(
                                onClick = { moveItem(idx, idx + 1) },
                                enabled = idx < order.lastIndex,
                                modifier = Modifier.size(26.dp),
                            ) {
                                Icon(
                                    Icons.Rounded.KeyboardArrowDown,
                                    contentDescription = "下移",
                                    tint = colors.onSurfaceVariant.copy(alpha = if (idx < order.lastIndex) 0.7f else 0.2f),
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }

                    if (rowId == RuleRowId.DAILY_EXERCISE || rowId == RuleRowId.ANAEROBIC) {
                        val isDaily = rowId == RuleRowId.DAILY_EXERCISE
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = 36.dp, top = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.alpha(if (checked) 1f else 0.5f),
                            ) {
                                Text(
                                    text = if (isDaily) "每" else "满",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.onSurfaceVariant,
                                )
                                QuietNumberInput(
                                    value = if (isDaily) dailyUnitMin else anaerobicMin,
                                    enabled = checked,
                                    textColor = colors.onSurface,
                                    width = 44.dp,
                                    onValueChange = { raw ->
                                        val digits = raw.filter(Char::isDigit).take(3)
                                        errorText = null
                                        if (isDaily) dailyUnitMin = digits else anaerobicMin = digits
                                    },
                                )
                                Text(
                                    text = "分钟",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.onSurfaceVariant,
                                )
                            }
                            QuietPointsChip(
                                value = if (isDaily) dailyUnitPts else anaerobicPts,
                                enabled = checked,
                                color = gold,
                                onValueChange = { raw ->
                                    val digits = raw.filter(Char::isDigit).take(5)
                                    errorText = null
                                    if (isDaily) dailyUnitPts = digits else anaerobicPts = digits
                                },
                            )
                        }
                    }
                }
            }

            HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { moreOpen = !moreOpen }
                    .padding(vertical = 8.dp, horizontal = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = if (moreOpen) "▾ 更多条件" else "▸ 更多条件",
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.onSurfaceVariant,
                )
            }

            if (moreOpen) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = colors.surfaceVariant.copy(alpha = 0.45f),
                    border = BorderStroke(0.5.dp, colors.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        MoreConditionRow(
                            label = "每周运动目标",
                            value = weeklyGoalMin,
                            unit = "分钟",
                            width = 56.dp,
                            onValueChange = { weeklyGoalMin = it.filter(Char::isDigit).take(5); errorText = null },
                        )
                        MoreConditionRow(
                            label = "启动 5 分钟 · 每日次数",
                            value = start5mLim,
                            unit = "次",
                            onValueChange = { start5mLim = it.filter(Char::isDigit).take(4); errorText = null },
                        )
                        MoreConditionRow(
                            label = "明天计划 · 每日次数",
                            value = tomorrowLim,
                            unit = "次",
                            onValueChange = { tomorrowLim = it.filter(Char::isDigit).take(4); errorText = null },
                        )
                        MoreConditionRow(
                            label = "主动结束刷屏 · 每日次数",
                            value = scrollLim,
                            unit = "次",
                            onValueChange = { scrollLim = it.filter(Char::isDigit).take(4); errorText = null },
                        )
                        MoreConditionRow(
                            label = "分心后回到任务 · 每日次数",
                            value = returnLim,
                            unit = "次",
                            onValueChange = { returnLim = it.filter(Char::isDigit).take(4); errorText = null },
                        )
                    }
                }
            }

            errorText?.let { err ->
                Spacer(Modifier.height(6.dp))
                Text(
                    text = err,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.error,
                )
            }
        }
    }
}

@Composable
private fun QuietPointsChip(
    value: String,
    enabled: Boolean,
    color: Color,
    onValueChange: (String) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        modifier = Modifier.alpha(if (enabled) 1f else 0.45f),
    ) {
        Text(
            text = "+",
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.SemiBold,
            color = color,
        )
        QuietNumberInput(
            value = value,
            enabled = enabled,
            textColor = color,
            bold = true,
            width = 44.dp,
            onValueChange = onValueChange,
        )
        Text(
            text = "分",
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Medium,
            color = color.copy(alpha = 0.85f),
        )
    }
}

@Composable
private fun QuietNumberInput(
    value: String,
    enabled: Boolean,
    textColor: Color,
    bold: Boolean = false,
    width: Dp = 44.dp,
    onValueChange: (String) -> Unit,
) {
    val bg = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.72f)
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .width(width)
            .height(28.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(bg)
            .padding(horizontal = 4.dp),
    ) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            enabled = enabled,
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            textStyle = TextStyle(
                color = textColor,
                fontSize = 13.sp,
                fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Medium,
                textAlign = TextAlign.Center,
            ),
            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun MoreConditionRow(
    label: String,
    value: String,
    unit: String,
    width: Dp = 44.dp,
    onValueChange: (String) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = colors.onSurfaceVariant,
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            QuietNumberInput(
                value = value,
                enabled = true,
                textColor = colors.onSurface,
                width = width,
                onValueChange = onValueChange,
            )
            Text(
                text = unit,
                style = MaterialTheme.typography.labelSmall,
                color = colors.onSurfaceVariant,
            )
        }
    }
}
