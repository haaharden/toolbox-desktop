package com.self.phonetodo.widget

import com.self.phonetodo.data.UsageRepository
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.domain.ReminderMode
import com.self.phonetodo.domain.compactTime
import com.self.phonetodo.model.PhoneTodoRuntimeHost
import com.self.toolbox.pluginapi.TodoWidgetRowItem
import com.self.toolbox.pluginapi.TodoWidgetSnapshot
import com.self.toolbox.pluginapi.TodoWidgetSnapshotProvider
import java.time.Instant
import java.time.ZoneId

/**
 * Pure data provider supplying today's Todo & usage snapshot to the host-owned Glance widget.
 */
class TodoWidgetDataProvider(
    private val runtimeHostProvider: () -> PhoneTodoRuntimeHost,
) : TodoWidgetSnapshotProvider {

    override fun buildSnapshot(nowMs: Long): TodoWidgetSnapshot {
        val host = runtimeHostProvider()
        val overview = host.refreshUsageOverview(nowMs)
        val allPending = ReminderCalculator.sortPendingTodos(host.activePendingTodos())
        val todayTodos = allPending.filter { ReminderCalculator.isTodayTodo(it, nowMs) }
        val today = Instant.ofEpochMilli(nowMs).atZone(ZoneId.systemDefault()).toLocalDate()
        val rows = todayTodos.take(4).map { t ->
            val overdue = t.reminder != null && ReminderCalculator.isFiredOrOverdue(t.reminder, nowMs)
            val urgent = ReminderCalculator.isPastCarryover(t, nowMs) || overdue
            val reminder = t.reminder?.compactTime(today)?.let { time ->
                val mode = ReminderMode.of(true, t.strongAlert)
                TodoWidgetRowItem.Reminder(
                    time = time,
                    description = if (overdue) "${mode.label}，已到期" else mode.label,
                    strong = t.strongAlert,
                )
            }
            TodoWidgetRowItem(title = t.text, isUrgentRed = urgent, reminder = reminder)
        }
        return TodoWidgetSnapshot(
            unlocks = overview.todayUnlocks,
            screenTime = UsageRepository.formatDurationShort(overview.todayScreenMillis),
            todayCount = todayTodos.size,
            rows = rows,
        )
    }
}
