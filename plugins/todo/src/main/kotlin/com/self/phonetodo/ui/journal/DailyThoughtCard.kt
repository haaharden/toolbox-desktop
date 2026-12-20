package com.self.phonetodo.ui.journal

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun DailyThoughtCard(
    question: String,
    points: Int,
    answer: String?,
    enabled: Boolean,
    onAnswer: (String) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = colors.secondaryContainer.copy(alpha = 0.42f),
        contentColor = colors.onSurface,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("每日思考", style = MaterialTheme.typography.titleSmall)
            Text(question, style = MaterialTheme.typography.bodyMedium)
            if (!enabled) {
                Text("每日思考奖励已关闭", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
            } else {
                if (answer != null) {
                    Text(
                        text = when (answer) {
                            "yes" -> "已确认思考 · +$points 分"
                            "no" -> "已记录：今天没有思考"
                            else -> "已跳过今日问题"
                        },
                        style = MaterialTheme.typography.labelMedium,
                        color = if (answer == "yes") colors.primary else colors.onSurfaceVariant,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onAnswer("yes") }) { Text("是${if (points > 0) " · +$points 分" else ""}") }
                    TextButton(onClick = { onAnswer("no") }) { Text("否") }
                    TextButton(onClick = { onAnswer("skip") }) { Text("跳过") }
                }
            }
        }
    }
}
