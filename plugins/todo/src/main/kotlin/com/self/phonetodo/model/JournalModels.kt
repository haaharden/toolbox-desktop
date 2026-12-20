package com.self.phonetodo.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

const val JOURNAL_DATA_VERSION = 1

/**
 * Optional lightweight mood/state tag for self-reflection entries.
 */
@Serializable
enum class JournalMood(val label: String) {
    @SerialName("fulfilled") FULFILLED("充实"),
    @SerialName("calm") CALM("平静"),
    @SerialName("happy") HAPPY("开心"),
    @SerialName("tired") TIRED("疲惫"),
    @SerialName("lost") LOST("迷茫"),
}

/**
 * A time-anchored reflection/journal entry ("日记").
 * Anti-anxiety design: only written days exist; title and mood are completely optional.
 */
@Serializable
data class JournalEntry(
    val id: String,
    /** Local date key in "YYYY-MM-DD" format; editable for backfilling yesterday or earlier. */
    val dateKey: String,
    /** Optional short headline / one-line summary. */
    val title: String = "",
    /** Long-form reflection body. */
    val content: String = "",
    /** Optional state tag; null means none selected. */
    val mood: JournalMood? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = createdAt,
    val deletedAt: Long? = null,
    @Serializable(with = JournalEnergyLevelSerializer::class)
    val energyLevel: Int? = null,
    val tomorrowOneThing: String = "",
    val topicId: String? = null,
)

private object JournalEnergyLevelSerializer : NullableIntegralIntSerializer() {
    override fun normalize(value: Long): Int = value.coerceIn(1L, 5L).toInt()
}

private object BreathSeveritySerializer : NullableIntegralIntSerializer() {
    override fun normalize(value: Long): Int = value.coerceIn(0L, 4L).toInt()
}

private object AerobicMinutesSerializer : NullableIntegralIntSerializer() {
    override fun normalize(value: Long): Int = value.coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
}

private object AnaerobicMinutesSerializer : NullableIntegralIntSerializer() {
    override fun normalize(value: Long): Int = value.coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
}

enum class BreathSeverityLevel(val value: Int, val label: String) {
    NONE(0, "无"),
    MILD(1, "轻微"),
    MODERATE(2, "中等"),
    SEVERE(3, "严重"),
    VERY_SEVERE(4, "非常严重"),
    ;

    companion object {
        fun fromValue(value: Int?): BreathSeverityLevel? = entries.firstOrNull { it.value == value }
    }
}

fun dailyCheckinId(dateKey: String): String = "daily-checkin:$dateKey"

@Serializable
data class DailyReflectionCheckin(
    val id: String,
    val dateKey: String,
    @Serializable(with = BreathSeveritySerializer::class)
    val breathSeverity: Int? = null,
    @Serializable(with = AerobicMinutesSerializer::class)
    val aerobicMinutes: Int? = null,
    @Serializable(with = AnaerobicMinutesSerializer::class)
    val anaerobicMinutes: Int? = null,
    val exerciseItems: String = "",
    val strengthDone: Boolean? = null,
    val completedAt: Long? = null,
    val createdAt: Long = 0L,
    val updatedAt: Long = createdAt,
    val deletedAt: Long? = null,
) {
    fun effectiveTimestamp(): Long = maxOf(createdAt, updatedAt, completedAt ?: 0L, deletedAt ?: 0L)
}

@Serializable
data class ReflectionTopic(
    val id: String,
    val name: String,
    val prompt: String = "",
    val points: Int = 0,
    val order: Int = 0,
    val archived: Boolean = false,
    val createdAt: Long = 0,
    val updatedAt: Long = createdAt,
    val deletedAt: Long? = null,
)

@Serializable
data class JournalData(
    val version: Int = JOURNAL_DATA_VERSION,
    val entries: List<JournalEntry> = emptyList(),
    val reflectionTopics: List<ReflectionTopic> = emptyList(),
    val dailyCheckins: List<DailyReflectionCheckin> = emptyList(),
    /** Daily reflection reminder clock "HH:mm" or null; synced via LWW across devices. */
    val reflectionReminderTime: String? = null,
    val reflectionReminderUpdatedAt: Long = 0L,
) {
    fun activeEntries(): List<JournalEntry> = entries.filter { it.deletedAt == null }

    fun activeDailyCheckins(): List<DailyReflectionCheckin> = dailyCheckins.filter { it.deletedAt == null }

    fun activeDailyCheckin(dateKey: String): DailyReflectionCheckin? =
        dailyCheckins
            .filter { it.deletedAt == null && it.dateKey == dateKey }
            .maxByOrNull { it.effectiveTimestamp() }
}
