package com.self.phonetodo.domain

import com.self.phonetodo.model.Reminder
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val clock = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)

/** Display the actual occurrence, including a snooze, in the device's local time. */
internal fun Reminder.compactTime(
    today: LocalDate,
    includeToday: Boolean = false,
    zone: ZoneId = ZoneId.systemDefault(),
): String? {
    val epoch = ReminderCalculator.displayEpochMsOrNull(this) ?: return null
    val local = Instant.ofEpochMilli(epoch).atZone(zone)
    val time = local.format(clock)
    val prefix = when (val date = local.toLocalDate()) {
        today -> if (includeToday) "今天" else return time
        today.plusDays(1) -> "明天"
        today.minusDays(1) -> "昨天"
        else -> "${date.monthValue}/${date.dayOfMonth}"
    }
    return "$prefix $time"
}
