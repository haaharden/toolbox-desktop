package com.self.phonetodo.domain

import com.self.phonetodo.model.*
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId

internal fun personalAmount(input: String, old: String? = null): String {
    if (input == old) return input
    val trimmed = input.trim()
    return if (Regex("[0-9]+(?:\\.[0-9]+)?").matches(trimmed)) trimmed + "克" else trimmed
}

internal data class MealSlot(val type: MealType, val day: String, val at: Long, val end: Long) {
    val key get() = "$day/${type.key}/$at"
}

/** The next meal boundary closes the previous slot even if its reminder is turned off. */
internal fun mealSlot(settings: AppSettings, now: Long, zone: ZoneId = ZoneId.systemDefault()): MealSlot? {
    val date = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val times = MealType.MAIN_MEALS.mapNotNull { type ->
        val clock = settings.mealReminderTime(type) ?: type.defaultTime
        val time = runCatching { LocalTime.parse(clock) }.getOrNull() ?: return@mapNotNull null
        type to date.atTime(time).atZone(zone).toInstant().toEpochMilli()
    }
    val (type, at) = times.filter { it.second <= now && settings.mealReminderTime(it.first) != null }
        .maxByOrNull { it.second } ?: return null
    val end = times.map { it.second }.filter { it > at }.minOrNull()
        ?: date.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
    return if (now < end) MealSlot(type, date.toString(), at, end) else null
}

internal fun MealData.textCards(day: String, type: MealType) =
    recordsForDate(day).filter { it.mealType == type.key && it.isTextCard() }

internal data class MealRequest(val slot: MealSlot, val cards: List<MealRecord>, val notes: List<String>) {
    val action get() = when (cards.size) {
        0 -> "拍照记录"
        1 -> "补拍到原记录"
        else -> "选择记录补拍"
    }
}

internal fun pendingMeal(
    settings: AppSettings, meals: MealData, guide: DietGuideData, now: Long,
    automatic: Boolean = true, zone: ZoneId = ZoneId.systemDefault(),
): MealRequest? {
    val slot = mealSlot(settings, now, zone) ?: return null
    if (MealEngine.hasRecordedMeal(meals, slot.day, slot.type)) return null
    if (settings.mealSkippedOn[slot.type.key] == slot.day || automatic && settings.mealCardsShown[slot.type.key] == slot.day) return null
    return MealRequest(slot, meals.textCards(slot.day, slot.type), guide.activeNotices().map { it.text })
}
