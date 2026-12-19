package com.self.phonetodo.reminder

import android.content.Context
import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*
import java.time.ZonedDateTime

/** Delivery preferences and posted notification identities stay on this phone, outside the replica. */
internal class DietNotifications(
    private val context: Context,
    private val repo: DietGuideRepository,
    private val active: () -> Boolean,
) {
    private val prefs = context.getSharedPreferences("diet-notices", Context.MODE_PRIVATE)
    fun hasEnabled() = repo.data.value.notices.any { it.enabled && it.deletedAt == null && enabled(it.id) }
    fun enabled(id: String) = prefs.contains("enabled:$id")

    @Synchronized
    fun setEnabled(id: String, value: Boolean) {
        if (value == enabled(id)) return
        if (value) prefs.edit().putLong("enabled:$id", System.currentTimeMillis()).apply()
        else {
            prefs.edit().remove("enabled:$id").apply()
            NotificationHelper.cancelDiet(context, id)
        }
    }

    @Synchronized
    fun event(event: DietContext) {
        if (active()) deliver(ZonedDateTime.now(), true, event)
    }

    @Synchronized
    fun daily(now: ZonedDateTime, fire: Boolean): List<DailyReminder> = deliver(now, fire, null)

    private fun deliver(now: ZonedDateTime, fire: Boolean, event: DietContext?): List<DailyReminder> {
        if (!active()) return emptyList()
        val day = now.toLocalDate().toString()
        val data = repo.data.value
        val delivered = prefs.getStringSet("sent", emptySet()).orEmpty()
        val posted = prefs.getStringSet("posted", emptySet()).orEmpty()
        if (posted.isEmpty() && delivered.isEmpty() && data.notices.none { enabled(it.id) }) return emptyList()

        val sent = delivered.filterTo(mutableSetOf()) { it.startsWith("$day|") }
        val valid = data.activeNotices().filter { it.enabled && enabled(it.id) }.associateBy { it.id }
        val keep = posted.filterTo(mutableSetOf()) { token ->
            val (date, id, meal, revision) = token.split('|')
            val notice = valid[id]
            val retain = date == day && notice != null && notice.updatedAt.toString() == revision &&
                !data.isConfirmed(notice, day, MealType.fromKey(meal) ?: MealType.SNACK)
            if (!retain) NotificationHelper.cancelDiet(context, id)
            retain
        }

        val pending = data.pendingDiet(now, event, includeFuture = true).mapNotNull { occurrence ->
            val row = occurrence.notice
            val since = if (enabled(row.id)) prefs.getLong("enabled:${row.id}", 0L) else null
            if (!occurrence.shouldNotify(since, sent)) return@mapNotNull null
            if (fire && occurrence.at <= now.toInstant().toEpochMilli()) {
                if (active() && NotificationHelper.showDiet(context, row.id)) {
                    sent += occurrence.key
                    keep.removeAll { it.split('|')[1] == row.id }
                    keep += "${occurrence.key}|${row.updatedAt}"
                }
                return@mapNotNull null
            }
            DailyReminder(null, "饮食提醒", row.time, occurrence.at)
        }
        if (delivered != sent || posted != keep) {
            prefs.edit().putStringSet("sent", sent).putStringSet("posted", keep).apply()
        }
        return pending
    }
}
