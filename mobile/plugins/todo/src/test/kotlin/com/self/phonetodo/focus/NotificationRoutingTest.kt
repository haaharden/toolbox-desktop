package com.self.phonetodo.focus

import com.self.phonetodo.domain.NotificationRoute
import com.self.phonetodo.domain.focusCompletionEventKey
import com.self.phonetodo.domain.focus.Round
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationRoutingTest {
    @Test
    fun appCardOwnsTerminalEventWhenVisibleAndActionable() {
        val route = NotificationRoute(
            eventKey = "focus:rest-resume:r:20",
            appVisible = true,
            appCanAct = true,
            alreadyDelivered = false,
        )
        assertFalse(route.useSystemNotification)
    }

    @Test
    fun backgroundUsesOneSystemFallbackUntilEventIsConsumed() {
        val first = NotificationRoute("focus:focus-end:r:20", false, false, false)
        val retry = first.copy(alreadyDelivered = true)
        assertTrue(first.useSystemNotification)
        assertFalse(retry.useSystemNotification)
    }

    @Test
    fun visibleWithoutActionStillUsesSystemFallback() {
        assertTrue(NotificationRoute("focus:focus-end:r:20", true, false, false).useSystemNotification)
    }

    @Test
    fun terminalKeyIsStableAcrossRetryAndSeparatesRestFromFocus() {
        val focus = Round.start(100L, 25, false).finish(200L)
        val focusRetry = focus.copy(updatedAt = 300L, revision = focus.revision + 1)
        val rest = Round.start(100L, 5, false, rest = true).finish(200L)
        assertEquals(focusCompletionEventKey(focus), focusCompletionEventKey(focusRetry))
        assertEquals("focus:focus-end:${focus.id}:200", focusCompletionEventKey(focus))
        assertEquals("focus:rest-resume:${rest.id}:200", focusCompletionEventKey(rest))
    }
}
