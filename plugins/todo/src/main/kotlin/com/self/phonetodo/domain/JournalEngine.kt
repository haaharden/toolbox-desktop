package com.self.phonetodo.domain

import com.self.phonetodo.model.DailyReflectionCheckin
import com.self.phonetodo.model.FitnessExerciseType
import com.self.phonetodo.model.FitnessGoalSettings
import com.self.phonetodo.model.ReflectionTopic
import com.self.phonetodo.model.JournalData
import com.self.phonetodo.model.JournalEntry
import com.self.phonetodo.model.JournalMood
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter

enum class JournalTemplate(val label: String, val body: String, val cursorOffsetInBody: Int) {
    DAILY_REFLECTION(
        label = "日小结",
        body = "【今天做得好的】\n\n\n【卡住或消耗精力的】\n\n\n【接下来想微调的】\n",
        cursorOffsetInBody = "【今天做得好的】\n".length,
    ),
    STAGE_REVIEW(
        label = "阶段复盘",
        body = "【近期状态】\n\n\n【关键收获】\n\n\n【下一步重心】\n",
        cursorOffsetInBody = "【近期状态】\n".length,
    ),
}

data class JournalMonthGroup(
    val monthKey: String,
    val headerLabel: String,
    val entries: List<JournalEntry>,
)

data class WeeklyExerciseProgress(
    val weekKey: String,
    val weekStartDay: String,
    val weekEndDay: String,
    val aerobicMinutes: Int,
    val aerobicTargetMinutes: Int = AEROBIC_TARGET_MINUTES,
    val aerobicIdealMinutes: Int = AEROBIC_IDEAL_MINUTES,
    val strengthSessions: Int,
    val strengthTargetSessions: Int = STRENGTH_TARGET_SESSIONS,
    val strengthIdealSessions: Int = STRENGTH_IDEAL_SESSIONS,
    val exerciseType: FitnessExerciseType = FitnessExerciseType.BOTH,
    val goalVersion: Int = 1,
    /** Unified weekly movement total. Legacy aerobic/strength fields remain for sync compatibility. */
    val totalMinutes: Int = aerobicMinutes,
) {
    val effectiveAerobicMinutes: Int
        get() = if (exerciseType == FitnessExerciseType.AEROBIC && strengthTargetSessions == 0) totalMinutes else aerobicMinutes
    val aerobicRemainingToTarget: Int get() = (aerobicTargetMinutes - effectiveAerobicMinutes).coerceAtLeast(0)
    val aerobicRemainingToIdeal: Int get() = (aerobicIdealMinutes - effectiveAerobicMinutes).coerceAtLeast(0)
    val aerobicTargetMet: Boolean get() = aerobicTargetMinutes > 0 && effectiveAerobicMinutes >= aerobicTargetMinutes
    val aerobicIdealMet: Boolean get() = aerobicIdealMinutes > 0 && effectiveAerobicMinutes >= aerobicIdealMinutes

    val strengthRemainingToTarget: Int get() = (strengthTargetSessions - strengthSessions).coerceAtLeast(0)
    val strengthRemainingToIdeal: Int get() = (strengthIdealSessions - strengthSessions).coerceAtLeast(0)
    val strengthTargetMet: Boolean get() = strengthTargetSessions > 0 && strengthSessions >= strengthTargetSessions
    val strengthIdealMet: Boolean get() = strengthIdealSessions > 0 && strengthSessions >= strengthIdealSessions

    val bothTargetsMet: Boolean get() = aerobicTargetMet && strengthTargetMet
    val bothIdealsMet: Boolean get() = aerobicIdealMet && strengthIdealMet

    val tracksAerobic: Boolean get() = exerciseType != FitnessExerciseType.STRENGTH
    val tracksStrength: Boolean get() = exerciseType != FitnessExerciseType.AEROBIC

    val goalMet: Boolean get() = when (exerciseType) {
        FitnessExerciseType.AEROBIC -> aerobicTargetMet
        FitnessExerciseType.STRENGTH -> strengthTargetMet
        FitnessExerciseType.BOTH -> bothTargetsMet
    }

    val idealMet: Boolean get() = when (exerciseType) {
        FitnessExerciseType.AEROBIC -> aerobicIdealMet
        FitnessExerciseType.STRENGTH -> strengthIdealMet
        FitnessExerciseType.BOTH -> bothIdealsMet
    }

    companion object {
        const val AEROBIC_TARGET_MINUTES = 150
        const val AEROBIC_IDEAL_MINUTES = 180
        const val STRENGTH_TARGET_SESSIONS = 2
        const val STRENGTH_IDEAL_SESSIONS = 3
    }
}

data class DailyCheckinDraftOverride(
    val dateKey: String,
    val aerobicMinutes: Int?,
    val strengthDone: Boolean?,
    val anaerobicMinutes: Int? = null,
)

/**
 * Pure domain helpers and LWW tombstone merge engine for Journal ("日记").
 */
object JournalEngine {

    const val TOMBSTONE_TTL_MS = SyncMerger.TOMBSTONE_TTL_MS
    private val recordOrder = syncRecordOrder(JournalEntry.serializer(), JournalEntry::deletedAt) {
        maxOf(it.createdAt, it.updatedAt, it.deletedAt ?: 0L)
    }
    private val checkinRecordOrder = syncRecordOrder(
        DailyReflectionCheckin.serializer(),
        DailyReflectionCheckin::deletedAt,
    ) {
        maxOf(it.createdAt, it.updatedAt, it.completedAt ?: 0L, it.deletedAt ?: 0L)
    }

    private val DAY_KEY_REGEX = Regex("""^\d{4}-\d{2}-\d{2}$""")
    private val DAY_FMT = DateTimeFormatter.ISO_LOCAL_DATE

    fun normalizeDateKey(raw: String, fallbackDayKey: String): String {
        val clean = raw.trim()
        if (!DAY_KEY_REGEX.matches(clean)) return fallbackDayKey
        return runCatching { LocalDate.parse(clean, DAY_FMT).format(DAY_FMT) }
            .getOrDefault(fallbackDayKey)
    }

    fun shiftDateKey(dateKey: String, deltaDays: Long): String {
        val parsed = runCatching { LocalDate.parse(dateKey, DAY_FMT) }.getOrNull() ?: LocalDate.now()
        return parsed.plusDays(deltaDays).format(DAY_FMT)
    }

    /** Newest date first; within the same date, newest entry first. */
    fun sortEntries(entries: List<JournalEntry>): List<JournalEntry> =
        entries.sortedWith(
            compareByDescending<JournalEntry> { it.dateKey }
                .thenByDescending { it.createdAt }
                .thenByDescending { it.updatedAt }
                .thenBy { it.id },
        )

    /** Groups entries by month ("YYYY-MM") preserving reverse chronological order. */
    fun groupByMonth(entries: List<JournalEntry>): List<JournalMonthGroup> {
        val sorted = sortEntries(entries)
        val grouped = LinkedHashMap<String, MutableList<JournalEntry>>()
        for (entry in sorted) {
            val monthKey = if (entry.dateKey.length >= 7) entry.dateKey.substring(0, 7) else "other"
            grouped.getOrPut(monthKey) { mutableListOf() }.add(entry)
        }
        return grouped.map { (monthKey, items) ->
            JournalMonthGroup(
                monthKey = monthKey,
                headerLabel = formatMonthHeader(monthKey),
                entries = items,
            )
        }
    }

    fun formatMonthHeader(monthKey: String): String {
        val parts = monthKey.split("-")
        if (parts.size == 2) {
            val year = parts[0].toIntOrNull()
            val month = parts[1].toIntOrNull()
            if (year != null && month != null) {
                return "${year}年${month}月"
            }
        }
        return monthKey
    }

    /** Formats a calm date badge like "12月1日 周二 · 今天" or "11月24日 周二". */
    fun formatDateBadge(dateKey: String, todayKey: String): String {
        val date = runCatching { LocalDate.parse(dateKey, DAY_FMT) }.getOrNull() ?: return dateKey
        val today = runCatching { LocalDate.parse(todayKey, DAY_FMT) }.getOrNull()
        val weekday = when (date.dayOfWeek) {
            DayOfWeek.MONDAY -> "周一"
            DayOfWeek.TUESDAY -> "周二"
            DayOfWeek.WEDNESDAY -> "周三"
            DayOfWeek.THURSDAY -> "周四"
            DayOfWeek.FRIDAY -> "周五"
            DayOfWeek.SATURDAY -> "周六"
            DayOfWeek.SUNDAY -> "周日"
        }
        val base = if (today != null && date.year != today.year) {
            "${date.year}年${date.monthValue}月${date.dayOfMonth}日 $weekday"
        } else {
            "${date.monthValue}月${date.dayOfMonth}日 $weekday"
        }
        val relativeSuffix = when {
            today == null -> ""
            date == today -> " · 今天"
            date == today.minusDays(1) -> " · 昨天"
            date == today.minusDays(2) -> " · 前天"
            else -> ""
        }
        return base + relativeSuffix
    }

    /** Compacts reflection text for a clean 2-line collapsed preview. */
    fun previewText(content: String): String =
        content.lineSequence()
            .map { it.trim().replace(Regex("""\s+"""), " ") }
            .filter { it.isNotEmpty() }
            .take(3)
            .joinToString("  ")

    /** Joins non-empty lines of a reflection topic prompt horizontally with " · " for display. */
    fun formatPromptInline(prompt: String): String =
        prompt.lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .joinToString(" · ")

    data class StructuredReflection(
        val sections: Map<String, String>,
        val extraOrder: List<String>,
        val freeText: String,
    )

    private val HEADING_REGEX = Regex("""^###\s+(.+?)\s*$""")
    private val SENTENCE_PUNCT = Regex("""[？?。！!]""")

    fun parseReflectionSubTopics(prompt: String): List<String> {
        val lines = prompt.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.distinct().toList()
        val structured = lines.size >= 2 || (lines.size == 1 && lines[0].length <= 16 && !SENTENCE_PUNCT.containsMatchIn(lines[0]))
        return if (structured) lines else emptyList()
    }

    fun parseStructuredReflection(content: String, subTopics: List<String>): StructuredReflection {
        val buf = LinkedHashMap<String, MutableList<String>>()
        val extraOrder = mutableListOf<String>()
        val freeLines = mutableListOf<String>()
        var current: String? = null
        for (rawLine in content.replace("\r\n", "\n").replace("\r", "\n").split('\n')) {
            val match = HEADING_REGEX.matchEntire(rawLine)
            if (match != null) {
                val heading = match.groupValues[1]
                current = heading
                if (heading !in buf) {
                    buf[heading] = mutableListOf()
                    if (heading !in subTopics) extraOrder.add(heading)
                }
            } else if (current != null) {
                buf.getValue(current).add(rawLine)
            } else {
                freeLines.add(rawLine)
            }
        }
        val sections = buf.mapValues { (_, lines) -> lines.joinToString("\n").trim() }
        return StructuredReflection(sections = sections, extraOrder = extraOrder, freeText = freeLines.joinToString("\n").trim())
    }

    fun serializeStructuredReflection(
        subTopics: List<String>,
        extraOrder: List<String>,
        sections: Map<String, String>,
        freeText: String,
    ): String {
        val blocks = mutableListOf<String>()
        val trimmedFree = freeText.trim()
        if (trimmedFree.isNotEmpty()) blocks.add(trimmedFree)
        val seen = mutableSetOf<String>()
        for (heading in subTopics + extraOrder) {
            if (!seen.add(heading)) continue
            val body = sections[heading]?.trim().orEmpty()
            if (body.isNotEmpty()) blocks.add("### $heading\n$body")
        }
        return blocks.joinToString("\n\n")
    }

    /**
     * Inserts a reflection template at [cursorIndex] and positions the cursor right under the
     * first prompt heading so the user can start writing immediately.
     */
    fun insertTemplate(
        content: String,
        cursorIndex: Int = content.length,
        template: JournalTemplate,
    ): Pair<String, Int> {
        val safeCursor = cursorIndex.coerceIn(0, content.length)
        val before = content.substring(0, safeCursor)
        val after = content.substring(safeCursor)

        val leadingBreak = when {
            before.isEmpty() -> ""
            before.endsWith("\n\n") -> ""
            before.endsWith("\n") -> "\n"
            else -> "\n\n"
        }
        val trailingBreak = when {
            after.isEmpty() || after.startsWith("\n") -> ""
            else -> "\n"
        }
        val inserted = "$leadingBreak${template.body}$trailingBreak"
        val nextText = before + inserted + after
        val nextCursor = (before.length + leadingBreak.length + template.cursorOffsetInBody)
            .coerceIn(0, nextText.length)
        return nextText to nextCursor
    }

    fun parseMood(raw: String?): JournalMood? {
        val clean = raw?.trim().orEmpty()
        if (clean.isEmpty()) return null
        return JournalMood.entries.firstOrNull { mood ->
            mood.name.equals(clean, ignoreCase = true) || mood.label == clean
        }
    }

    fun isSemanticallyEqual(a: JournalData, b: JournalData): Boolean = a == b

    fun sortDailyCheckins(checkins: List<DailyReflectionCheckin>): List<DailyReflectionCheckin> =
        checkins.sortedWith(
            compareByDescending<DailyReflectionCheckin> { it.dateKey }
                .thenBy { it.id },
        )

    /**
     * Computes Monday-to-Sunday weekly aerobic minutes and strength sessions for the local week
     * containing [referenceDayKey]. Deduplicates by `dateKey` (at most 1 strength session per day),
     * and when [draftOverride] is provided for a day in this week, replaces that day's stored
     * values with the draft values without double-counting.
     */
    fun weeklyExerciseProgress(
        checkins: List<DailyReflectionCheckin>,
        referenceDayKey: String,
        draftOverride: DailyCheckinDraftOverride? = null,
    ): WeeklyExerciseProgress = weeklyExerciseProgress(
        checkins = checkins,
        referenceDayKey = referenceDayKey,
        goal = FitnessGoalSettings(),
        draftOverride = draftOverride,
    )

    fun weeklyExerciseProgress(
        checkins: List<DailyReflectionCheckin>,
        referenceDayKey: String,
        goal: FitnessGoalSettings,
        draftOverride: DailyCheckinDraftOverride? = null,
    ): WeeklyExerciseProgress {
        val g = goal.normalized()
        val weekKey = PlannerEngine.weekKeyOfDay(referenceDayKey)
        val range = PlannerEngine.weekDateRange(weekKey)
        val daysInWeek = PlannerEngine.daysOfWeek(weekKey).toSet()
        val liveByDay = mutableMapOf<String, DailyReflectionCheckin>()
        for (raw in checkins) {
            if (raw.deletedAt != null || raw.dateKey !in daysInWeek) continue
            val normalized = withNormalizedCheckin(raw)
            val prev = liveByDay[normalized.dateKey]
            if (prev == null || checkinRecordOrder.compare(normalized, prev) > 0) {
                liveByDay[normalized.dateKey] = normalized
            }
        }
        var totalAerobic = 0
        var totalMinutes = 0
        var totalStrength = 0
        for (day in daysInWeek) {
            if (draftOverride != null && draftOverride.dateKey == day) {
                val mins = draftOverride.aerobicMinutes?.coerceAtLeast(0) ?: 0
                totalAerobic += mins
                totalMinutes += mins + (draftOverride.anaerobicMinutes?.coerceAtLeast(0) ?: 0)
                if (draftOverride.strengthDone == true ||
                    (draftOverride.strengthDone == null && (draftOverride.anaerobicMinutes ?: 0) > 0)
                ) totalStrength += 1
            } else {
                val item = liveByDay[day] ?: continue
                totalAerobic += item.aerobicMinutes?.coerceAtLeast(0) ?: 0
                totalMinutes += (item.aerobicMinutes ?: 0).coerceAtLeast(0) + (item.anaerobicMinutes ?: 0).coerceAtLeast(0)
                if (item.strengthDone == true ||
                    (item.strengthDone == null && (item.anaerobicMinutes ?: 0) > 0)
                ) totalStrength += 1
            }
        }
        return WeeklyExerciseProgress(
            weekKey = weekKey,
            weekStartDay = range.startDay,
            weekEndDay = range.endDay,
            aerobicMinutes = totalAerobic,
            aerobicTargetMinutes = g.weeklyAerobicMinutes,
            aerobicIdealMinutes = g.weeklyAerobicIdealMinutes,
            strengthSessions = totalStrength,
            strengthTargetSessions = g.weeklyStrengthSessions,
            strengthIdealSessions = g.weeklyStrengthIdealSessions,
            exerciseType = g.resolvedExerciseType(),
            goalVersion = g.version,
            totalMinutes = totalMinutes,
        )
    }

    /** Deterministic per-entry LWW + deletedAt tombstone merge with 30-day pruning. */
    fun merge(
        local: JournalData,
        remote: JournalData,
        nowMs: Long = System.currentTimeMillis(),
    ): JournalData {
        val merged = mergeSyncRecords(
            local.entries.map(::withClampedEnergy), remote.entries.map(::withClampedEnergy),
            JournalEntry::id, JournalEntry::deletedAt, nowMs - TOMBSTONE_TTL_MS, recordOrder,
        )
        val topics = mergeSyncRecords(
            local.reflectionTopics, remote.reflectionTopics, ReflectionTopic::id, ReflectionTopic::deletedAt,
            nowMs - TOMBSTONE_TTL_MS, syncRecordOrder(ReflectionTopic.serializer(), ReflectionTopic::deletedAt) {
                maxOf(it.createdAt, it.updatedAt, it.deletedAt ?: 0L)
            },
        ).sortedWith(compareBy(ReflectionTopic::order, ReflectionTopic::createdAt, ReflectionTopic::id))
        val mergedCheckins = mergeSyncRecords(
            local.dailyCheckins.map(::withNormalizedCheckin),
            remote.dailyCheckins.map(::withNormalizedCheckin),
            DailyReflectionCheckin::dateKey,
            DailyReflectionCheckin::deletedAt,
            nowMs - TOMBSTONE_TTL_MS,
            checkinRecordOrder,
        )
        val (reminderTime, reminderUpdatedAt) = mergeReflectionReminder(local, remote)
        return JournalData(
            entries = sortEntries(merged),
            reflectionTopics = topics,
            dailyCheckins = sortDailyCheckins(mergedCheckins),
            reflectionReminderTime = reminderTime,
            reflectionReminderUpdatedAt = reminderUpdatedAt,
        )
    }

    /**
     * LWW merge for `journals.reflectionReminderTime`:
     * 1. Larger `reflectionReminderUpdatedAt` wins (a newer `null` clears an older time).
     * 2. On equal timestamp, non-null beats `null`.
     * 3. When both are non-null on equal timestamp, larger UTF-16 code unit order wins.
     */
    private fun mergeReflectionReminder(local: JournalData, remote: JournalData): Pair<String?, Long> {
        if (local.reflectionReminderUpdatedAt != remote.reflectionReminderUpdatedAt) {
            return if (local.reflectionReminderUpdatedAt > remote.reflectionReminderUpdatedAt) {
                local.reflectionReminderTime to local.reflectionReminderUpdatedAt
            } else {
                remote.reflectionReminderTime to remote.reflectionReminderUpdatedAt
            }
        }
        val lTime = local.reflectionReminderTime
        val rTime = remote.reflectionReminderTime
        if (lTime == rTime) return lTime to local.reflectionReminderUpdatedAt
        if (lTime == null) return rTime to remote.reflectionReminderUpdatedAt
        if (rTime == null) return lTime to local.reflectionReminderUpdatedAt
        return if (lTime >= rTime) {
            lTime to local.reflectionReminderUpdatedAt
        } else {
            rTime to remote.reflectionReminderUpdatedAt
        }
    }

    private fun withClampedEnergy(entry: JournalEntry): JournalEntry {
        val energy = entry.energyLevel ?: return entry
        return if (energy in 1..5) entry else entry.copy(energyLevel = energy.coerceIn(1, 5))
    }

    private fun withNormalizedCheckin(checkin: DailyReflectionCheckin): DailyReflectionCheckin {
        val breath = checkin.breathSeverity?.coerceIn(0, 4)
        val aerobic = checkin.aerobicMinutes?.coerceAtLeast(0)
        val anaerobic = checkin.anaerobicMinutes?.coerceAtLeast(0)
        val items = checkin.exerciseItems.replace("\r\n?".toRegex(), "\n").trim()
        return if (breath == checkin.breathSeverity && aerobic == checkin.aerobicMinutes &&
            anaerobic == checkin.anaerobicMinutes && items == checkin.exerciseItems
        ) {
            checkin
        } else {
            checkin.copy(
                breathSeverity = breath,
                aerobicMinutes = aerobic,
                anaerobicMinutes = anaerobic,
                exerciseItems = items,
            )
        }
    }
}
