package com.self.phonetodo.ui.todo

import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.domain.editedField
import com.self.phonetodo.model.Reminder
import com.self.phonetodo.model.Repeat
import java.time.LocalDateTime

internal data class ReminderEditorDraft(val enabled: Boolean, val dateTime: LocalDateTime, val repeat: Repeat) {
    fun differsFrom(initial: ReminderEditorDraft): Boolean =
        enabled != initial.enabled || (enabled && (dateTime != initial.dateTime || repeat != initial.repeat))

    fun resolve(initial: ReminderEditorDraft?, current: Reminder?, fallbackZone: String, nowMs: Long): Reminder? {
        if (initial != null && !differsFrom(initial)) return current
        if (!enabled) return null
        // The pickers open on the displayed occurrence, which can differ from the stored anchor after a snooze.
        val dateTimeToSave = if (dateTime == initial?.dateTime && current != null) {
            ReminderCalculator.parseDate(current.date).atTime(ReminderCalculator.parseTime(current.time))
        } else dateTime
        return ReminderCalculator.buildReminder(
            date = dateTimeToSave.toLocalDate(),
            hour = dateTimeToSave.hour,
            minute = dateTimeToSave.minute,
            tz = current?.timeZone ?: fallbackZone,
            repeat = if (initial != null && current != null) editedField(initial.repeat, repeat, current.repeat) else repeat,
            nowMs = nowMs,
        )
    }
}
