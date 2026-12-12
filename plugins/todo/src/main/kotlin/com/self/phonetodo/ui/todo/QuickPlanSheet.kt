package com.self.phonetodo.ui.todo

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.domain.ReminderMode
import com.self.phonetodo.model.RepeatKind
import com.self.phonetodo.model.PlanScope
import com.self.phonetodo.model.Todo
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.WarmStudioDatePickerDialog
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors

private data class QuickDateOption(
    val label: String,
    val sub: String,
    val scope: PlanScope,
    val target: String?,
)

/**
 * Lightweight execution-date quick scheduler for Todos (decoupled from personal Plans).
 * Selecting BACKLOG clears any active reminder consistently with TodoEditorSheet.
 */
@Composable
fun QuickPlanDialog(
    todo: Todo,
    todayKey: String,
    onEditReminder: () -> Unit,
    onSelectPlan: (PlanScope, String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    var pickingCustomDate by remember { mutableStateOf(false) }

    val tomorrow = PlannerEngine.shiftDayKey(todayKey, 1)
    val dayAfter = PlannerEngine.shiftDayKey(todayKey, 2)
    val nextMon = PlannerEngine.nextMondayDayKey(todayKey)

    val options = listOf(
        QuickDateOption("今天", todayKey.substring(5), PlanScope.DAY, todayKey),
        QuickDateOption("明天", tomorrow.substring(5), PlanScope.DAY, tomorrow),
        QuickDateOption("后天", dayAfter.substring(5), PlanScope.DAY, dayAfter),
        QuickDateOption("下周一", nextMon.substring(5), PlanScope.DAY, nextMon),
        QuickDateOption("不限日期", "同时清除提醒", PlanScope.BACKLOG, null),
    )

    WarmStudioAlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(
                    "安排执行日期",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = todo.text,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                todo.reminder?.let { reminder ->
                    val mode = ReminderMode.of(true, todo.strongAlert)
                    Text(
                        "${mode.label} · ${ReminderCalculator.summary(reminder)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = if (todo.strongAlert) studio.warning else colors.onSurfaceVariant,
                    )
                    if (!todo.done && reminder.repeat.kind == RepeatKind.NONE && ReminderCalculator.isFiredOrOverdue(reminder)) {
                        Text("本次提醒已过，改期会清除提醒。如需再次提醒，请编辑时间。", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                options.forEach { opt ->
                    val isCurrent = todo.planScope == opt.scope &&
                        (opt.scope == PlanScope.BACKLOG || todo.planTarget == opt.target)
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = if (isCurrent) colors.primaryContainer else studio.surfaceSubtle,
                        contentColor = if (isCurrent) colors.onPrimaryContainer else colors.onSurface,
                        border = BorderStroke(
                            width = if (isCurrent) 1.dp else 0.5.dp,
                            color = if (isCurrent) colors.primary.copy(alpha = 0.45f) else colors.outlineVariant,
                        ),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .clickable {
                                TodoHaptics.tick(view)
                                onSelectPlan(opt.scope, opt.target)
                                onDismiss()
                            },
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = opt.label,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (isCurrent) colors.onPrimaryContainer else colors.onSurface,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                text = opt.sub,
                                style = MaterialTheme.typography.labelMedium,
                                color = if (isCurrent) colors.primary else colors.onSurfaceVariant,
                            )
                        }
                    }
                }

                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = studio.surfaceSubtle,
                    contentColor = colors.onSurface,
                    border = BorderStroke(0.5.dp, colors.outlineVariant),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .clickable {
                            TodoHaptics.tick(view)
                            pickingCustomDate = true
                        },
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 11.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "选择其他日期…",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            color = colors.primary,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("关闭", color = colors.onSurfaceVariant)
            }
        },
        dismissButton = {
            TextButton(onClick = { onDismiss(); onEditReminder() }) { Text("编辑提醒") }
        },
    )

    if (pickingCustomDate) {
        val initialDate = PlannerEngine.parseDayKeyOrNull(PlannerEngine.scheduledDay(todo))
            ?: PlannerEngine.parseDayKey(todayKey)
        WarmStudioDatePickerDialog(
            initialDate = initialDate,
            onConfirm = { picked ->
                onSelectPlan(PlanScope.DAY, picked.toString())
                pickingCustomDate = false
                onDismiss()
            },
            onDismiss = { pickingCustomDate = false },
        )
    }
}
