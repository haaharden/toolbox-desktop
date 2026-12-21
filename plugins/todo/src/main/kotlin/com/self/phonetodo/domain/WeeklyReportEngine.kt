package com.self.phonetodo.domain

import com.self.phonetodo.domain.focus.FocusData
import com.self.phonetodo.domain.focus.intervals
import com.self.phonetodo.domain.focus.local
import com.self.phonetodo.domain.focus.millis
import com.self.phonetodo.model.JournalData
import com.self.phonetodo.model.RewardData
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

data class WeeklyReportMetrics(
    val weekKey: String,
    val focusMinutes: Int,
    val focusSessions: Int,
    val reflectionCount: Int,
    val exerciseMinutes: Int,
    val sedentaryRecoveries: Int,
    val procrastinationStarts: Int,
    val formalFocusEntries: Int,
    val phoneUnlocks: Int,
    val xOpens: Int,
    val xMinutes: Int,
    val bilibiliOpens: Int,
    val bilibiliMinutes: Int,
    val crossDeviceMinutes: Int,
    val totalMinutes: Int,
)

data class WeeklyReportDelta(
    val absolute: WeeklyReportMetrics,
    val change: WeeklyReportMetrics,
)

data class WeeklyReport(
    val current: WeeklyReportMetrics,
    val previous: WeeklyReportMetrics,
    val delta: WeeklyReportDelta,
)

object WeeklyReportEngine {
    fun weekKeyOf(dayKey: String): String = PlannerEngine.weekKeyOfDay(dayKey)

    fun shouldGenerateAt(nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): Boolean {
        val local = java.time.Instant.ofEpochMilli(nowMs).atZone(zone)
        return local.dayOfWeek == DayOfWeek.SUNDAY && local.hour >= 22
    }

    internal fun report(
        currentWeekKey: String,
        journal: JournalData,
        focus: FocusData,
        rewards: RewardData,
        previous: WeeklyReportMetrics? = null,
        desktopMinutes: Int = 0,
    ): WeeklyReport {
        val current = metrics(currentWeekKey, journal, focus, rewards, desktopMinutes)
        val previousWeek = previous ?: metrics(previousWeek(currentWeekKey), journal, focus, rewards, 0)
        val change = WeeklyReportMetrics(
            weekKey = current.weekKey,
            focusMinutes = current.focusMinutes - previousWeek.focusMinutes,
            focusSessions = current.focusSessions - previousWeek.focusSessions,
            reflectionCount = current.reflectionCount - previousWeek.reflectionCount,
            exerciseMinutes = current.exerciseMinutes - previousWeek.exerciseMinutes,
            sedentaryRecoveries = current.sedentaryRecoveries - previousWeek.sedentaryRecoveries,
            procrastinationStarts = current.procrastinationStarts - previousWeek.procrastinationStarts,
            formalFocusEntries = current.formalFocusEntries - previousWeek.formalFocusEntries,
            phoneUnlocks = current.phoneUnlocks - previousWeek.phoneUnlocks,
            xOpens = current.xOpens - previousWeek.xOpens,
            xMinutes = current.xMinutes - previousWeek.xMinutes,
            bilibiliOpens = current.bilibiliOpens - previousWeek.bilibiliOpens,
            bilibiliMinutes = current.bilibiliMinutes - previousWeek.bilibiliMinutes,
            crossDeviceMinutes = current.crossDeviceMinutes - previousWeek.crossDeviceMinutes,
            totalMinutes = current.totalMinutes - previousWeek.totalMinutes,
        )
        return WeeklyReport(current, previousWeek, WeeklyReportDelta(current, change))
    }

    internal fun metrics(
        weekKey: String,
        journal: JournalData,
        focus: FocusData,
        rewards: RewardData,
        desktopMinutes: Int = 0,
    ): WeeklyReportMetrics {
        val days = PlannerEngine.daysOfWeek(weekKey).toSet()
        val focusMinutes = focus.intervals(System.currentTimeMillis(), ZoneId.systemDefault())
            .filterKeys { it.toString() in days }
            .values.sumOf { it.millis() / 60_000L }.toInt()
        val sessions = focus.sessions.count { !it.resting && it.startedAt.local(ZoneId.systemDefault()).toLocalDate().toString() in days }
        val formalStarts = focus.sessions.count {
            !it.resting && (it.id.startsWith("startup-focus:") || it.id.startsWith("focus-start-5m:")) &&
                it.startedAt.local(ZoneId.systemDefault()).toLocalDate().toString() in days
        }
        // A day is one reflection, even when it contains several topic rows.
        val reflectionCount = days.count { isReflectionCompleted(journal, it) }
        val exerciseMinutes = journal.activeDailyCheckins().filter { it.dateKey in days }
            .sumOf { (it.aerobicMinutes ?: 0) + (it.anaerobicMinutes ?: 0) }
        val ledger = rewards.activeLedger().filter { it.dayKey in days }
        val sedentary = ledger.count { it.sourceKey?.startsWith("sedentary-rest:") == true }
        val starts = ledger.count { it.sourceKey?.startsWith("focus-start-5m:") == true }
        val phone = focus.days.filter { it.day in days }
        var unlocks = phone.sumOf { it.unlocks ?: 0 }
        var xOpens = 0
        var xMinutes = 0
        var bilibiliOpens = 0
        var bilibiliMinutes = 0
        phone.flatMap { it.apps }.forEach { app ->
            val name = app.name.trim().lowercase()
            when {
                name == "x" || name.contains("twitter") || Regex("""\bx\b""").containsMatchIn(name) -> {
                    xOpens += app.opens
                    xMinutes += app.seconds / 60
                }
                name.contains("哔哩") || name.contains("bilibili") || name.contains("b站") -> {
                    bilibiliOpens += app.opens
                    bilibiliMinutes += app.seconds / 60
                }
            }
        }
        unlocks = unlocks.coerceAtLeast(0)
        val cross = focusMinutes + exerciseMinutes + xMinutes + bilibiliMinutes + desktopMinutes
        return WeeklyReportMetrics(
            weekKey = weekKey,
            focusMinutes = focusMinutes,
            focusSessions = sessions,
            reflectionCount = reflectionCount,
            exerciseMinutes = exerciseMinutes,
            sedentaryRecoveries = sedentary,
            procrastinationStarts = starts,
            formalFocusEntries = formalStarts,
            phoneUnlocks = unlocks,
            xOpens = xOpens,
            xMinutes = xMinutes,
            bilibiliOpens = bilibiliOpens,
            bilibiliMinutes = bilibiliMinutes,
            crossDeviceMinutes = cross,
            totalMinutes = focusMinutes + exerciseMinutes,
        )
    }

    private fun previousWeek(weekKey: String): String = PlannerEngine.shiftDayKey(
        PlannerEngine.daysOfWeek(weekKey).first(), -7L,
    ).let(PlannerEngine::weekKeyOfDay)
}
