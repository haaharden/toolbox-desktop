package com.self.phonetodo

import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.AlarmDelivery
import com.self.phonetodo.domain.ReminderMode
import com.self.phonetodo.domain.SyncMerger
import com.self.phonetodo.domain.actionReminder
import com.self.phonetodo.domain.compactTime
import com.self.phonetodo.domain.scheduleWithFallback
import com.self.phonetodo.model.PlanScope
import com.self.phonetodo.model.Todo
import com.self.phonetodo.model.TodoData
import com.self.phonetodo.reminder.NotificationHelper
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ReminderModeTests {
    @get:Rule val folder = TemporaryFolder()
    private val now = Instant.parse("2035-06-20T11:00:00Z").toEpochMilli()
    private val reminder = requireNotNull(actionReminder("2035-06-20", "12:00", true, now, "UTC"))

    @Test fun compactTimeKeepsTheDayAndUsesTheDisplayedOccurrenceAcrossSurfaces() {
        val today = LocalDate.parse("2035-06-20")
        val utc = ZoneOffset.UTC
        assertEquals("12:00", reminder.compactTime(today, zone = utc))
        assertEquals("今天 12:00", reminder.compactTime(today, includeToday = true, zone = utc))
        assertEquals("昨天 12:00", reminder.compactTime(today.plusDays(1), zone = utc))
        assertEquals("6/20 12:00", reminder.compactTime(today.plusDays(2), zone = utc))
        val delayed = reminder.copy(nextAt = Instant.parse("2035-06-20T16:10:00Z").toEpochMilli())
        assertEquals("明天 00:10", delayed.compactTime(today, zone = ZoneOffset.ofHours(8)))
        assertEquals("11:00", delayed.copy(lastFiredAt = now).compactTime(today, zone = utc))
        assertNull(reminder.copy(nextAt = null, date = "unknown").compactTime(today, zone = utc))
    }

    @Test fun onlyStrongUsesTheSystemAlarmClockAndFailuresFallBackOnce() {
        val calls = mutableListOf<String>()
        fun schedule(strong: Boolean, allowed: Boolean, fail: Set<String> = emptySet()): AlarmDelivery {
            calls.clear()
            fun record(name: String) {
                calls += name
                if (name in fail) throw SecurityException()
            }
            return scheduleWithFallback(strong, allowed, { record("alarm") }, { record("exact") }, { record("approx") })
        }
        assertEquals(AlarmDelivery.EXACT, schedule(false, true))
        assertEquals(listOf("exact"), calls)
        assertEquals(AlarmDelivery.ALARM_CLOCK, schedule(true, true))
        assertEquals(listOf("alarm"), calls)
        assertEquals(AlarmDelivery.APPROXIMATE, schedule(true, false))
        assertEquals(listOf("approx"), calls)
        assertEquals(AlarmDelivery.EXACT, schedule(true, true, setOf("alarm")))
        assertEquals(listOf("alarm", "exact"), calls)
        assertEquals(AlarmDelivery.APPROXIMATE, schedule(true, true, setOf("alarm", "exact")))
        assertEquals(listOf("alarm", "exact", "approx"), calls)
        assertEquals(AlarmDelivery.FAILED, schedule(false, true, setOf("exact", "approx")))
        assertEquals(listOf("exact", "approx"), calls)
    }

    @Test fun assistantRequiresAFutureTimeForAnAlarm() {
        assertNull(actionReminder(null, "", false, now, "UTC"))
        assertEquals(now + 3_600_000L, reminder.nextAt)
        assertEquals(reminder, actionReminder("2035-06-20", "12:00", false, now, "UTC"))
        for (time in listOf("", "24:00", "11:00", "12:61", "10:59", "noon")) {
            assertThrows(IllegalArgumentException::class.java) { actionReminder("2035-06-20", time, true, now, "UTC") }
        }
        assertThrows(IllegalArgumentException::class.java) { actionReminder(null, "12:00", true, now, "UTC") }
    }

    @Test fun modeSurvivesRestartAndCannotRemainArmedWithoutAReminder() {
        val dir = folder.newFolder()
        val repo = TodoRepository(dir)
        val missing = repo.addTodo("No time", strongAlert = true)!!
        assertFalse(missing.strongAlert)
        assertEquals(ReminderMode.OFF, ReminderMode.of(false, true))
        val first = repo.addTodo("First", reminder = reminder, strongAlert = true)!!
        val second = repo.addTodo("Second", reminder = reminder, strongAlert = true)!!
        assertTrue(TodoRepository(dir).data.value.todos.single { it.id == first.id }.strongAlert)
        repo.setTodoPlan(first.id, PlanScope.DAY, "2035-06-22", now)
        assertTrue(repo.data.value.todos.single { it.id == first.id }.strongAlert)
        repo.setTodoPlan(first.id, PlanScope.BACKLOG, null, now)
        repo.batchSetPlan(setOf(second.id), PlanScope.BACKLOG, null)
        for (item in repo.data.value.todos) {
            assertNull(item.reminder)
            assertFalse(item.strongAlert)
        }
        assertTrue(repo.updateTodo(first.copy(reminder = null)))
        assertFalse(repo.data.value.todos.single { it.id == first.id }.strongAlert)
    }

    @Test fun editSyncSnoozeAndDeliveryUseTheCurrentModeWithoutDoubleFiring() {
        val task = Todo("id", "Check", createdAt = now, updatedAt = now, reminder = reminder)
        val ordinary = TodoData(todos = listOf(task))
        val strong = ordinary.copy(todos = listOf(task.copy(strongAlert = true, updatedAt = now + 1)))
        assertEquals(ReminderMode.NORMAL, ReminderMode.of(true, task.strongAlert))
        val merged = SyncMerger.merge(ordinary, strong, now + 2)
        assertEquals(merged, SyncMerger.merge(strong, ordinary, now + 2))
        val repo = TodoRepository(folder.newFolder())
        repo.updateData { merged }
        val at = requireNotNull(reminder.nextAt)
        val fired = requireNotNull(repo.advanceReminderAfterFired(task.id, at, at))
        assertEquals(ReminderMode.ALARM, ReminderMode.of(true, fired.strongAlert))
        assertNull(repo.advanceReminderAfterFired(task.id, at, at))
        repo.snoozeReminder(task.id, 10)
        val snoozed = repo.data.value.todos.single()
        assertTrue(snoozed.strongAlert)
        assertNull(snoozed.reminder?.lastFiredAt)
        assertTrue(NotificationHelper.shouldClearTodoNotification(snoozed))
        repo.updateTodo(snoozed.copy(strongAlert = false), nowMs = at + 10)
        val normal = SyncMerger.merge(repo.data.value, strong, at + 11).todos.single()
        assertFalse(normal.strongAlert)
        assertEquals(snoozed.reminder, normal.reminder)
    }
}
