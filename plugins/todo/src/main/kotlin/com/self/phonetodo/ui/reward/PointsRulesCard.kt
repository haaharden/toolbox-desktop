package com.self.phonetodo.ui.reward

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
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
import com.self.phonetodo.model.PointsRules
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

@Composable
internal fun PointsRulesCard(
    pointsRules: PointsRules,
    onSave: (PointsRules) -> Unit,
    embedded: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    val rows = remember(pointsRules) {
        listOf(
            Triple("每日反思", pointsRules.reflection.enabled, pointsRules.reflection.points.toString() to null),
            Triple("今日思考推进", pointsRules.dailyThought.enabled, pointsRules.dailyThought.points.toString() to null),
            Triple("拖延任务启动 5 分钟", pointsRules.procrastinationStart5m.enabled, pointsRules.procrastinationStart5m.points.toString() to pointsRules.procrastinationStart5m.dailyLimit.toString()),
            Triple("做出明天计划", pointsRules.tomorrowPlan.enabled, pointsRules.tomorrowPlan.points.toString() to pointsRules.tomorrowPlan.dailyLimit.toString()),
            Triple("主动结束刷屏", pointsRules.activeStopScrolling.enabled, pointsRules.activeStopScrolling.points.toString() to pointsRules.activeStopScrolling.dailyLimit.toString()),
            Triple("分心后回到任务", pointsRules.focusReturn.enabled, pointsRules.focusReturn.points.toString() to pointsRules.focusReturn.dailyLimit.toString()),
        )
    }
    var enabled by remember(pointsRules) { mutableStateOf(rows.map { it.second }) }
    var values by remember(pointsRules) { mutableStateOf(rows.map { it.third.first }) }
    var limits by remember(pointsRules) { mutableStateOf(rows.map { it.third.second.orEmpty() }) }

    val body: @Composable () -> Unit = {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (!embedded) {
                Text("行为积分规则", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            }
            rows.forEachIndexed { index, row ->
                if (index > 0) {
                    HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
                }
                val hasLimit = row.third.second != null
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = row.first,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            color = colors.onSurface,
                        )
                        Switch(
                            checked = enabled[index],
                            onCheckedChange = { next -> enabled = enabled.toMutableList().also { it[index] = next } },
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        OutlinedTextField(
                            value = values[index],
                            onValueChange = { next -> values = values.toMutableList().also { it[index] = next.filter(Char::isDigit).take(5) } },
                            label = { Text("每次分值") },
                            suffix = { Text("分", style = MaterialTheme.typography.labelSmall) },
                            enabled = enabled[index],
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            colors = warmStudioTextFieldColors(),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.weight(1f),
                        )
                        if (hasLimit) {
                            OutlinedTextField(
                                value = limits[index],
                                onValueChange = { next -> limits = limits.toMutableList().also { it[index] = next.filter(Char::isDigit).take(4) } },
                                label = { Text("每日上限") },
                                suffix = { Text("次", style = MaterialTheme.typography.labelSmall) },
                                enabled = enabled[index],
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                colors = warmStudioTextFieldColors(),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.weight(1f),
                            )
                        } else {
                            Text(
                                text = "每天 1 次",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                                modifier = Modifier.weight(1f).padding(start = 6.dp),
                            )
                        }
                    }
                }
            }
            Button(
                onClick = {
                    fun pts(index: Int) = values[index].toIntOrNull()?.coerceAtLeast(0) ?: 0
                    fun lim(index: Int) = limits[index].toIntOrNull()?.coerceAtLeast(0) ?: 0
                    onSave(
                        pointsRules.copy(
                            reflection = pointsRules.reflection.copy(enabled = enabled[0], points = pts(0)),
                            dailyThought = pointsRules.dailyThought.copy(enabled = enabled[1], points = pts(1)),
                            procrastinationStart5m = pointsRules.procrastinationStart5m.copy(enabled = enabled[2], points = pts(2), dailyLimit = lim(2)),
                            tomorrowPlan = pointsRules.tomorrowPlan.copy(enabled = enabled[3], points = pts(3), dailyLimit = lim(3)),
                            activeStopScrolling = pointsRules.activeStopScrolling.copy(enabled = enabled[4], points = pts(4), dailyLimit = lim(4)),
                            focusReturn = pointsRules.focusReturn.copy(enabled = enabled[5], points = pts(5), dailyLimit = lim(5)),
                        ),
                    )
                },
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) { Text("保存行为积分设置") }
        }
    }

    if (embedded) {
        body()
    } else {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = colors.surface,
            border = BorderStroke(0.5.dp, colors.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(14.dp)) {
                body()
            }
        }
    }
}
