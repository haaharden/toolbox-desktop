package com.self.phonetodo.ui.reward

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.DEFAULT_EXERCISE_TIERS
import com.self.phonetodo.model.ExerciseTier
import com.self.phonetodo.model.FitnessExerciseType
import com.self.phonetodo.model.FitnessGoalSettings
import com.self.phonetodo.model.MAX_MEAL_REWARD_POINTS
import com.self.phonetodo.model.MAX_WEEKLY_AEROBIC_MINUTES
import com.self.phonetodo.model.MealRewardSettings
import com.self.phonetodo.model.normalizeExerciseTiers
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

@Composable
internal fun MealAutoRewardCard(
    mealReward: MealRewardSettings,
    onSave: (enabled: Boolean, points: Int) -> Unit,
    embedded: Boolean = false,
) {
    val content: @Composable () -> Unit = {
        MealAutoRewardEditorContent(mealReward = mealReward, onSave = onSave)
    }
    if (embedded) {
        content()
    } else {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                content()
            }
        }
    }
}

@Composable
internal fun MealAutoRewardEditorContent(
    mealReward: MealRewardSettings,
    onSave: (enabled: Boolean, points: Int) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var enabled by remember(mealReward.enabled, mealReward.updatedAt) { mutableStateOf(mealReward.enabled) }
    var pointsText by remember(mealReward.points, mealReward.updatedAt) {
        mutableStateOf(mealReward.points.takeIf { it > 0 }?.toString() ?: "5")
    }
    val parsed = pointsText.trim().toIntOrNull()
    val valid = parsed != null && parsed in 1..MAX_MEAL_REWARD_POINTS
    val dirty = enabled != mealReward.enabled || (parsed != null && parsed != mealReward.points)

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "记录饮食自动加分",
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                )
            }
            Switch(
                checked = enabled,
                onCheckedChange = { next ->
                    enabled = next
                    val savePts = parsed?.takeIf { it in 1..MAX_MEAL_REWARD_POINTS }
                        ?: mealReward.points.coerceIn(1, MAX_MEAL_REWARD_POINTS)
                    onSave(next, savePts)
                },
            )
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            OutlinedTextField(
                value = pointsText,
                onValueChange = { raw -> pointsText = raw.filter { it.isDigit() }.take(4) },
                label = { Text("每次分值") },
                suffix = { Text("分", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant) },
                isError = pointsText.isNotEmpty() && !valid,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f),
            )
            OutlinedButton(
                onClick = { if (valid) onSave(enabled, parsed) },
                enabled = valid && dirty,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.padding(top = 7.dp).height(54.dp),
            ) {
                Text("保存")
            }
        }
        if (pointsText.isNotEmpty() && !valid) {
            Text(
                text = "请输入 1 至 $MAX_MEAL_REWARD_POINTS 的整数",
                style = MaterialTheme.typography.labelSmall,
                color = colors.error,
            )
        }
    }
}

@Composable
internal fun FitnessGoalCard(
    goal: FitnessGoalSettings,
    onSave: (
        exerciseType: FitnessExerciseType,
        weeklyAerobicMinutes: Int,
        weeklyStrengthSessions: Int,
        weeklyRewardEnabled: Boolean,
        weeklyRewardPoints: Int,
    ) -> Unit,
    onSaveDailyTiers: ((List<ExerciseTier>) -> Unit)? = null,
    embedded: Boolean = false,
) {
    val content: @Composable () -> Unit = {
        FitnessGoalEditorContent(goal = goal, onSave = onSave, onSaveDailyTiers = onSaveDailyTiers)
    }
    if (embedded) {
        content()
    } else {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                content()
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FitnessGoalEditorContent(
    goal: FitnessGoalSettings,
    onSave: (
        exerciseType: FitnessExerciseType,
        weeklyAerobicMinutes: Int,
        weeklyStrengthSessions: Int,
        weeklyRewardEnabled: Boolean,
        weeklyRewardPoints: Int,
    ) -> Unit,
    onSaveDailyTiers: ((List<ExerciseTier>) -> Unit)? = null,
    showSaveButton: Boolean = true,
    onValidityChanged: ((Boolean) -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val type = FitnessExerciseType.AEROBIC
    var aeroText by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyAerobicMinutes.toString()) }
    var showTiersDialog by remember { mutableStateOf(false) }
    val tiers = remember(goal.dailyTiers) { goal.effectiveDailyTiers() }
    val aeroParsed = aeroText.trim().toIntOrNull()
    val aeroValid = aeroParsed != null && aeroParsed in 1..MAX_WEEKLY_AEROBIC_MINUTES
    val allValid = aeroValid
    onValidityChanged?.invoke(allValid)

    val effectiveAero = aeroParsed ?: goal.weeklyAerobicMinutes
    val dirty = type != goal.resolvedExerciseType() ||
        effectiveAero != goal.weeklyAerobicMinutes ||
        goal.weeklyStrengthSessions != 0 ||
        goal.weeklyRewardEnabled

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "运动目标与每日梯度",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colors.onSurface,
            )
            if (onSaveDailyTiers != null) {
                TextButton(onClick = { showTiersDialog = true }) {
                    Text("编辑梯度")
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            OutlinedTextField(
                value = aeroText,
                onValueChange = { raw -> aeroText = raw.filter { it.isDigit() }.take(5) },
                label = { Text("每周运动总目标") },
                suffix = { Text("分钟", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant) },
                isError = !aeroValid,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f),
            )
            if (showSaveButton) {
                OutlinedButton(
                    onClick = { if (allValid) onSave(type, effectiveAero, 0, false, 0) },
                    enabled = allValid && dirty,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.padding(top = 7.dp).height(54.dp),
                ) {
                    Text("保存")
                }
            }
        }

        if (!aeroValid) {
            Text("运动目标需为 1–$MAX_WEEKLY_AEROBIC_MINUTES 分钟", style = MaterialTheme.typography.labelSmall, color = colors.error)
        }

        HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)

        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("每日运动梯度（按当天累计分钟自动补差）", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                tiers.forEach { tier ->
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = colors.surfaceVariant.copy(alpha = 0.55f),
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                    ) {
                        Text(
                            text = "${tier.minutes}分→${tier.points}分",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.onSurface,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }
    }

    if (showTiersDialog && onSaveDailyTiers != null) {
        ExerciseTiersEditorDialog(
            initialTiers = tiers,
            onSave = { next ->
                onSaveDailyTiers(next)
                showTiersDialog = false
            },
            onDismiss = { showTiersDialog = false },
        )
    }
}

@Composable
internal fun ExerciseTiersEditorDialog(
    initialTiers: List<ExerciseTier>,
    onSave: (List<ExerciseTier>) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    var rows by remember(initialTiers) {
        mutableStateOf(initialTiers.map { it.minutes.toString() to it.points.toString() })
    }
    var errorText by remember { mutableStateOf<String?>(null) }

    WarmStudioAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("编辑每日运动梯度", style = MaterialTheme.typography.titleMedium) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("按当天有氧 + 无氧累计分钟自动补差发分。", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                rows.forEachIndexed { idx, (minStr, ptsStr) ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        OutlinedTextField(
                            value = minStr,
                            onValueChange = { next ->
                                rows = rows.toMutableList().also { it[idx] = next.filter(Char::isDigit).take(4) to ptsStr }
                                errorText = null
                            },
                            label = { Text("分钟") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            colors = warmStudioTextFieldColors(),
                            modifier = Modifier.weight(1f),
                        )
                        OutlinedTextField(
                            value = ptsStr,
                            onValueChange = { next ->
                                rows = rows.toMutableList().also { it[idx] = minStr to next.filter(Char::isDigit).take(5) }
                                errorText = null
                            },
                            label = { Text("累计分") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            colors = warmStudioTextFieldColors(),
                            modifier = Modifier.weight(1f),
                        )
                        if (rows.size > 1) {
                            TextButton(onClick = { rows = rows.filterIndexed { i, _ -> i != idx } }) {
                                Text("删", color = colors.error)
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (rows.size < 12) {
                        OutlinedButton(onClick = {
                            val lastMin = rows.lastOrNull()?.first?.toIntOrNull() ?: 120
                            val lastPts = rows.lastOrNull()?.second?.toIntOrNull() ?: 30
                            rows = rows + ((lastMin + 30).coerceAtMost(1440).toString() to (lastPts + 10).coerceAtMost(10000).toString())
                        }) { Text("添加档位") }
                    }
                    TextButton(onClick = {
                        rows = DEFAULT_EXERCISE_TIERS.map { it.minutes.toString() to it.points.toString() }
                        errorText = null
                    }) { Text("恢复默认") }
                }
                errorText?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = colors.error) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val parsed = rows.mapNotNull { (m, p) ->
                    val min = m.toIntOrNull()
                    val pts = p.toIntOrNull()
                    if (min != null && min in 1..1440 && pts != null && pts in 1..10000) ExerciseTier(min, pts) else null
                }
                val clean = normalizeExerciseTiers(parsed)
                if (clean.size != rows.size || clean.isEmpty()) {
                    errorText = "每档分钟需在 1–1440 且不重复，分值需在 1–10000"
                } else {
                    onSave(clean)
                }
            }) { Text("保存", fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.onSurfaceVariant) }
        },
    )
}

@Composable
internal fun FitnessGoalEditorDialog(
    goal: FitnessGoalSettings,
    onSave: (
        exerciseType: FitnessExerciseType,
        weeklyAerobicMinutes: Int,
        weeklyStrengthSessions: Int,
        weeklyRewardEnabled: Boolean,
        weeklyRewardPoints: Int,
    ) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val type = FitnessExerciseType.AEROBIC
    var aeroText by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyAerobicMinutes.toString()) }
    val aeroParsed = aeroText.trim().toIntOrNull()
    val aeroValid = aeroParsed != null && aeroParsed in 1..MAX_WEEKLY_AEROBIC_MINUTES
    val allValid = aeroValid

    WarmStudioAlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("每周运动目标", style = MaterialTheme.typography.titleMedium)
            }
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("运动目标统一按累计分钟计算，积分按每天的运动分钟梯度发放。", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                OutlinedTextField(
                    value = aeroText,
                    onValueChange = { raw -> aeroText = raw.filter { it.isDigit() }.take(5) },
                    label = { Text("每周运动分钟目标") },
                    suffix = { Text("分钟", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant) },
                    isError = !aeroValid,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (!aeroValid) Text("运动目标需为 1–$MAX_WEEKLY_AEROBIC_MINUTES 分钟", style = MaterialTheme.typography.labelSmall, color = colors.error)
                Text("每周奖励已停用，运动积分会按当天累计分钟的梯度自动结算。", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        },
        confirmButton = {
            TextButton(
                enabled = allValid,
                onClick = {
                    onSave(
                        type,
                        aeroParsed ?: goal.weeklyAerobicMinutes,
                        0,
                        false,
                        0,
                    )
                    onDismiss()
                },
            ) { Text("保存", fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.onSurfaceVariant) }
        },
    )
}
