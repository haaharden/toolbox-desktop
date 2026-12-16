package com.self.phonetodo.reminder

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.self.phonetodo.permission.XiaomiPermissionHelper
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.AlarmDelivery
import com.self.phonetodo.domain.scheduleWithFallback
import com.self.phonetodo.model.PhoneTodoComponentNames
import com.self.phonetodo.model.Todo
import com.self.phonetodo.model.TodoData
import com.self.toolbox.pluginapi.HostComponentBridge

/**
 * Reserve the system alarm clock for explicit strong reminders. Ordinary notifications
 * use exact wakeups when available without appearing as the phone's next alarm.
 *
 * Lock discipline: [scheduleLock] only guards AlarmManager updates and NEVER wraps
 * callbacks into [TodoRepository], eliminating AB-BA deadlock risk.
 */
class ReminderScheduler(
    private val context: Context,
    private val todoRepository: TodoRepository,
    private val journals: com.self.phonetodo.data.JournalRepository,
    private val settings: com.self.phonetodo.data.SettingsRepository,
    private val meals: com.self.phonetodo.data.MealRepository? = null,
    private val isActive: () -> Boolean,
) {
    private val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    private val scheduleLock = Any()

    private fun visible() = com.self.phonetodo.domain.TodoVisibility(
        todoRepository.data.value, settings.settings.value,
    ).visible

    fun syncAll(fireMissed: Boolean = false) {
        val now = System.currentTimeMillis()
        val missed = synchronized(scheduleLock) {
            if (!isActive()) return
            scheduleDaily(now, fireMissed)
            val data = todoRepository.data.value
            val activePending = data.activeTodos().filter { !it.done && it.reminder?.nextAt != null }
            val activeIdSet = activePending.map { it.id }.toSet()
            val prefs = context.getSharedPreferences("todo-alarms", Context.MODE_PRIVATE)
            val previous = prefs.getStringSet("ids", emptySet()).orEmpty()
            (previous - activeIdSet).forEach(::cancelAlarm)
            if (previous != activeIdSet) prefs.edit().putStringSet("ids", activeIdSet).apply()

            // Cancel alarms for ALL inactive/completed/deleted/reminder-cleared todos (survives process restarts!)
            for (todo in data.todos) {
                if (todo.id !in activeIdSet) {
                    cancelAlarm(todo.id)
                }
            }

            val collected = mutableListOf<Pair<Todo, Long>>()
            for (todo in activePending) {
                val nextAt = todo.reminder?.nextAt ?: continue
                if (nextAt <= now) {
                    // Repository edits must not cancel a delayed alarm before Android delivers it.
                    if (fireMissed) {
                        cancelAlarm(todo.id)
                        collected += todo to nextAt
                    }
                    continue
                }
                scheduleTodo(todo.id, nextAt, todo.strongAlert)
            }
            collected
        }

        // Dismiss already-posted notifications for completed, recurring-advanced, deleted, snoozed, or rescheduled todos
        val current = todoRepository.data.value
        val hidden = com.self.phonetodo.domain.TodoVisibility(current, settings.settings.value)
        NotificationHelper.cancelStaleReminderNotifications(context, current, hidden.todos)
        for (id in hidden.habits) NotificationHelper.cancelReminderNotification(context, requestCodeFor("habit:$id"))
        if (settings.settings.value.tasksFolded) {
            NotificationHelper.cancelReminderNotification(context, DAILY_REQ_CODE)
            for (meal in com.self.phonetodo.model.MealType.MAIN_MEALS) NotificationHelper.cancelMealReminderNotification(context, meal)
        }

        // Fire missed reminders and write back strictly OUTSIDE scheduleLock
        for ((todo, nextAt) in missed) {
            if (!isActive()) return
            val fired = todoRepository.advanceReminderAfterFired(todo.id, nextAt, now) ?: continue
            if (!isActive()) return
            if (visible().todos.none { it.id == todo.id }) continue
            val delayMs = (now - nextAt).coerceAtLeast(0L)
            NotificationHelper.showTodoReminder(
                context = context,
                todo = fired,
                delayMs = delayMs,
            )
        }
    }

    fun hasDueDaily(now: Long): Boolean {
        val zone = java.time.ZoneId.systemDefault()
        val date = java.time.Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val state = settings.settings.value
        val habitAndReflection = com.self.phonetodo.domain.dailyReminders(visible(), journals.data.value, state, date, zone)
        val mealItems = com.self.phonetodo.domain.mealDailyReminders(meals?.data?.value ?: com.self.phonetodo.model.MealData(), state, date, zone)
        return (habitAndReflection + mealItems).any { it.at <= now }
    }

    private fun scheduleDaily(now: Long, fireMissed: Boolean) {
        val zone = java.time.ZoneId.systemDefault()
        val zdt = java.time.Instant.ofEpochMilli(now).atZone(zone)
        val day = zdt.toLocalDate()
        val state = settings.update { current ->
            val afterHabits = com.self.phonetodo.domain.rearmHabits(todoRepository.data.value, current, zdt)
            com.self.phonetodo.domain.rearmMeals(afterHabits, zdt)
        }
        val mealData = meals?.data?.value ?: com.self.phonetodo.model.MealData()
        val habitAndReflectionDue = com.self.phonetodo.domain.dailyReminders(visible(), journals.data.value, state, day, zone)
        val mealDue = com.self.phonetodo.domain.mealDailyReminders(mealData, state, day, zone)
        val due = habitAndReflectionDue + mealDue
        val bridge = HostComponentBridge.getOrNull() ?: return
        val alarm = PendingIntent.getBroadcast(context, DAILY_REQ_CODE, bridge.reminderReceiverIntent(context, ReminderIntentConstants.ACTION_DAILY),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val reflectionTime = com.self.phonetodo.domain.effectiveReflectionReminderTime(journals.data.value, state)
        val dailyEnabled = reflectionTime != null ||
            state.focusTracker.runningStartedAt != null ||
            state.focusTracker.todaySeconds > 0 ||
            state.hasAnyMealReminder() ||
            todoRepository.data.value.activeHabits().any { !it.archived && it.reminderTime != null }
        if (!dailyEnabled) { alarmManager.cancel(alarm); return }
        if (fireMissed) for (item in due.filter { it.at <= now }) {
            val mealType = item.mealType
            if (mealType != null) {
                val posted = NotificationHelper.showMealReminderNotification(context, mealType)
                if (posted) {
                    settings.update { current ->
                        current.copy(mealRemindedOn = current.mealRemindedOn + (mealType.key to day.toString()))
                    }
                }
                continue
            }
            val habit = item.habitId
            val posted = NotificationHelper.showMemoTidyNotification(
                context,
                if (habit == null) "今晚反思" else "周期计划提醒",
                if (habit == null) "记录今天的反思" else item.title,
                if (habit == null) DAILY_REQ_CODE else requestCodeFor("habit:$habit"),
                if (habit == null) "reflections" else "plans",
            )
            if (posted) {
                settings.update { current ->
                    if (habit == null) {
                        current.copy(reflectionRemindedOn = day.toString())
                    } else {
                        current.copy(habitRemindedOn = current.habitRemindedOn + (habit to (day.toString() + "@" + item.time)))
                    }
                }
            }
        }
        val midnight = day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val next = minOf(midnight, due.filter { it.at > now }.minOfOrNull { it.at } ?: midnight)
        scheduleTrigger(next, null, alarm)
    }

    fun cancelAll() = synchronized(scheduleLock) {
        val prefs = context.getSharedPreferences("todo-alarms", Context.MODE_PRIVATE)
        val bridge = HostComponentBridge.getOrNull() ?: return@synchronized
        cancelOwnedAlarms(prefs.getStringSet("ids", emptySet()).orEmpty(), todoRepository.data.value, ::cancelAlarm) { code, action ->
            PendingIntent.getBroadcast(context, code, bridge.reminderReceiverIntent(context, action), PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)?.let {
                alarmManager.cancel(it)
                it.cancel()
            }
        }
        prefs.edit().remove("ids").apply()
    }

    /** Schedules a real AlarmManager wake-up in [delaySeconds] so the user can lock the screen and test HyperOS delivery. */
    internal fun scheduleDelayedTestStrongAlert(delaySeconds: Long = 15L): AlarmDelivery {
        val bridge = HostComponentBridge.getOrNull() ?: return AlarmDelivery.FAILED
        if (!isActive()) return AlarmDelivery.FAILED
        val triggerAtMs = System.currentTimeMillis() + delaySeconds.coerceAtLeast(3L) * 1_000L
        val fireIntent = PendingIntent.getBroadcast(
            context,
            TEST_STRONG_ALERT_REQ_CODE,
            bridge.reminderReceiverIntent(context, ReminderIntentConstants.ACTION_TEST_STRONG_ALERT),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val showIntent = PendingIntent.getActivity(
            context,
            TEST_STRONG_ALERT_REQ_CODE + 1,
            Intent().apply {
                setClassName(context.packageName, PhoneTodoComponentNames.MAIN_ACTIVITY)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return synchronized(scheduleLock) {
            if (isActive()) scheduleTrigger(triggerAtMs, showIntent, fireIntent) else AlarmDelivery.FAILED
        }
    }

    private fun alarmIntentUri(todoId: String): Uri =
        Uri.parse("toolbox-todo://alarm/${Uri.encode(todoId)}")

    private fun scheduleTodo(todoId: String, triggerAtMs: Long, strong: Boolean) {
        val bridge = HostComponentBridge.getOrNull() ?: return
        val fireIntent = PendingIntent.getBroadcast(
            context,
            requestCodeFor(todoId),
            bridge.reminderReceiverIntent(context, ReminderIntentConstants.ACTION_FIRE_REMINDER).apply {
                data = alarmIntentUri(todoId)
                putExtra(ReminderIntentConstants.EXTRA_TODO_ID, todoId)
                putExtra(ReminderIntentConstants.EXTRA_FIRED_AT, triggerAtMs)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val showIntent = if (!strong) null else PendingIntent.getActivity(
            context,
            requestCodeFor(todoId) + 1,
            Intent().apply {
                setClassName(context.packageName, PhoneTodoComponentNames.MAIN_ACTIVITY)
                data = alarmIntentUri(todoId)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(PhoneTodoComponentNames.EXTRA_TODO_ID, todoId)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        scheduleTrigger(triggerAtMs, showIntent, fireIntent)
    }

    private fun scheduleTrigger(triggerAtMs: Long, showIntent: PendingIntent?, fireIntent: PendingIntent) =
        scheduleWithFallback(
            strong = showIntent != null,
            canExact = XiaomiPermissionHelper.hasExactAlarmPermission(context),
            alarmClock = { alarmManager.setAlarmClock(AlarmManager.AlarmClockInfo(triggerAtMs, requireNotNull(showIntent)), fireIntent) },
            exact = { alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, fireIntent) },
            approximate = { alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, fireIntent) },
        )

    fun cancelAlarm(todoId: String) {
        val bridge = HostComponentBridge.getOrNull() ?: return
        val intents = listOf(
            bridge.reminderReceiverIntent(context, ReminderIntentConstants.ACTION_FIRE_REMINDER).apply {
                data = alarmIntentUri(todoId)
            },
            bridge.reminderReceiverIntent(context, ReminderIntentConstants.ACTION_FIRE_REMINDER),
        )
        for (intent in intents) {
            val pi = PendingIntent.getBroadcast(
                context,
                requestCodeFor(todoId),
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            )
            if (pi != null) {
                alarmManager.cancel(pi)
                pi.cancel()
            }
        }
    }

    private fun requestCodeFor(todoId: String): Int = (todoId.hashCode() and 0x0FFFFFFF) + 10_000

    companion object {
        internal fun cancelOwnedAlarms(persisted: Set<String>, data: TodoData, cancelTodo: (String) -> Unit, cancelBroadcast: (Int, String) -> Unit) {
            (persisted + data.todos.map { it.id }).forEach(cancelTodo)
            cancelBroadcast(TEST_STRONG_ALERT_REQ_CODE, ReminderIntentConstants.ACTION_TEST_STRONG_ALERT)
            cancelBroadcast(DAILY_REQ_CODE, ReminderIntentConstants.ACTION_DAILY)
        }

        private const val DAILY_REQ_CODE = 9993
        private const val TEST_STRONG_ALERT_REQ_CODE = 9_991
    }
}
