package com.self.phonetodo.ui.reward

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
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
import com.self.phonetodo.model.FitnessExerciseType
import com.self.phonetodo.model.FitnessGoalSettings
import com.self.phonetodo.model.MAX_MEAL_REWARD_POINTS
import com.self.phonetodo.model.MAX_WEEKLY_AEROBIC_MINUTES
import com.self.phonetodo.model.MAX_WEEKLY_FITNESS_REWARD_POINTS
import com.self.phonetodo.model.MAX_WEEKLY_STRENGTH_SESSIONS
import com.self.phonetodo.model.MealRewardSettings
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors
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
                Text(
                    text = "按餐次去重，删餐撤销",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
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
) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            FitnessGoalEditorContent(goal = goal, onSave = onSave)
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
    showSaveButton: Boolean = true,
    onValidityChanged: ((Boolean) -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val chipColors = warmStudioFilterChipColors()

    var type by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.resolvedExerciseType()) }
    var aeroText by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyAerobicMinutes.toString()) }
    var strengthText by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyStrengthSessions.toString()) }
    var rewardEnabled by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyRewardEnabled) }
    var rewardPointsText by remember(goal.version, goal.updatedAt) {
        mutableStateOf(goal.weeklyRewardPoints.takeIf { it > 0 }?.toString() ?: "30")
    }

    val aeroParsed = aeroText.trim().toIntOrNull()
    val strengthParsed = strengthText.trim().toIntOrNull()
    val rewardPtsParsed = rewardPointsText.trim().toIntOrNull()

    val needAero = type != FitnessExerciseType.STRENGTH
    val needStrength = type != FitnessExerciseType.AEROBIC

    val aeroValid = if (needAero) aeroParsed != null && aeroParsed in 1..MAX_WEEKLY_AEROBIC_MINUTES else (aeroParsed == null || aeroParsed in 0..MAX_WEEKLY_AEROBIC_MINUTES)
    val strengthValid = if (needStrength) strengthParsed != null && strengthParsed in 1..MAX_WEEKLY_STRENGTH_SESSIONS else (strengthParsed == null || strengthParsed in 0..MAX_WEEKLY_STRENGTH_SESSIONS)
    val rewardValid = if (rewardEnabled) rewardPtsParsed != null && rewardPtsParsed in 1..MAX_WEEKLY_FITNESS_REWARD_POINTS else (rewardPtsParsed == null || rewardPtsParsed in 0..MAX_WEEKLY_FITNESS_REWARD_POINTS)
    val allValid = aeroValid && strengthValid && rewardValid
    onValidityChanged?.invoke(allValid)

    val effectiveAero = aeroParsed ?: goal.weeklyAerobicMinutes
    val effectiveStrength = strengthParsed ?: goal.weeklyStrengthSessions
    val effectiveRewardPts = rewardPtsParsed ?: goal.weeklyRewardPoints
    val dirty = type != goal.resolvedExerciseType() ||
        effectiveAero != goal.weeklyAerobicMinutes ||
        effectiveStrength != goal.weeklyStrengthSessions ||
        rewardEnabled != goal.weeklyRewardEnabled ||
        effectiveRewardPts != goal.weeklyRewardPoints

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = "每周运动目标",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = colors.onSurface,
                modifier = Modifier.weight(1f),
            )
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = studio.surfaceSubtle,
            ) {
                Text(
                    text = "v${goal.version}",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            FitnessExerciseType.entries.forEach { item ->
                val selected = type == item
                FilterChip(
                    selected = selected,
                    onClick = { type = item },
                    label = { Text(item.label) },
                    colors = chipColors,
                    border = warmStudioFilterChipBorder(selected),
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (needAero) {
                OutlinedTextField(
                    value = aeroText,
                    onValueChange = { raw -> aeroText = raw.filter { it.isDigit() }.take(5) },
                    label = { Text("有氧目标") },
                    suffix = { Text("分/周", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant) },
                    isError = !aeroValid,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.weight(1f),
                )
            }
            if (needStrength) {
                OutlinedTextField(
                    value = strengthText,
                    onValueChange = { raw -> strengthText = raw.filter { it.isDigit() }.take(1) },
                    label = { Text("力量目标") },
                    suffix = { Text("次/周", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant) },
                    isError = !strengthValid,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.weight(1f),
                )
            }
        }

        if (!aeroValid || !strengthValid) {
            val errorMsg = buildString {
                if (!aeroValid) append("有氧需 1–$MAX_WEEKLY_AEROBIC_MINUTES 分钟")
                if (!aeroValid && !strengthValid) append("；")
                if (!strengthValid) append("力量需 1–$MAX_WEEKLY_STRENGTH_SESSIONS 次")
            }
            Text(errorMsg, style = MaterialTheme.typography.labelSmall, color = colors.error)
        }

        HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "每周达标自动加分",
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = colors.onSurface,
                )
                Text(
                    text = "周结束后结算，修改不影响历史周",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
                )
            }
            Switch(
                checked = rewardEnabled,
                onCheckedChange = { rewardEnabled = it },
            )
        }

        if (rewardEnabled) {
            OutlinedTextField(
                value = rewardPointsText,
                onValueChange = { raw -> rewardPointsText = raw.filter { it.isDigit() }.take(5) },
                label = { Text("每周奖励分值") },
                suffix = { Text("分", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant) },
                isError = !rewardValid,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            if (!rewardValid) {
                Text(
                    text = "请输入 1 至 $MAX_WEEKLY_FITNESS_REWARD_POINTS 的整数",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.error,
                )
            }
        }

        if (showSaveButton) {
            Button(
                onClick = {
                    if (allValid) {
                        onSave(type, effectiveAero, effectiveStrength, rewardEnabled, effectiveRewardPts)
                    }
                },
                enabled = allValid && dirty,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("保存运动目标")
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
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
    val chipColors = warmStudioFilterChipColors()

    var type by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.resolvedExerciseType()) }
    var aeroText by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyAerobicMinutes.toString()) }
    var strengthText by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyStrengthSessions.toString()) }
    var rewardEnabled by remember(goal.version, goal.updatedAt) { mutableStateOf(goal.weeklyRewardEnabled) }
    var rewardPointsText by remember(goal.version, goal.updatedAt) {
        mutableStateOf(goal.weeklyRewardPoints.takeIf { it > 0 }?.toString() ?: "30")
    }

    val aeroParsed = aeroText.trim().toIntOrNull()
    val strengthParsed = strengthText.trim().toIntOrNull()
    val rewardPtsParsed = rewardPointsText.trim().toIntOrNull()
    val needAero = type != FitnessExerciseType.STRENGTH
    val needStrength = type != FitnessExerciseType.AEROBIC
    val aeroValid = if (needAero) aeroParsed != null && aeroParsed in 1..MAX_WEEKLY_AEROBIC_MINUTES else (aeroParsed == null || aeroParsed in 0..MAX_WEEKLY_AEROBIC_MINUTES)
    val strengthValid = if (needStrength) strengthParsed != null && strengthParsed in 1..MAX_WEEKLY_STRENGTH_SESSIONS else (strengthParsed == null || strengthParsed in 0..MAX_WEEKLY_STRENGTH_SESSIONS)
    val rewardValid = if (rewardEnabled) rewardPtsParsed != null && rewardPtsParsed in 1..MAX_WEEKLY_FITNESS_REWARD_POINTS else (rewardPtsParsed == null || rewardPtsParsed in 0..MAX_WEEKLY_FITNESS_REWARD_POINTS)
    val allValid = aeroValid && strengthValid && rewardValid

    WarmStudioAlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("每周运动目标", style = MaterialTheme.typography.titleMedium)
                Surface(shape = RoundedCornerShape(999.dp), color = studio.surfaceSubtle) {
                    Text(
                        "v${goal.version}",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                    )
                }
            }
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FitnessExerciseType.entries.forEach { item ->
                        val selected = type == item
                        FilterChip(
                            selected = selected,
                            onClick = { type = item },
                            label = { Text(item.label) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(selected),
                        )
                    }
                }
                if (needAero) {
                    OutlinedTextField(
                        value = aeroText,
                        onValueChange = { raw -> aeroText = raw.filter { it.isDigit() }.take(5) },
                        label = { Text("有氧目标（分钟/周）") },
                        isError = !aeroValid,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        colors = warmStudioTextFieldColors(),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (needStrength) {
                    OutlinedTextField(
                        value = strengthText,
                        onValueChange = { raw -> strengthText = raw.filter { it.isDigit() }.take(1) },
                        label = { Text("力量目标（次/周，1–7）") },
                        isError = !strengthValid,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        colors = warmStudioTextFieldColors(),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("达标自动加分", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                        Text("周结束后结算，不重算历史", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                    }
                    Switch(checked = rewardEnabled, onCheckedChange = { rewardEnabled = it })
                }
                if (rewardEnabled) {
                    OutlinedTextField(
                        value = rewardPointsText,
                        onValueChange = { raw -> rewardPointsText = raw.filter { it.isDigit() }.take(5) },
                        label = { Text("每周奖励分值") },
                        isError = !rewardValid,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        colors = warmStudioTextFieldColors(),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = allValid,
                onClick = {
                    onSave(
                        type,
                        aeroParsed ?: goal.weeklyAerobicMinutes,
                        strengthParsed ?: goal.weeklyStrengthSessions,
                        rewardEnabled,
                        rewardPtsParsed ?: goal.weeklyRewardPoints,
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
