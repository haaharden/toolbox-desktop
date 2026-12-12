package com.self.phonetodo.widget

import com.self.phonetodo.data.UsageRepository
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.model.PhoneTodoRuntimeHost
import com.self.toolbox.pluginapi.TodoWidgetRowItem
import com.self.toolbox.pluginapi.TodoWidgetSnapshot
import com.self.toolbox.pluginapi.TodoWidgetSnapshotProvider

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
        val rows = todayTodos.take(4).map { t ->
            val urgent = ReminderCalculator.isPastCarryover(t, nowMs) ||
                (t.reminder != null && ReminderCalculator.isFiredOrOverdue(t.reminder, nowMs))
            val title = if (t.strongAlert && t.reminder != null) "【闹钟】${t.text}" else t.text
            TodoWidgetRowItem(title = title, isUrgentRed = urgent)
        }
        return TodoWidgetSnapshot(
            unlocks = overview.todayUnlocks,
            screenTime = UsageRepository.formatDurationShort(overview.todayScreenMillis),
            todayCount = todayTodos.size,
            rows = rows,
        )
    }
}
