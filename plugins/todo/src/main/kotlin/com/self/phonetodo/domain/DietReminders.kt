package com.self.phonetodo.domain

import com.self.phonetodo.model.*
import java.time.LocalTime
import java.time.ZonedDateTime

internal data class DietContext(
    val trigger: String,
    val type: MealType,
    val recipeId: String? = null,
    val itemIds: Set<String> = emptySet(),
)

internal val DietNotice.linked get() = itemIds.isNotEmpty() || recipeIds.isNotEmpty()

internal fun DietNotice.matches(context: DietContext): Boolean {
    if (!enabled || deletedAt != null || frequency == "manual" || context.trigger !in triggers) return false
    if (frequency == "selected" && context.type.key !in mealTags) return false
    if (!linked) return true
    if (context.trigger == "time") return false
    return context.recipeId in recipeIds || itemIds.any { it in context.itemIds }
}

internal data class DietOccurrence(val notice: DietNotice, val day: String, val type: MealType, val at: Long) {
    val key get() = "$day|${notice.id}|${notice.checkMeal(type)}"
}

internal fun DietGuideData.dietOccurrences(now: ZonedDateTime, context: DietContext? = null): List<DietOccurrence> {
    val date = now.toLocalDate()
    return activeNotices().mapNotNull { notice ->
        val instant = if (context == null) {
            if ("time" !in notice.triggers || !notice.time.matches(dietTimePattern)) return@mapNotNull null
            date.atTime(LocalTime.parse(notice.time)).atZone(now.zone)
        } else now
        val event = context ?: DietContext("time", mealAt(instant.toLocalTime()))
        if (!notice.matches(event)) return@mapNotNull null
        DietOccurrence(notice, date.toString(), event.type, instant.toInstant().toEpochMilli())
    }
}

internal fun DietGuideData.pendingDiet(
    now: ZonedDateTime, context: DietContext? = null, includeFuture: Boolean = false,
): List<DietOccurrence> = dietOccurrences(now, context).filter {
    (includeFuture || it.at <= now.toInstant().toEpochMilli()) && !isConfirmed(it.notice, it.day, it.type)
}

internal fun DietOccurrence.shouldNotify(enabledSince: Long?, delivered: Set<String>): Boolean =
    enabledSince != null && at >= maxOf(enabledSince, notice.updatedAt) && key !in delivered
