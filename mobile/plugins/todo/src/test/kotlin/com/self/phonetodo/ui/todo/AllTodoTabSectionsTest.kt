package com.self.phonetodo.ui.todo

import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.model.PlanScope
import com.self.phonetodo.model.Todo
import org.junit.Assert.assertEquals
import org.junit.Test

class AllTodoTabSectionsTest {

    private val today = "2026-12-18"

    private fun todo(id: String, scope: PlanScope?, target: String?, done: Boolean = false) = Todo(
        id = id,
        text = id,
        planScope = scope,
        planTarget = target,
        done = done,
        createdAt = 1000L,
        updatedAt = 1000L,
    )

    @Test
    fun allPendingTabIncludesTodayOverdueFutureAndUnscheduledInExpectedSections() {
        val overdue = todo("overdue", PlanScope.DAY, "2026-12-16")
        val todayTask = todo("today", PlanScope.DAY, "2026-12-18")
        val tomorrowTask = todo("tomorrow", PlanScope.DAY, "2026-12-19")
        val weekTask = todo("week", PlanScope.DAY, "2026-12-22")
        val monthTask = todo("month", PlanScope.DAY, "2026-12-29")
        val furtherTask = todo("further", PlanScope.DAY, "2027-01-10")
        val unscheduled = todo("unscheduled", PlanScope.BACKLOG, null)

        val pending = listOf(furtherTask, unscheduled, weekTask, todayTask, overdue, monthTask, tomorrowTask)
        val byId = pending.associateBy { it.id }

        val sections = groupAllPendingTodoSections(pending, today, byId)
        val labels = sections.map { it.first }

        assertEquals(
            listOf(
                "往日",
                "今天 · 12月18日",
                "明天 · 12月19日",
                "近七日",
                "本月",
                "更远 · 2027-01",
                "未定日期",
            ),
            labels,
        )
        assertEquals(7, sections.sumOf { it.second.size })
        assertEquals(listOf("today"), sections.first { it.first == "今天 · 12月18日" }.second.map { it.id })

        // Verify PlannerEngine.todoRangeIndex keeps its original 0/1/2 semantics intact.
        assertEquals(0, PlannerEngine.todoRangeIndex(overdue, today, byId))
        assertEquals(0, PlannerEngine.todoRangeIndex(todayTask, today, byId))
        assertEquals(1, PlannerEngine.todoRangeIndex(tomorrowTask, today, byId))
        assertEquals(2, PlannerEngine.todoRangeIndex(monthTask, today, byId))
        assertEquals(2, PlannerEngine.todoRangeIndex(unscheduled, today, byId))
    }
}
