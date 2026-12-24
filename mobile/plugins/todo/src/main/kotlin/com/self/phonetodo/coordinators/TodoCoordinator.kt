package com.self.phonetodo.coordinators

import com.self.phonetodo.data.JournalRepository
import com.self.phonetodo.data.RewardRepository
import com.self.phonetodo.data.SettingsRepository
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.model.MealType
import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.RewardRule
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

interface ReminderPort {
    fun refreshDaily()
    fun snoozeReflection(minutes: Long, nowMs: Long)
    fun syncAll(fireMissed: Boolean)
}

data class BannerOutcome(
    val message: String,
    val actionLabel: String,
    val onAction: () -> Unit,
)

/**
 * Cross-domain coordinator keeping Compose UI decoupled from multi-repository orchestration
 * (todo <-> rewards <-> reminders <-> journals <-> settings).
 */
class TodoCoordinator(
    private val todoRepository: TodoRepository,
    private val journalRepository: JournalRepository,
    private val rewardRepository: RewardRepository,
    private val settingsRepository: SettingsRepository,
    private val reminderScheduler: ReminderPort,
) {
    fun sendPlanToToday(plan: Plan, now: Long = System.currentTimeMillis()): String {
        val timeZone = settingsRepository.settings.value.defaultTimeZone
        val res = todoRepository.sendPlanToTodayTodo(
            planId = plan.id,
            todayKey = PlannerEngine.todayDayKey(now),
            timeZone = timeZone,
            nowMs = now,
        )
        return when {
            res.alreadyExists -> "今日待办中已有此项"
            res.todo != null -> "已发到今日待办（普通提醒 · ${res.reminderSummary ?: "19:00"}）"
            else -> "操作失败"
        }
    }

    fun toggleTodo(id: String): BannerOutcome? {
        val result = todoRepository.toggleTodoDone(id) ?: return null
        if (result.previous.done) return null
        return BannerOutcome(
            message = "已完成「${result.previous.text.take(20)}」",
            actionLabel = "撤销",
            onAction = { todoRepository.undoTodoToggle(result) },
        )
    }

    fun toggleHabit(id: String, day: String) {
        todoRepository.toggleHabitCheck(id, day)
    }

    fun addCustomBonus(title: String, pts: Int, detail: String, todayKey: String): Result<BannerOutcome> =
        rewardRepository.addCustomBonus(title, pts, detail, todayKey).map { entry ->
            val sign = if (pts > 0) "+" else ""
            BannerOutcome(
                message = "已记录「$title」$sign$pts 分",
                actionLabel = "撤销",
                onAction = { rewardRepository.revokeEntry(entry.id) },
            )
        }

    fun triggerManualRule(rule: RewardRule, todayKey: String): Result<BannerOutcome> =
        rewardRepository.triggerManualRule(rule.id, todayKey).map { entry ->
            val sign = if (entry.pointsDelta > 0) "+" else ""
            BannerOutcome(
                message = "「${rule.name}」$sign${entry.pointsDelta} 分",
                actionLabel = "撤销",
                onAction = { rewardRepository.revokeEntry(entry.id) },
            )
        }

    fun setReflectionTime(time: String?) {
        // The journal mutation callback rearms locally edited and synced times alike.
        journalRepository.setReflectionReminder(time)
        reminderScheduler.refreshDaily()
    }

    fun snoozeReflectionReminder(
        minutes: Long = com.self.phonetodo.domain.REFLECTION_SNOOZE_MINUTES,
        nowMs: Long = System.currentTimeMillis(),
    ) {
        reminderScheduler.snoozeReflection(minutes, nowMs)
    }

    fun saveDailyReflectionCheckin(
        dateKey: String,
        breathSeverity: Int?,
        aerobicMinutes: Int?,
        anaerobicMinutes: Int? = null,
        exerciseItems: String = "",
        strengthDone: Boolean?,
        markCompleted: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ): com.self.phonetodo.model.DailyReflectionCheckin? {
        val saved = journalRepository.saveDailyCheckinWithExercise(
            dateKey = dateKey,
            breathSeverity = breathSeverity,
            aerobicMinutes = aerobicMinutes,
            anaerobicMinutes = anaerobicMinutes,
            exerciseItems = exerciseItems,
            strengthDone = strengthDone,
            markCompleted = markCompleted,
            now = nowMs,
        )
        // Local writes and remote applies share the journal's daily scheduling callback.
        return saved
    }

    fun setMealReminderTime(mealType: MealType, time: String?) {
        settingsRepository.setMealReminder(mealType, time)
        reminderScheduler.syncAll(fireMissed = false)
    }

    fun resolveMealCapturedAt(targetDateKey: String, now: Long = System.currentTimeMillis()): Long {
        val today = PlannerEngine.todayDayKey(now)
        if (targetDateKey == today) return now
        val parsed = runCatching { LocalDate.parse(targetDateKey) }.getOrNull() ?: return now
        val zone = ZoneId.systemDefault()
        val nowTime = Instant.ofEpochMilli(now).atZone(zone).toLocalTime()
        return parsed.atTime(nowTime).atZone(zone).toInstant().toEpochMilli()
    }
}
