package com.self.phonetodo.domain

import com.self.phonetodo.model.*
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

internal data class DailyReminder(
    val habitId: String?,
    val title: String,
    val time: String,
    val at: Long,
    val mealType: MealType? = null,
    val strongAlert: Boolean = false,
)

/** A refresh can race a delayed alarm. Keep its wake-up due until a delivery pass runs. */
internal fun nextDailyTrigger(
    reminders: List<DailyReminder>,
    now: Long,
    midnight: Long,
    fireMissed: Boolean,
): Long {
    val next = reminders.asSequence()
        .filter { !fireMissed || it.at > now }
        .minOfOrNull { it.at } ?: midnight
    return next.coerceAtLeast(now).coerceAtMost(midnight)
}

/** Prunes stale day markers and rearms a meal reminder if shifted to a later still-future time today. */
internal fun rearmMeals(
    settings: AppSettings,
    now: java.time.ZonedDateTime,
): AppSettings {
    if (settings.mealRemindedOn.isEmpty()) return settings
    val today = now.toLocalDate().toString()
    val retained = settings.mealRemindedOn.filter { (key, marker) ->
        val mealType = MealType.fromKey(key) ?: return@filter false
        if (marker.substringBefore('@') != today) return@filter false
        val configuredTime = settings.mealReminderTime(mealType) ?: return@filter false
        val stampedTime = marker.substringAfter('@', "")
        val future = runCatching { LocalTime.parse(configuredTime) > now.toLocalTime() }.getOrDefault(false)
        !(stampedTime.isNotEmpty() && future && stampedTime != configuredTime)
    }
    return if (retained == settings.mealRemindedOn) settings
    else settings.copy(mealRemindedOn = retained)
}

internal fun mealDailyReminders(
    meals: MealData,
    settings: AppSettings,
    day: LocalDate,
    zone: ZoneId,
): List<DailyReminder> = buildList {
    val key = day.toString()
    for (mealType in MealType.MAIN_MEALS) {
        val rawTime = settings.mealReminderTime(mealType)?.trim()?.takeIf { it.isNotEmpty() } ?: continue
        val clock = runCatching { LocalTime.parse(rawTime) }.getOrNull() ?: continue
        if (MealEngine.hasRecordedMeal(meals, key, mealType)) continue
        if (settings.mealRemindedOn[mealType.key]?.substringBefore('@') == key) continue
        add(
            DailyReminder(
                habitId = null,
                title = "${mealType.label}拍照提醒",
                time = rawTime,
                at = day.atTime(clock).atZone(zone).toInstant().toEpochMilli(),
                mealType = mealType,
            ),
        )
    }
}

/** A delivery suppresses the rest of its day until a new, still-future time is selected. */
internal fun rearmHabits(
    data: TodoData,
    settings: AppSettings,
    now: java.time.ZonedDateTime,
): AppSettings {
    val today = now.toLocalDate().toString()
    val reminders = data.activeHabits().associateBy { it.id }
    val retained =
        settings.habitRemindedOn.filter { (id, marker) ->
            val time = reminders[id]?.reminderTime
            val future =
                time?.let {
                    runCatching { LocalTime.parse(it) > now.toLocalTime() }.getOrDefault(false)
                } ?: false
            marker.substringBefore('@') == today &&
                !(future && marker.substringAfter('@', "") != time)
        }
    return if (retained == settings.habitRemindedOn) settings
    else settings.copy(habitRemindedOn = retained)
}

// A default is a local scheduling decision. Never write it into the synced LWW register.
internal const val DEFAULT_REFLECTION_TIME = "21:00"

internal fun effectiveReflectionReminderTime(
    journals: JournalData,
    settings: AppSettings = AppSettings(),
): String? =
    if (journals.reflectionReminderUpdatedAt > 0L || journals.reflectionReminderTime != null) {
        journals.reflectionReminderTime
    } else {
        settings.reflectionReminderTime ?: DEFAULT_REFLECTION_TIME
    }

internal fun dailyReminders(
    data: TodoData,
    journals: JournalData,
    settings: AppSettings,
    day: LocalDate,
    zone: ZoneId,
): List<DailyReminder> = buildList {
    val key = day.toString()
    fun reminder(id: String?, title: String, time: String?, strongAlert: Boolean = false) {
        val clock = time?.let { runCatching { LocalTime.parse(it) }.getOrNull() } ?: return
        add(
            DailyReminder(
                habitId = id,
                title = title,
                time = time,
                at = day.atTime(clock).atZone(zone).toInstant().toEpochMilli(),
                strongAlert = strongAlert,
            )
        )
    }
    val todayWeekKey = PlannerEngine.weekKeyOfDay(key)
    val todayMonthKey = key.take(7)
    for (habit in data.activeHabits()) {
        if (
            habit.archived ||
                key in habit.completedDates ||
                settings.habitRemindedOn[habit.id]?.substringBefore('@') == key
        )
            continue
        val scope = habit.scopeKey
        if (scope != null) {
            if (Regex("""^\d{4}-W\d{2}$""").matches(scope)) {
                if (scope != todayWeekKey || PlannerEngine.habitWeeklyCompletedCount(habit, todayWeekKey) > 0) continue
            } else if (Regex("""^\d{4}-\d{2}$""").matches(scope)) {
                if (scope != todayMonthKey || PlannerEngine.isHabitCompletedInMonth(habit, todayMonthKey)) continue
            }
        }
        val effectiveSection = habit.section ?: if (habit.frequencyKind == HabitFrequencyKind.MONTHLY) "month" else "habit"
        if (effectiveSection == "week" && PlannerEngine.habitWeeklyCompletedCount(habit, todayWeekKey) > 0) continue
        val due =
            when (habit.frequencyKind) {
                HabitFrequencyKind.DAILY -> true
                HabitFrequencyKind.WEEKDAYS -> PlannerEngine.isHabitScheduledOnDay(habit, key)
                HabitFrequencyKind.WEEKLY_COUNT ->
                    PlannerEngine.habitWeeklyCompletedCount(
                        habit,
                        todayWeekKey,
                    ) < habit.weeklyTarget.coerceAtLeast(1)
                HabitFrequencyKind.MONTHLY ->
                    PlannerEngine.isHabitScheduledOnDay(habit, key) &&
                        !PlannerEngine.isHabitCompletedInMonth(habit, todayMonthKey)
            }
        if (due) reminder(habit.id, habit.name, habit.reminderTime, habit.strongAlert)
    }
    if (settings.reflectionRemindedOn != key && reflectionPending(journals, key)) {
        reminder(null, "今晚反思", effectiveReflectionReminderTime(journals, settings))
    }
}

internal fun reflectionPending(journals: JournalData, key: String): Boolean {
    val activeTopics = journals.reflectionTopics.filter { !it.archived && it.deletedAt == null }
    val todayEntries = journals.activeEntries().filter { it.dateKey == key && it.content.isNotBlank() }
    return if (activeTopics.isEmpty()) {
        todayEntries.isEmpty()
    } else {
        val completed = todayEntries.mapNotNull { it.topicId }.toSet()
        activeTopics.any { it.id !in completed }
    }
}
