package com.self.phonetodo.domain

import kotlinx.serialization.Serializable

const val FIVE_MINUTE_STARTUP_DURATION_MS = 5 * 60 * 1000L

@Serializable
enum class FiveMinuteStartupStatus {
    RUNNING,
    CHOOSE_NEXT,
    FORMAL_FOCUS,
    FINISHED,
    FAILED,
    CANCELLED,
}

@Serializable
data class FiveMinuteStartupSession(
    val todoId: String,
    val startedAt: Long,
    val endsAt: Long = startedAt + FIVE_MINUTE_STARTUP_DURATION_MS,
    val status: FiveMinuteStartupStatus = FiveMinuteStartupStatus.RUNNING,
    val pointsAwarded: Boolean = false,
    val formalFocusCounted: Boolean = false,
) {
    val sourceKey: String get() = PointsRuleKeys.focusStart5m(todoId, startedAt)
}

/** State transitions are pure so notification, process restart and sync retries can replay safely. */
object FiveMinuteStartupEngine {
    fun start(todoId: String, startedAt: Long): FiveMinuteStartupSession {
        require(todoId.isNotBlank())
        require(startedAt >= 0L)
        return FiveMinuteStartupSession(todoId = todoId.trim(), startedAt = startedAt)
    }

    fun tick(session: FiveMinuteStartupSession, nowMs: Long): FiveMinuteStartupSession = when {
        session.status != FiveMinuteStartupStatus.RUNNING -> session
        nowMs < session.endsAt -> session
        else -> session.copy(status = FiveMinuteStartupStatus.CHOOSE_NEXT)
    }

    fun chooseFormalFocus(session: FiveMinuteStartupSession, enterFormalFocus: Boolean): FiveMinuteStartupSession {
        require(session.status == FiveMinuteStartupStatus.CHOOSE_NEXT)
        return session.copy(
            status = if (enterFormalFocus) FiveMinuteStartupStatus.FORMAL_FOCUS else FiveMinuteStartupStatus.FINISHED,
            formalFocusCounted = enterFormalFocus,
        )
    }

    fun markPointsAwarded(session: FiveMinuteStartupSession): FiveMinuteStartupSession =
        session.copy(pointsAwarded = true)

    fun fail(session: FiveMinuteStartupSession): FiveMinuteStartupSession =
        if (session.status == FiveMinuteStartupStatus.RUNNING || session.status == FiveMinuteStartupStatus.CHOOSE_NEXT) {
            session.copy(status = FiveMinuteStartupStatus.FAILED)
        } else session

    fun cancel(session: FiveMinuteStartupSession): FiveMinuteStartupSession =
        if (session.status == FiveMinuteStartupStatus.RUNNING || session.status == FiveMinuteStartupStatus.CHOOSE_NEXT) {
            session.copy(status = FiveMinuteStartupStatus.CANCELLED)
        } else session

    fun canAwardPoints(session: FiveMinuteStartupSession, nowMs: Long): Boolean =
        !session.pointsAwarded &&
            nowMs >= session.endsAt &&
            session.status != FiveMinuteStartupStatus.FAILED &&
            session.status != FiveMinuteStartupStatus.CANCELLED
}
