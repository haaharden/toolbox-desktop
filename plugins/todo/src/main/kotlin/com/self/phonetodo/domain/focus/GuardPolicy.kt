package com.self.phonetodo.domain.focus

import java.time.ZonedDateTime
import kotlinx.serialization.Serializable

@Serializable internal enum class Group(val label: String) {
    HOOKED("高沉迷"), DISTRACTING("易分心"), NECESSARY("必要"), OTHER("其他")
}
@Serializable internal data class AppRule(
    val group: Group = Group.OTHER, val waitSec: Int = 5, val limitMin: Int? = null,
    val daily: Boolean = true, val focus: Boolean = true,
) {
    val entertainment get() = group == Group.HOOKED || group == Group.DISTRACTING
}

@Serializable internal data class Protection(
    val name: String, val start: Int, val end: Int,
    val weekdays: Set<Int> = (1..7).toSet(), val enabled: Boolean = false,
) {
    fun nextChange(at: ZonedDateTime): Long? {
        if (!enabled || weekdays.isEmpty() || start == end) return null
        return (-1L..7L).flatMap { offset ->
            val day = at.toLocalDate().plusDays(offset)
            if (day.dayOfWeek.value !in weekdays) return@flatMap emptyList()
            val until = if (end < start) day.plusDays(1) else day
            listOf(day.atTime(start / 60, start % 60), until.atTime(end / 60, end % 60))
        }.map { it.atZone(at.zone).toInstant().toEpochMilli() }
            .filter { it > at.toInstant().toEpochMilli() }.minOrNull()
    }
    fun matches(at: ZonedDateTime): Boolean {
        if (!enabled || start == end) return false
        val minute = at.hour * 60 + at.minute
        val today = at.dayOfWeek.value
        val yesterday = at.minusDays(1).dayOfWeek.value
        return if (start < end) today in weekdays && minute in start until end
        else today in weekdays && minute >= start || yesterday in weekdays && minute < end
    }
}

@Serializable internal data class Preferences(
    val minutes: Int? = 25, val restrict: Boolean = false, val collect: Boolean = false,
    val share: Boolean = false, val shareApps: Boolean = false,
    val guard: Boolean = false, val pausedUntil: Long = 0,
    val guardAllApps: Boolean = true,
    val rules: Map<String, AppRule> = emptyMap(),
    val periods: List<Protection> = listOf(
        Protection("晨间", 420, 480), Protection("上午", 540, 690),
        Protection("下午", 840, 1050), Protection("睡前", 1380, 420),
    ),
    val remind: Boolean = false, val threshold: Int = 5, val cooldownMin: Int = 30,
    val rapid: Int = 3, val brief: Int = 3,
) {
    fun enabled(now: Long) = guard && collect && now >= pausedUntil
    fun guardActive(settings: Goals, now: Long) =
        (settings.guardEnabled || (guard && collect)) && now >= pausedUntil && !settings.peaceActive(now)
    fun protected(now: ZonedDateTime) = periods.any { it.matches(now) }
    fun entertainment(pkg: String) = rules[pkg]?.entertainment == true
    fun shouldGuardApp(pkg: String): Boolean {
        if (sensitive(pkg)) return false
        val rule = rules[pkg]
        if (rule?.group == Group.NECESSARY) return false
        return if (guardAllApps) true else rule?.entertainment == true
    }
    fun shouldRemind(now: Long, unlocks: List<Long>, briefCount: Int, last: Long): Boolean {
        if (!remind || !collect || now < pausedUntil || now - last < cooldownMin * MINUTE) return false
        return unlocks.count { it in (now - 10 * MINUTE)..now } >= threshold ||
            unlocks.count { it in (now - MINUTE)..now } >= rapid || briefCount >= brief
    }
}

internal const val UNLOCK_PASS_MS = 5 * MINUTE

@Serializable internal data class Pass(val until: Long, val mode: String, val renewals: Int)
internal data class Gate(val mode: String, val waitSec: Int, val renewals: Int, val limit: Boolean) {
    val strong get() = mode != "daily"
    val renewal get() = renewals > 0
    fun grant(now: Long, minutes: Int = 5): Pass {
        val length = if (strong) 3 else 5
        return Pass(now + length * MINUTE, mode, renewals)
    }
}

// Platform handlers and system apps are also filtered through PackageManager at display time.
internal fun sensitive(pkg: String): Boolean {
    val lower = pkg.lowercase()
    return lower.isBlank() || lower == "android" || lower == "com.self.toolbox" ||
        lower.startsWith("com.android.") || lower.startsWith("com.miui.") ||
        lower == "com.tencent.mm" || lower == "com.tencent.mobileqq" ||
        listOf("permission", "installer", "security", "launcher", "settings", "camera", "emergency",
            "dialer", "phone", "incall", "telecom", "contacts", "sms", "messaging", "bank", "unionpay",
            "alipay", "wallet", "payment", ".pay", "financial", "autonavi", "map", "navigation",
            "keyboard", "inputmethod", "authenticator", "password", "systemui", "camera", "keyguard",
            "safety", "health", "taxi", "didi", "accessibility").any(lower::contains)
}

internal fun isHardSafetyForeground(pkg: String): Boolean {
    val lower = pkg.lowercase()
    if (lower.isBlank()) return false
    if (lower == "com.self.toolbox") return true
    return listOf(
        "dialer", "phone", "incall", "telecom", "emergency",
        "bank", "unionpay", "alipay", "wallet", "payment", ".pay", "financial",
        "camera", "autonavi", "map", "navigation", "taxi", "didi",
        "settings", "permission", "installer", "keyguard", "authenticator", "password",
    ).any(lower::contains)
}

internal fun coordinateUnlockPass(currentUnlockPassUntil: Long, appPassUntil: Long): Long =
    maxOf(currentUnlockPassUntil, appPassUntil)

internal fun shouldPromptOnUnlock(
    prefs: Preferences,
    settings: Goals,
    now: Long,
    round: Round?,
    unlockPassUntil: Long,
    lastUnlockPromptAt: Long,
    debounceMs: Long = 3_000L,
): Boolean {
    if (!prefs.guardActive(settings, now)) return false
    if (round?.takeIf { it.active(now) }?.resting == true) return false
    if (now < unlockPassUntil) return false
    if (lastUnlockPromptAt > 0L && now - lastUnlockPromptAt in 0 until debounceMs) return false
    return true
}

internal fun shouldRecheckUnlock(
    prefs: Preferences,
    settings: Goals,
    now: Long,
    round: Round?,
    unlockPassUntil: Long,
    foregroundPkg: String,
): Boolean {
    if (!prefs.guardActive(settings, now)) return false
    if (round?.takeIf { it.active(now) }?.resting == true) return false
    if (unlockPassUntil <= 0L || now < unlockPassUntil) return false
    if (isHardSafetyForeground(foregroundPkg)) return false
    return true
}

internal fun Preferences.gate(
    pkg: String, at: ZonedDateTime, round: Round?, executingId: String?, pass: Pass?, todayMs: Long,
    guardEnabled: Boolean = false, peaceUntil: Long = 0L,
): Gate? {
    val now = at.toInstant().toEpochMilli()
    val settings = Goals(guardEnabled = guardEnabled, peaceUntil = peaceUntil)
    if (!guardActive(settings, now) || sensitive(pkg)) return null
    val explicit = rules[pkg]
    if (explicit?.group == Group.NECESSARY) return null
    val rule = when {
        explicit != null && explicit.entertainment -> explicit
        guardAllApps -> AppRule(group = Group.OTHER, waitSec = 3, daily = true, focus = true)
        else -> return null
    }
    val active = round?.takeIf { it.active(now) }
    if (active?.resting == true) return null
    val mode = when {
        active?.restrict == true && !active.protectionElapsed(now) && active.id == executingId && rule.focus -> active.id
        protected(at) && rule.entertainment -> "schedule"
        rule.daily -> "daily"
        else -> return null
    }
    val limit = rule.limitMin?.let { todayMs >= it * MINUTE } == true
    val matched = pass?.takeIf { it.mode == mode && it.until >= at.toLocalDate().start(at.zone) }
    if (matched != null && matched.until > now && (!limit || mode != "daily")) return null
    val count = (matched?.renewals ?: -1) + 1
    val wait = when (count) {
        0 -> rule.waitSec
        1 -> 10
        2 -> 20
        else -> 120
    }
    return Gate(mode, wait, count, limit)
}

internal fun executionId(round: Round?, currentId: String?, now: Long, capable: Boolean): String? {
    if (round == null || !round.restrict || !round.active(now) || round.protectionElapsed(now) || !capable) return null
    return round.id.takeIf { it == currentId || now - round.updatedAt in 0..120_000 }
}
