package com.self.phonetodo.ui.todo

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.FiveMinuteStartupSession
import com.self.phonetodo.domain.FiveMinuteStartupStatus

@Composable
internal fun FiveMinuteStartupCard(
    session: FiveMinuteStartupSession,
    todoTitle: String = "",
    onEnterFormalFocus: () -> Unit,
    onFinishOnly: () -> Unit,
    onFail: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val displayTitle = todoTitle.trim().ifEmpty { "当前任务" }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = colors.primaryContainer.copy(alpha = 0.45f),
        border = BorderStroke(0.5.dp, colors.outlineVariant),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("5 分钟启动", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(
                text = displayTitle,
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            when (session.status) {
                FiveMinuteStartupStatus.RUNNING -> {
                    Text("坚持到 5 分钟后会获得启动积分。", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    OutlinedButton(onClick = onFail) { Text("没能坚持 5 分钟") }
                }
                FiveMinuteStartupStatus.CHOOSE_NEXT -> {
                    Text("已完成 5 分钟启动，接下来怎么做？", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onEnterFormalFocus) { Text("进入正式专注") }
                        OutlinedButton(onClick = onFinishOnly) { Text("先结束") }
                    }
                }
                else -> Text("启动记录已保留。", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
    }
}
