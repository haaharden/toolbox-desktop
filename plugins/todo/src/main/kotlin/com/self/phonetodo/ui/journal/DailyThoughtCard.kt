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
    completed: Boolean,
    enabled: Boolean,
    onConfirmThought: () -> Unit,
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
            when {
                completed -> Text("今天已确认思考", style = MaterialTheme.typography.labelMedium, color = colors.primary)
                !enabled -> Text("每日思考奖励已关闭", style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant)
                else -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onConfirmThought) {
                        Text("是，我思考了${if (points > 0) " · +$points 分" else ""}")
                    }
                    TextButton(onClick = {}) { Text("否 / 跳过") }
                }
            }
        }
    }
}
