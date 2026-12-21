package com.self.phonetodo.domain.focus

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

internal const val MINUTE = 60_000L
internal const val EMERGENCY_PAUSE_MINUTES = 1
internal const val DEFAULT_PEACE_MINUTES = 30
internal const val PEACE_DURATION_MS = 30 * MINUTE
internal val PEACE_REDEMPTION_MINUTES = listOf(10, 20, 30, 60)
internal const val LIMIT = 720 * MINUTE
internal val rewardZone: ZoneId = ZoneId.of("Asia/Shanghai")
internal val focusJson = Json { encodeDefaults = true; ignoreUnknownKeys = true }
internal fun Long.local(zone: ZoneId) = Instant.ofEpochMilli(this).atZone(zone)
internal fun LocalDate.start(zone: ZoneId) = atStartOfDay(zone).toInstant().toEpochMilli()
internal fun newKey() = UUID.randomUUID().toString()
internal fun emergencyPauseUntil(now: Long): Long = now + EMERGENCY_PAUSE_MINUTES * MINUTE
internal fun normalizePeaceMinutes(minutes: Int): Int =
    minutes.takeIf { it in PEACE_REDEMPTION_MINUTES } ?: DEFAULT_PEACE_MINUTES

@Serializable
internal data class Round(
    val id: String, val kind: String, val startedAt: Long, val minutes: Int?,
    val endsAt: Long, val restrict: Boolean, val revision: Int, val opId: String,
    val updatedAt: Long, val endedAt: Long?,
) {
    val resting get() = kind == "break"
    val countingUp get() = minutes == null
    // Open rounds have a guard deadline only. A timer ends by explicit stop or supersession.
    fun active(now: Long) = endedAt == null && now >= startedAt && (countingUp || now < endsAt)
    fun protectionElapsed(now: Long) = countingUp && now >= endsAt
    fun until(now: Long) = minOf(now, endedAt ?: now, if (countingUp) now else endsAt)
    fun nextTick(now: Long): Long {
        val midnight = now.local(rewardZone).toLocalDate().plusDays(1).start(rewardZone)
        val due = when {
            countingUp && (!restrict || now >= endsAt) -> midnight
            else -> minOf(midnight, endsAt, now + 45_000L)
        }
        return (due - now).coerceAtLeast(250L)
    }
    fun finish(now: Long) = if (endedAt != null) this else copy(
        endedAt = until(now).coerceAtLeast(startedAt), revision = revision + 1,
        updatedAt = maxOf(updatedAt, now), opId = newKey(),
    )
    fun extend(by: Int, now: Long): Round {
        if (resting || minutes == null || !active(now) || by !in listOf(5, 15, 30)) return this
        val next = endsAt + by * MINUTE
        if (next > startedAt + LIMIT) return this
        return copy(endsAt = next, revision = revision + 1, updatedAt = maxOf(updatedAt, now), opId = newKey())
    }
    companion object {
        fun start(now: Long, minutes: Int?, restrict: Boolean, rest: Boolean = false): Round {
            require(minutes == null || minutes in 1..720)
            val length = if (rest) 5 else minutes
            return Round(newKey(), if (rest) "break" else "focus", now, length,
                now + (length ?: 720) * MINUTE, restrict && !rest, 1, newKey(), now, null)
        }
    }
}

@Serializable internal data class Receipt(val sessionId: String, val opId: String, val status: String, val at: Long)
@Serializable internal data class AppTotal(val name: String, val seconds: Int, val opens: Int, val giveUps: Int)
@Serializable internal data class PhoneDay(
    val day: String, val zone: String, val updatedAt: Long, val complete: Boolean,
    val screenSec: Int?, val funSec: Int?, val unlocks: Int?, val giveUps: Int?,
    val longestSec: Int?, val focusOpens: Int?, val bedtimeMet: Boolean?,
    val hourlyFunSec: List<Int>?, val apps: List<AppTotal> = emptyList(),
)
internal const val ENTERTAINMENT_DAILY_QUOTA_MS = 30 * MINUTE

internal data class EntertainmentQuota(
    val dayKey: String,
    val active: Boolean,
    val totalMs: Long,
    val usedMs: Long,
    val bonusMs: Long,
    val remainingMs: Long,
)

@OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
@Serializable internal data class Goals(
    val updatedAt: Long = 0, val enabled: Boolean = true, val cap: Int = 60,
    val unlockGoal: Int? = null, val funGoalMin: Int? = null, val bedtimeGoal: Boolean = false,
    val guardEnabled: Boolean = false, val peaceUntil: Long = 0, val peaceCost: Int = 40,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val peaceEndedAt: Long? = null,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val peacePausedRemainingMs: Long? = null,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val entertainmentDay: String? = null,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val entertainmentUsedMs: Long? = null,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val entertainmentBonusMs: Long? = null,
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val entertainmentStartedAt: Long? = null,
) {
    fun peaceActive(now: Long): Boolean = peaceUntil > now
    fun peacePausedMs(now: Long): Long = if (!peaceActive(now)) (peacePausedRemainingMs ?: 0L).coerceAtLeast(0L) else 0L
    fun peacePaused(now: Long): Boolean = peacePausedMs(now) > 0L

    fun entertainmentQuota(now: Long, dayKey: String = now.local(ZoneId.of("Asia/Shanghai")).toLocalDate().toString()): EntertainmentQuota {
        val sameDay = entertainmentDay == dayKey
        val usedBase = if (sameDay) (entertainmentUsedMs ?: 0L).coerceAtLeast(0L) else 0L
        val bonusMs = if (sameDay) (entertainmentBonusMs ?: 0L).coerceAtLeast(0L) else 0L
        val startedAt = if (sameDay) (entertainmentStartedAt ?: 0L).coerceAtLeast(0L) else 0L
        val totalMs = ENTERTAINMENT_DAILY_QUOTA_MS + bonusMs
        if (peaceUntil > now) {
            val remainingMs = peaceUntil - now
            val totalDisplayMs = maxOf(totalMs, usedBase + remainingMs)
            val usedMs = maxOf(usedBase, totalDisplayMs - remainingMs)
            return EntertainmentQuota(dayKey, active = true, totalMs = totalDisplayMs, usedMs = usedMs, bonusMs = bonusMs, remainingMs = remainingMs)
        }
        if (startedAt > 0L) {
            return EntertainmentQuota(dayKey, active = false, totalMs = totalMs, usedMs = totalMs, bonusMs = bonusMs, remainingMs = 0L)
        }
        val legacyPaused = (peacePausedRemainingMs ?: 0L).coerceAtLeast(0L)
        if (legacyPaused > 0L) {
            val totalDisplayMs = maxOf(totalMs, usedBase + legacyPaused)
            return EntertainmentQuota(dayKey, active = false, totalMs = totalDisplayMs, usedMs = usedBase, bonusMs = bonusMs, remainingMs = legacyPaused)
        }
        val usedMs = usedBase.coerceAtMost(totalMs)
        return EntertainmentQuota(dayKey, active = false, totalMs = totalMs, usedMs = usedMs, bonusMs = bonusMs, remainingMs = (totalMs - usedMs).coerceAtLeast(0L))
    }

    fun withGuardEnabled(enabled: Boolean, now: Long): Goals =
        copy(guardEnabled = enabled, updatedAt = maxOf(now, updatedAt + 1))

    fun withEntertainmentEntered(now: Long, dayKey: String = now.local(ZoneId.of("Asia/Shanghai")).toLocalDate().toString()): Goals {
        val q = entertainmentQuota(now, dayKey)
        if (q.active || q.remainingMs <= 0L) return this
        return copy(
            peaceUntil = now + q.remainingMs,
            peacePausedRemainingMs = null,
            entertainmentDay = dayKey,
            entertainmentUsedMs = q.usedMs,
            entertainmentBonusMs = q.bonusMs,
            entertainmentStartedAt = now,
            updatedAt = maxOf(now, updatedAt + 1),
        )
    }

    fun withEntertainmentExited(now: Long, dayKey: String = now.local(ZoneId.of("Asia/Shanghai")).toLocalDate().toString()): Goals {
        val q = entertainmentQuota(now, dayKey)
        if (!q.active && (peacePausedRemainingMs ?: 0L) <= 0L) return this
        return copy(
            peaceUntil = 0L,
            peacePausedRemainingMs = null,
            peaceEndedAt = maxOf(now, peaceEndedAt ?: 0L),
            entertainmentDay = dayKey,
            entertainmentUsedMs = q.usedMs,
            entertainmentBonusMs = q.bonusMs,
            entertainmentStartedAt = null,
            updatedAt = maxOf(now, updatedAt + 1),
        )
    }

    fun withPeaceExtended(
        now: Long,
        minutes: Int = DEFAULT_PEACE_MINUTES,
        dayKey: String = now.local(ZoneId.of("Asia/Shanghai")).toLocalDate().toString(),
    ): Goals {
        val duration = normalizePeaceMinutes(minutes) * MINUTE
        val q = entertainmentQuota(now, dayKey)
        val nextRemaining = q.remainingMs + duration
        return copy(
            peaceUntil = now + nextRemaining,
            peacePausedRemainingMs = null,
            entertainmentDay = dayKey,
            entertainmentUsedMs = q.usedMs,
            entertainmentBonusMs = q.bonusMs + duration,
            entertainmentStartedAt = now,
            updatedAt = maxOf(now, updatedAt + 1),
        )
    }

    fun withPeacePaused(now: Long): Goals = withEntertainmentExited(now)
    fun withPeaceResumed(now: Long): Goals = withEntertainmentEntered(now)
    fun withPeaceEnded(now: Long): Goals = withEntertainmentExited(now)
}
@Serializable internal data class Review(
    val id: String, val inputHash: String, val summary: String, val suggestions: List<String>, val updatedAt: Long,
)
@Serializable internal data class FocusData(
    val version: Int = 1, val sessions: List<Round> = emptyList(), val ack: Receipt? = null,
    val days: List<PhoneDay> = emptyList(), val settings: Goals = Goals(), val reviews: List<Review> = emptyList(),
) {
    fun latest() = sessions.maxWithOrNull(roundOrder)
    fun update(round: Round) = copy(sessions = (sessions.filterNot { it.id == round.id } + round).sortedBy { it.id })
    fun expire(now: Long): FocusData {
        val last = latest() ?: return this
        return if (!last.countingUp && last.endedAt == null && now >= last.endsAt) update(last.finish(last.endsAt)) else this
    }
    fun wire() = focusJson.encodeToJsonElement(this).jsonObject

    fun checked(): FocusData = apply {
        require(sessions.distinctBy { it.id }.size == sessions.size && days.distinctBy { it.day }.size == days.size)
        require(reviews.distinctBy { it.id }.size == reviews.size)
        require(version == 1 && settings.cap in 0..500 && settings.updatedAt >= 0)
        require(settings.peaceUntil >= 0 && settings.peaceCost in 1..1000)
        require((settings.peacePausedRemainingMs ?: 0L) >= 0L)
        require((settings.entertainmentUsedMs ?: 0L) >= 0L)
        require((settings.entertainmentBonusMs ?: 0L) >= 0L)
        require((settings.entertainmentStartedAt ?: 0L) >= 0L)
        require((settings.unlockGoal ?: 0) >= 0 && (settings.funGoalMin ?: 0) >= 0)
        sessions.forEach {
            require(it.id.isNotBlank() && it.opId.isNotBlank() && it.revision in 1..Int.MAX_VALUE)
            require(it.kind == "focus" || it.resting && !it.restrict && it.minutes == 5 && it.endsAt - it.startedAt == 5 * MINUTE)
            require(it.startedAt > 0 && it.endsAt - it.startedAt in 1..LIMIT && it.updatedAt >= it.startedAt)
            require(it.minutes == null && it.endsAt == it.startedAt + LIMIT || it.minutes in 1..720)
            require(it.endedAt == null || it.endedAt >= it.startedAt && (it.countingUp || it.endedAt <= it.endsAt))
        }
        ack?.let { require(it.at >= 0 && it.status in setOf("applied", "permission", "disabled", "released")) }
        days.forEach {
            LocalDate.parse(it.day)
            ZoneId.of(it.zone)
            require(it.updatedAt >= 0 && listOfNotNull(it.screenSec, it.funSec, it.unlocks, it.giveUps,
                it.longestSec, it.focusOpens).all { value -> value >= 0 })
            require(it.hourlyFunSec == null || it.hourlyFunSec.size == 24 && it.hourlyFunSec.all { v -> v >= 0 })
            require(it.apps.all { a -> a.name.isNotBlank() && a.seconds >= 0 && a.opens >= 0 && a.giveUps >= 0 })
        }
        reviews.forEach {
            require(it.id.substringBefore(':') in setOf("daily", "weekly"))
            LocalDate.parse(it.id.substringAfter(':'))
            require(it.inputHash.matches(Regex("[0-9a-f]{64}")) && it.summary.isNotBlank() && it.summary.length <= 1000 &&
                it.suggestions.size in 1..2 && it.suggestions.all { s -> s.isNotBlank() && s.length <= 200 })
        }
    }
}

private val roundOrder = compareBy(Round::startedAt, Round::id)
private val revisionOrder = compareBy<Round>({ it.endedAt != null }, { -(it.endedAt ?: 0L) },
    { it.revision }, { it.updatedAt }, { it.opId }).thenBy { canonical(focusJson.encodeToJsonElement(it)) }
private fun canonical(node: JsonElement): String = when (node) {
    is JsonObject -> node.toSortedMap().entries.joinToString(",", "{", "}") { JsonPrimitive(it.key).toString() + ":" + canonical(it.value) }
    is JsonArray -> node.joinToString(",", "[", "]") { canonical(it) }
    else -> node.toString()
}
private inline fun <reified T> latestByTime(noinline time: (T) -> Long) =
    compareBy<T>(time).thenBy { canonical(focusJson.encodeToJsonElement(it)) }

internal fun mergeFocus(inputs: List<FocusData>): FocusData {
    fun <T> winners(items: List<T>, key: (T) -> String, order: Comparator<T>) =
        items.groupBy(key).toSortedMap().values.map { it.maxWithOrNull(order)!! }
    return FocusData(
        sessions = winners(inputs.flatMap { it.sessions }, Round::id, revisionOrder),
        ack = inputs.mapNotNull { it.ack }.maxWithOrNull(compareBy(Receipt::at, Receipt::sessionId, Receipt::opId, Receipt::status)),
        days = winners(inputs.flatMap { it.days }, PhoneDay::day, latestByTime(PhoneDay::updatedAt)),
        settings = inputs.map { it.settings }.maxWithOrNull(latestByTime(Goals::updatedAt)) ?: Goals(),
        reviews = winners(inputs.flatMap { it.reviews }, Review::id, latestByTime(Review::updatedAt)),
    )
}

internal data class Segment(val id: String, val from: Long, val until: Long, val first: Boolean)
internal fun FocusData.intervals(now: Long, zone: ZoneId): Map<LocalDate, List<Segment>> {
    val days = mutableMapOf<LocalDate, MutableList<Segment>>()
    val ordered = sessions.sortedWith(roundOrder)
    ordered.forEachIndexed { index, r ->
        if (!r.resting) {
            var start = r.startedAt
            val end = minOf(r.until(now), ordered.getOrNull(index + 1)?.startedAt ?: now)
            while (start < end) {
                val day = start.local(zone).toLocalDate()
                val next = minOf(end, day.plusDays(1).start(zone))
                check(next > start)
                days.getOrPut(day) { mutableListOf() }.add(Segment(r.id, start, next, start == r.startedAt))
                start = next
            }
        }
    }
    return days
}

internal fun List<Segment>.millis() = sumOf { it.until - it.from }
internal fun PhoneDay.closed(now: Long): Boolean {
    val midnight = LocalDate.parse(day).plusDays(1).start(ZoneId.of(zone))
    return complete && now >= midnight && updatedAt >= midnight
}

private fun slots(minutes: Long): Map<String, Int> = buildMap {
    for (i in 1..minutes / 25) put("m$i", 3)
    if (minutes >= 120) put("h2", 5)
    if (minutes >= 240) put("h4", 10)
}

internal fun FocusData.earnedIn(r: Round, activeLedger: Map<String, Int>): Int {
    val before = intervals(r.startedAt, rewardZone)
    val after = intervals(r.endedAt ?: return 0, rewardZone)
    return after.entries.sumOf { (day, list) ->
        val previous = slots(before[day].orEmpty().millis() / MINUTE)
        val crossed = slots(list.millis() / MINUTE).keys - previous.keys
        crossed.sumOf { activeLedger["focus-v1:$day:$it"] ?: 0 }
    }
}

internal fun awardTitle(id: String) = when (id.substringAfterLast(':')) {
    "h2" -> "专注满 2 小时"
    "h4" -> "专注满 4 小时"
    "unlock" -> "解锁目标"
    "fun" -> "娱乐目标"
    "bedtime" -> "睡前保护目标"
    else -> "累计专注 25 分钟"
}

internal fun FocusData.awards(now: Long, paid: Map<String, Int>): Map<String, Int> {
    if (!settings.enabled || settings.cap == 0) return emptyMap()
    val today = now.local(rewardZone).toLocalDate()
    val active = latest()?.takeIf { it.active(now) }
    val completedThrough = active?.let { maxOf(it.startedAt, today.start(rewardZone)) } ?: now
    val totals = intervals(completedThrough, rewardZone)
    val closed = days.filter { it.closed(now) && LocalDate.parse(it.day) < today }
    val grants = mutableMapOf<String, Int>()
    val spent = paid.entries.groupBy { it.key.substringAfter("focus-v1:").substringBefore(':') }
        .mapValues { (_, entries) -> entries.sumOf { it.value } }
    val statsByDay = closed.sortedBy { it.day }.withIndex().associateBy { LocalDate.parse(it.value.day) }
    for (date in (totals.keys + statsByDay.keys).sorted()) {
        val prefix = "focus-v1:$date:"
        var balance = settings.cap - (spent[date.toString()] ?: 0)
        fun grant(slot: String, points: Int) {
            if (points <= balance && prefix + slot !in paid) {
                grants[prefix + slot] = points
                balance -= points
            }
        }
        val minutes = totals[date].orEmpty().millis() / MINUTE
        slots(minutes).forEach { (key, amount) -> grant(key, amount) }
        val stats = statsByDay[date]?.takeIf { it.index >= 7 }?.value ?: continue
        if (settings.unlockGoal != null && stats.unlocks != null && stats.unlocks <= settings.unlockGoal) grant("unlock", 5)
        if (settings.funGoalMin != null && stats.funSec != null && stats.funSec <= settings.funGoalMin * 60L) grant("fun", 5)
        if (settings.bedtimeGoal && stats.bedtimeMet == true) grant("bedtime", 5)
    }
    return grants
}
