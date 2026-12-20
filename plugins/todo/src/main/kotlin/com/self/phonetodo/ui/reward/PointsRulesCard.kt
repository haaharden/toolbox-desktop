package com.self.phonetodo.ui.reward

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.height
import com.self.phonetodo.model.DailyThoughtPointsRule
import com.self.phonetodo.model.LimitedPointsRule
import com.self.phonetodo.model.PointsRules

@Composable
internal fun PointsRulesCard(
    pointsRules: PointsRules,
    onSave: (PointsRules) -> Unit,
) {
    val rows = remember(pointsRules) {
        listOf(
            "反思完成" to Triple(pointsRules.reflection.enabled, pointsRules.reflection.points.toString(), ""),
            "每日思考完成" to Triple(pointsRules.dailyThought.enabled, pointsRules.dailyThought.points.toString(), ""),
            "久坐恢复" to Triple(pointsRules.sedentaryRecovery.enabled, pointsRules.sedentaryRecovery.points.toString(), pointsRules.sedentaryRecovery.dailyLimit.toString()),
            "主动结束刷屏" to Triple(pointsRules.activeStopScrolling.enabled, pointsRules.activeStopScrolling.points.toString(), pointsRules.activeStopScrolling.dailyLimit.toString()),
            "分心后回到任务" to Triple(pointsRules.focusReturn.enabled, pointsRules.focusReturn.points.toString(), pointsRules.focusReturn.dailyLimit.toString()),
            "拖延任务启动 5 分钟" to Triple(pointsRules.procrastinationStart5m.enabled, pointsRules.procrastinationStart5m.points.toString(), pointsRules.procrastinationStart5m.dailyLimit.toString()),
            "做出明天计划" to Triple(pointsRules.tomorrowPlan.enabled, pointsRules.tomorrowPlan.points.toString(), pointsRules.tomorrowPlan.dailyLimit.toString()),
        )
    }
    var enabled by remember(pointsRules) { mutableStateOf(rows.map { it.second.first }) }
    var values by remember(pointsRules) { mutableStateOf(rows.map { it.second.second }) }
    var limits by remember(pointsRules) { mutableStateOf(rows.map { it.second.third }) }
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text("行为积分", style = MaterialTheme.typography.titleSmall)
            rows.forEachIndexed { index, row ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(row.first, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(
                        value = values[index],
                        onValueChange = { next -> values = values.toMutableList().also { it[index] = next.filter(Char::isDigit) } },
                        label = { Text("分") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.width(64.dp).height(52.dp),
                    )
                    if (row.second.third.isNotEmpty()) {
                        OutlinedTextField(
                            value = limits[index],
                            onValueChange = { next -> limits = limits.toMutableList().also { it[index] = next.filter(Char::isDigit) } },
                            label = { Text("上限") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.width(64.dp).height(52.dp),
                        )
                    }
                    Switch(checked = enabled[index], onCheckedChange = { next -> enabled = enabled.toMutableList().also { it[index] = next } })
                }
            }
            Button(
                onClick = {
                    fun points(index: Int) = values[index].toIntOrNull()?.coerceAtLeast(0) ?: 0
                    fun limit(index: Int) = limits[index].toIntOrNull()?.coerceAtLeast(0) ?: 0
                    onSave(
                        PointsRules(
                            reflection = pointsRules.reflection.copy(enabled = enabled[0], points = points(0)),
                            dailyThought = DailyThoughtPointsRule(enabled[1], points(1), true),
                            sedentaryRecovery = LimitedPointsRule(enabled[2], points(2), limit(2), false),
                            activeStopScrolling = LimitedPointsRule(enabled[3], points(3), limit(3), true),
                            focusReturn = LimitedPointsRule(enabled[4], points(4), limit(4), true),
                            procrastinationStart5m = LimitedPointsRule(enabled[5], points(5), limit(5), false),
                            tomorrowPlan = LimitedPointsRule(enabled[6], points(6), limit(6), true),
                        ),
                    )
                },
                modifier = Modifier.fillMaxWidth().height(42.dp),
            ) { Text("保存行为积分设置") }
        }
    }
}
