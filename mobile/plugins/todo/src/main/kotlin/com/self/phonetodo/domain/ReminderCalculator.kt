package com.self.phonetodo.domain

import com.self.phonetodo.model.PlanScope
import com.self.phonetodo.model.Reminder
import com.self.phonetodo.model.Repeat
import com.self.phonetodo.model.RepeatKind
import com.self.phonetodo.model.Todo
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit
import java.util.Locale

/**
 * Single source of truth for reminder time calculation, overdue/fired status,
 * today-vs-all filtering, and chronological task sorting (DeskTodo-compatible).
 */
object ReminderCalculator {

    data class TimeZoneOption(val id: String, val label: String)

    val TIME_ZONES: List<TimeZoneOption> = listOf(
        TimeZoneOption("Asia/Shanghai", "北京时间"),
        TimeZoneOption("America/Los_Angeles", "美西时间"),
        TimeZoneOption("America/Denver", "美山地时间"),
        TimeZoneOption("America/Chicago", "美中时间"),
        TimeZoneOption("America/New_York", "美东时间"),
        TimeZoneOption("Europe/London", "伦敦时间"),
        TimeZoneOption("Europe/Berlin", "柏林时间"),
        TimeZoneOption("Asia/Tokyo", "东京时间"),
        TimeZoneOption("Asia/Singapore", "新加坡时间"),
        TimeZoneOption("UTC", "UTC"),
    )

    private val WEEKDAY_NAMES = arrayOf("日", "一", "二", "三", "四", "五", "六")

    internal fun needsPullBeforeMissedReminders(
        todos: List<Todo>,
        nowMs: Long,
        lastSyncAt: Long?,
        minIntervalMs: Long,
        onlyIfMissed: Boolean,
    ): Boolean {
        if (!onlyIfMissed && (minIntervalMs == 0L || lastSyncAt == null || nowMs - lastSyncAt !in 0L until minIntervalMs)) {
            return true
        }
        return todos.any { todo ->
            todo.deletedAt == null && !todo.done && todo.reminder?.nextAt?.let { it <= nowMs } == true
        }
    }

    fun systemTimeZone(): String = ZoneId.systemDefault().id

    fun tzLabel(tz: String): String = TIME_ZONES.firstOrNull { it.id == tz }?.label ?: tz

    fun safeZone(tz: String): ZoneId = runCatching { ZoneId.of(tz) }.getOrElse { ZoneId.of("Asia/Shanghai") }

    fun toDeskWeekday(dayOfWeek: DayOfWeek): Int = if (dayOfWeek == DayOfWeek.SUNDAY) 0 else dayOfWeek.value

    fun normalizeWeekdays(days: Collection<Int>): List<Int> =
        days.filter { it in 0..6 }.distinct().sortedBy { (it + 6) % 7 }

    fun toggleWeekday(current: List<Int>, day: Int): List<Int> {
        if (day !in 0..6) return normalizeWeekdays(current)
        val normalized = normalizeWeekdays(current)
        return if (day in normalized) {
            if (normalized.size <= 1) normalized else normalized - day
        } else {
            normalizeWeekdays(normalized + day)
        }
    }

    fun isCustomRepeat(repeat: Repeat): Boolean = when (repeat.kind) {
        RepeatKind.NONE -> false
        RepeatKind.DAILY, RepeatKind.MONTHLY, RepeatKind.YEARLY -> repeat.interval > 1
        RepeatKind.WEEKLY -> repeat.interval > 1 || repeat.weekdays.isNotEmpty()
    }

    private fun mondayOf(date: LocalDate): LocalDate = date.minusDays((date.dayOfWeek.value - 1).toLong())

    fun parseDateOrNull(dateStr: String): LocalDate? = runCatching { LocalDate.parse(dateStr) }.getOrNull()

    fun parseDate(dateStr: String): LocalDate = parseDateOrNull(dateStr) ?: LocalDate.now()

    fun parseTime(timeStr: String): LocalTime {
        val parts = timeStr.split(":")
        val h = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 9
        val m = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
        return LocalTime.of(h, m)
    }

    fun wallToEpochMs(date: LocalDate, time: LocalTime, zone: ZoneId): Long =
        ZonedDateTime.of(date, time, zone).toInstant().toEpochMilli()

    fun anchorEpochMsOrNull(rem: Reminder): Long? =
        parseDateOrNull(rem.date)?.let { wallToEpochMs(it, parseTime(rem.time), safeZone(rem.timeZone)) }

    fun anchorEpochMs(rem: Reminder): Long =
        wallToEpochMs(parseDate(rem.date), parseTime(rem.time), safeZone(rem.timeZone))

    /**
     * Timestamp used for display and chronological ordering; returns null when the reminder has
     * no runtime timestamps and an unparseable anchor date so malformed records never leak into Today.
     */
    fun displayEpochMsOrNull(rem: Reminder): Long? =
        rem.lastFiredAt ?: rem.nextAt ?: anchorEpochMsOrNull(rem)

    /**
     * Timestamp used for display and chronological ordering.
     * Fired reminders keep their fired/anchor timestamp so they NEVER jump to the bottom!
     */
    fun displayEpochMs(rem: Reminder): Long =
        displayEpochMsOrNull(rem) ?: anchorEpochMs(rem)

    /** True once a reminder has fired or passed its scheduled time (renders red until checked off). */
    fun isFiredOrOverdue(rem: Reminder, now: Long = System.currentTimeMillis()): Boolean {
        if (rem.lastFiredAt != null) return true
        val next = rem.nextAt ?: return true
        return next <= now
    }

    /** Moves a reminder to the requested device-local day without changing a repeating anchor. */
    fun reminderOnLocalDay(reminder: Reminder, day: LocalDate, now: Long): Reminder {
        val deviceZone = ZoneId.systemDefault()
        val reminderZone = safeZone(reminder.timeZone)
        val time = parseTime(reminder.time)
        val candidate = ZonedDateTime.of(day, time, reminderZone).withZoneSameInstant(deviceZone)
        val dateInReminderZone = day.plusDays(ChronoUnit.DAYS.between(candidate.toLocalDate(), day))
        val start = day.atStartOfDay(deviceZone).toInstant().toEpochMilli()
        val end = day.plusDays(1).atStartOfDay(deviceZone).toInstant().toEpochMilli() - 60_000L
        val scheduled = wallToEpochMs(dateInReminderZone, time, reminderZone).coerceIn(start, end)
        if (reminder.repeat.kind != RepeatKind.NONE) return reminder.copy(nextAt = scheduled, lastFiredAt = null)
        val local = Instant.ofEpochMilli(scheduled).atZone(reminderZone)
        return reminder.copy(
            date = local.toLocalDate().toString(),
            time = local.toLocalTime().truncatedTo(ChronoUnit.MINUTES).toString(),
            nextAt = scheduled.takeIf { it > now },
            lastFiredAt = null,
        )
    }

    private val pendingTodoOrder = compareByDescending<Todo> { it.pinned }
        .thenBy { it.reminder?.let { r -> displayEpochMs(r) } ?: Long.MAX_VALUE }
        .thenByDescending { it.createdAt }
    private val todayTodoOrder = compareBy<Todo> { it.focusOrder ?: Int.MAX_VALUE }.then(pendingTodoOrder)

    /** Today gives focus slots precedence without changing other views or reminder ordering. */
    fun sortPendingTodos(todos: List<Todo>, todayFocusFirst: Boolean = false): List<Todo> =
        todos.sortedWith(if (todayFocusFirst) todayTodoOrder else pendingTodoOrder)

    /**
     * True if a pending todo originated strictly before today (00:00 local time):
     * - If it has a reminder, checks reminder display timestamp < startOfToday.
     * - Explicitly planned BACKLOG / WEEK / MONTH todos (without overdue reminder) NEVER enter daily carryover.
     * - Explicitly planned DAY todos enter carryover when planTarget < todayKey.
     * - Legacy v3 todos (planScope == null) check createdAt < startOfToday.
     */
    fun isPastCarryover(todo: Todo, now: Long = System.currentTimeMillis()): Boolean {
        if (todo.done || todo.deletedAt != null) return false
        val localZone = ZoneId.systemDefault()
        val today = Instant.ofEpochMilli(now).atZone(localZone).toLocalDate()
        val startOfTodayMs = today
            .atStartOfDay(localZone)
            .toInstant()
            .toEpochMilli()

        val rem = todo.reminder
        if (rem != null) {
            val epoch = displayEpochMsOrNull(rem) ?: return false
            return epoch < startOfTodayMs
        }
        return when (todo.planScope) {
            PlanScope.BACKLOG, PlanScope.WEEK, PlanScope.MONTH -> false
            PlanScope.DAY -> {
                val targetDate = PlannerEngine.parseDayKeyOrNull(todo.planTarget) ?: return false
                targetDate.isBefore(today)
            }
            null -> todo.createdAt < startOfTodayMs
        }
    }

    /** True if a pending todo belongs specifically to Today (not past carryover, not strictly future or backlog). */
    fun isTodayOnlyTodo(todo: Todo, now: Long = System.currentTimeMillis()): Boolean {
        if (todo.done || todo.deletedAt != null) return false
        if (isPastCarryover(todo, now)) return false

        val localZone = ZoneId.systemDefault()
        val today = Instant.ofEpochMilli(now).atZone(localZone).toLocalDate()
        val endOfTodayMs = today.plusDays(1).atStartOfDay(localZone).toInstant().toEpochMilli() - 1L

        val rem = todo.reminder
        if (rem != null) {
            val epoch = displayEpochMsOrNull(rem) ?: return false
            return isFiredOrOverdue(rem, now) || epoch <= endOfTodayMs
        }
        if (todo.planScope == PlanScope.BACKLOG) return false
        return when (todo.planScope) {
            PlanScope.DAY -> todo.planTarget == PlannerEngine.formatDayKey(today)
            PlanScope.WEEK, PlanScope.MONTH, PlanScope.BACKLOG -> false
            null -> {
                if (todo.pinned) return true
                val createdDate = Instant.ofEpochMilli(todo.createdAt).atZone(localZone).toLocalDate()
                createdDate == today
            }
        }
    }

    /** Total items shown in the focused "今日待办" tab (Past carryover + Today). */
    fun isTodayTodo(todo: Todo, now: Long = System.currentTimeMillis()): Boolean =
        isPastCarryover(todo, now) || isTodayOnlyTodo(todo, now)

    /** Concise red subtitle for unscheduled past carryover items (e.g. "昨天未完成", "3天前"). */
    fun pastUnscheduledLabel(todo: Todo, now: Long = System.currentTimeMillis()): String {
        val localZone = ZoneId.systemDefault()
        val today = Instant.ofEpochMilli(now).atZone(localZone).toLocalDate()
        val refDate = if (todo.planScope == PlanScope.DAY && !todo.planTarget.isNullOrBlank()) {
            PlannerEngine.parseDayKey(todo.planTarget)
        } else {
            Instant.ofEpochMilli(todo.createdAt).atZone(localZone).toLocalDate()
        }
        val days = ChronoUnit.DAYS.between(refDate, today).coerceAtLeast(1)
        return when {
            days == 1L -> "昨天未完成"
            days <= 14L -> "${days}天前"
            else -> "${refDate.monthValue}/${refDate.dayOfMonth}"
        }
    }

    fun nextOccurrence(rem: Reminder, afterEpochMs: Long): Long? {
        val zone = safeZone(rem.timeZone)
        val anchor = parseDateOrNull(rem.date) ?: return null
        val time = parseTime(rem.time)
        val n = rem.repeat.interval.coerceAtLeast(1)

        val afterZdt = Instant.ofEpochMilli(afterEpochMs).atZone(zone)
        val afterDate = afterZdt.toLocalDate()
        val startDate = if (anchor.isAfter(afterDate.minusDays(1))) anchor else afterDate.minusDays(1)

        return when (rem.repeat.kind) {
            RepeatKind.NONE -> {
                val t = wallToEpochMs(anchor, time, zone)
                if (t > afterEpochMs) t else null
            }

            RepeatKind.DAILY -> {
                val diffDays = ChronoUnit.DAYS.between(anchor, startDate).coerceAtLeast(0)
                var k = diffDays / n
                repeat(10) {
                    val t = wallToEpochMs(anchor.plusDays(k * n), time, zone)
                    if (t > afterEpochMs) return t
                    k++
                }
                null
            }

            RepeatKind.WEEKLY -> {
                val days = if (rem.repeat.weekdays.isNotEmpty()) {
                    rem.repeat.weekdays.toSet()
                } else {
                    setOf(toDeskWeekday(anchor.dayOfWeek))
                }
                val anchorMonday = mondayOf(anchor)
                for (offset in 0 until (7 * n + 14)) {
                    val candidate = startDate.plusDays(offset.toLong())
                    val weekIndex = ChronoUnit.WEEKS.between(anchorMonday, mondayOf(candidate))
                    if (weekIndex < 0 || weekIndex % n != 0L) continue
                    if (toDeskWeekday(candidate.dayOfWeek) !in days) continue
                    val t = wallToEpochMs(candidate, time, zone)
                    if (t > afterEpochMs) return t
                }
                null
            }

            RepeatKind.MONTHLY, RepeatKind.YEARLY -> {
                val stepMonths = if (rem.repeat.kind == RepeatKind.MONTHLY) n else n * 12
                val anchorIdx = anchor.year * 12 + (anchor.monthValue - 1)
                val afterIdx = afterDate.year * 12 + (afterDate.monthValue - 1)
                var k = ((afterIdx - 1 - anchorIdx) / stepMonths).coerceAtLeast(0)
                repeat(6) {
                    val idx = anchorIdx + k * stepMonths
                    val y = idx / 12
                    val m = (idx % 12) + 1
                    val clampedDay = anchor.dayOfMonth.coerceAtMost(YearMonth.of(y, m).lengthOfMonth())
                    val t = wallToEpochMs(LocalDate.of(y, m, clampedDay), time, zone)
                    if (t > afterEpochMs) return t
                    k++
                }
                null
            }
        }
    }

    /**
     * Computes the next reminder timestamp when the user completes the CURRENT occurrence of a recurring todo:
     * - If the current occurrence already fired (lastFiredAt != null), advances past max(now, lastFiredAt).
     * - If checked off early before nextAt (lastFiredAt == null), advances past max(now, nextAt) so today's
     *   occurrence is actually completed and moves cleanly to the following cycle.
     */
    fun nextOccurrenceAfterComplete(rem: Reminder, nowMs: Long = System.currentTimeMillis()): Long? {
        if (rem.repeat.kind == RepeatKind.NONE) return null
        val pivot = if (rem.lastFiredAt != null) {
            maxOf(nowMs, rem.lastFiredAt)
        } else {
            maxOf(nowMs, rem.nextAt ?: 0L)
        }
        return nextOccurrence(rem, pivot)
    }

    fun formatIn(utcMs: Long, tz: String): String {
        val zone = safeZone(tz)
        val zdt = Instant.ofEpochMilli(utcMs).atZone(zone)
        val today = LocalDate.now(zone)
        val datePrefix = when {
            zdt.toLocalDate() == today -> "今天"
            zdt.toLocalDate() == today.plusDays(1) -> "明天"
            zdt.toLocalDate() == today.minusDays(1) -> "昨天"
            zdt.year != today.year -> "${zdt.year}/${zdt.monthValue}/${zdt.dayOfMonth} 周${WEEKDAY_NAMES[toDeskWeekday(zdt.dayOfWeek)]}"
            else -> "${zdt.monthValue}/${zdt.dayOfMonth} 周${WEEKDAY_NAMES[toDeskWeekday(zdt.dayOfWeek)]}"
        }
        return "$datePrefix %02d:%02d".format(Locale.ROOT, zdt.hour, zdt.minute)
    }

    fun describeRepeat(repeat: Repeat, anchorDate: String): String {
        val n = repeat.interval.coerceAtLeast(1)
        return when (repeat.kind) {
            RepeatKind.NONE -> "不重复"
            RepeatKind.DAILY -> if (n == 1) "每天" else "每 $n 天"
            RepeatKind.WEEKLY -> {
                val days = if (repeat.weekdays.isNotEmpty()) {
                    repeat.weekdays
                } else {
                    listOf(toDeskWeekday(parseDate(anchorDate).dayOfWeek))
                }
                val sorted = normalizeWeekdays(days)
                if (sorted.isEmpty()) return if (n == 1) "每周" else "每 $n 周"
                if (sorted.size == 7) {
                    return if (n == 1) "每天" else "每 $n 周每天"
                }
                if (sorted == listOf(6, 0)) {
                    return if (n == 1) "每周末" else "每 $n 周 周末"
                }
                val isContiguous = sorted.size >= 3 && sorted.zipWithNext().all { (a, b) ->
                    ((b + 6) % 7) - ((a + 6) % 7) == 1
                }
                val body = if (isContiguous) {
                    "周${WEEKDAY_NAMES[sorted.first()]}至周${WEEKDAY_NAMES[sorted.last()]}"
                } else {
                    "周${sorted.joinToString("、") { WEEKDAY_NAMES[it] }}"
                }
                if (n == 1) "每$body" else "每 $n 周 $body"
            }
            RepeatKind.MONTHLY -> if (n == 1) "每月" else "每 $n 个月"
            RepeatKind.YEARLY -> if (n == 1) "每年" else "每 $n 年"
        }
    }

    /** Always displays the actual scheduled/fired timestamp (highlighted red in UI when fired). */
    fun summary(rem: Reminder): String {
        val repeatText = if (rem.repeat.kind == RepeatKind.NONE) "" else "  ${describeRepeat(rem.repeat, rem.date)}"
        val ts = displayEpochMs(rem)
        val tzPrefix = if (rem.timeZone == systemTimeZone()) "" else "${tzLabel(rem.timeZone)} "
        return "$tzPrefix${formatIn(ts, rem.timeZone)}$repeatText"
    }

    fun todayIn(tz: String): String =
        ZonedDateTime.now(safeZone(tz)).toLocalDate().toString()

    fun buildReminder(
        date: LocalDate,
        hour: Int,
        minute: Int,
        tz: String,
        repeat: Repeat = Repeat(),
        nowMs: Long = System.currentTimeMillis(),
    ): Reminder {
        val dateStr = date.toString()
        val timeStr = String.format(Locale.ROOT, "%02d:%02d", hour.coerceIn(0, 23), minute.coerceIn(0, 59))
        val base = Reminder(
            date = dateStr,
            time = timeStr,
            timeZone = tz,
            repeat = repeat,
            nextAt = null,
            lastFiredAt = null,
        )
        val next = nextOccurrence(base, nowMs - 1)
        return base.copy(nextAt = next)
    }

    /**
     * Default reminder when promoting a Plan/Sub-plan to Today's Todo:
     * - Today at 19:00 if at least 30 minutes remain before 19:00;
     * - Otherwise 30 minutes from [nowMs].
     */
    fun planToTodoDefaultReminder(tz: String, nowMs: Long = System.currentTimeMillis()): Reminder {
        val zone = safeZone(tz)
        val now = Instant.ofEpochMilli(nowMs).atZone(zone)
        val today19 = now.toLocalDate().atTime(19, 0).atZone(zone)
        val earliest = now.plusMinutes(30)
        val minute = earliest.truncatedTo(ChronoUnit.MINUTES)
        val minTarget = if (minute.isBefore(earliest)) minute.plusMinutes(1) else minute
        val chosen = if (!today19.isBefore(minTarget)) today19 else minTarget
        return buildReminder(chosen.toLocalDate(), chosen.hour, chosen.minute, tz, nowMs = nowMs)
    }

    fun defaultNewReminderDateTime(tz: String, nowMs: Long = System.currentTimeMillis()): ZonedDateTime {
        return Instant.ofEpochMilli(nowMs).atZone(safeZone(tz)).plusMinutes(30).truncatedTo(ChronoUnit.MINUTES)
    }

    fun quickReminderAfterMinutes(minutes: Long, tz: String): Reminder {
        val target = ZonedDateTime.now(safeZone(tz)).plusMinutes(minutes).truncatedTo(ChronoUnit.MINUTES)
        return buildReminder(target.toLocalDate(), target.hour, target.minute, tz)
    }

    fun quickReminderTodayOrTomorrowAt(hour: Int, minute: Int, tz: String, forceTomorrow: Boolean = false): Reminder {
        val now = ZonedDateTime.now(safeZone(tz))
        var target = now.withHour(hour).withMinute(minute).withSecond(0).withNano(0)
        if (forceTomorrow || !target.isAfter(now)) target = target.plusDays(1)
        return buildReminder(target.toLocalDate(), target.hour, target.minute, tz)
    }
}
