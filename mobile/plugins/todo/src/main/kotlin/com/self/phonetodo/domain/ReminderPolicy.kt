package com.self.phonetodo.domain

import com.self.phonetodo.model.Reminder
import java.time.LocalDate

/** A missing reminder always wins over a stale flag from another device. */
internal enum class ReminderMode(val label: String) {
    OFF("不提醒"), NORMAL("普通提醒"), ALARM("闹钟强提醒");

    companion object {
        fun of(enabled: Boolean, strong: Boolean) = when {
            !enabled -> OFF
            strong -> ALARM
            else -> NORMAL
        }
    }
}

internal enum class AlarmDelivery { ALARM_CLOCK, EXACT, APPROXIMATE, FAILED }

// Permission can change between the capability check and the binder call.
internal fun scheduleWithFallback(
    strong: Boolean,
    canExact: Boolean,
    alarmClock: () -> Unit,
    exact: () -> Unit,
    approximate: () -> Unit,
): AlarmDelivery {
    fun attempt(schedule: () -> Unit) = try {
        schedule()
        true
    } catch (_: RuntimeException) {
        false
    }
    return when {
        canExact && strong && attempt(alarmClock) -> AlarmDelivery.ALARM_CLOCK
        canExact && attempt(exact) -> AlarmDelivery.EXACT
        attempt(approximate) -> AlarmDelivery.APPROXIMATE
        else -> AlarmDelivery.FAILED
    }
}

/** Assistant actions must not report success for invalid or expired reminder requests. */
internal fun actionReminder(
    day: String?, time: String, strong: Boolean, nowMs: Long, zone: String = ReminderCalculator.systemTimeZone(),
): Reminder? {
    if (time.isBlank()) {
        require(!strong) { "闹钟强提醒需要指定提醒时间" }
        return null
    }
    require(day != null) { "请先为提醒指定执行日期" }
    require(Regex("(?:[01]\\d|2[0-3]):[0-5]\\d").matches(time)) { "请使用 24 小时制 HH:mm 指定提醒时间" }
    val reminder = ReminderCalculator.buildReminder(
        LocalDate.parse(day), time.take(2).toInt(), time.takeLast(2).toInt(), zone, nowMs = nowMs,
    )
    require(reminder.nextAt != null && reminder.nextAt > nowMs) { "提醒时间已过，请选择未来的时间" }
    return reminder
}
