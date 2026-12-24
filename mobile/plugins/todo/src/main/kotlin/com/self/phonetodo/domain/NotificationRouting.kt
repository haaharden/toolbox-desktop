package com.self.phonetodo.domain

import com.self.phonetodo.domain.focus.Round

/**
 * Chooses one delivery surface for an event that has an in-app action card.
 *
 * The event key is stable across retries and process restarts. A delivery is
 * considered consumed once the app surface can actually host the action or a
 * system notification has been posted successfully.
 */
internal data class NotificationRoute(
    val eventKey: String,
    val appVisible: Boolean,
    val appCanAct: Boolean,
    val alreadyDelivered: Boolean,
) {
    val useSystemNotification: Boolean
        get() = !alreadyDelivered && (!appVisible || !appCanAct)
}

internal fun focusCompletionEventKey(round: Round): String {
    val terminalAt = round.endedAt ?: round.endsAt
    val kind = if (round.resting) "rest-resume" else "focus-end"
    return "focus:$kind:${round.id}:$terminalAt"
}

internal fun notificationEventKey(kind: String, subject: String, occurrenceAt: Long): String =
    "${kind.trim()}:${subject.trim()}:$occurrenceAt"
