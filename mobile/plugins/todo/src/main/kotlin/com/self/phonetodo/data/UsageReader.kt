package com.self.phonetodo.data

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import com.self.phonetodo.domain.focus.*

// Class hints are used only during a live safety check. Never inspect content or store them.
internal fun Context.usageMarks(from: Long, until: Long, safety: Boolean = false): List<Mark>? = runCatching {
    val manager = getSystemService(UsageStatsManager::class.java) ?: return null
    val events = manager.queryEvents(from, until) ?: return null
    val event = UsageEvents.Event()
    buildList {
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val type = when (event.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED -> Signal.RESUME
                UsageEvents.Event.ACTIVITY_PAUSED -> Signal.PAUSE
                UsageEvents.Event.KEYGUARD_HIDDEN -> Signal.UNLOCK
                UsageEvents.Event.KEYGUARD_SHOWN -> Signal.LOCK
                UsageEvents.Event.SCREEN_INTERACTIVE -> Signal.ON
                UsageEvents.Event.SCREEN_NON_INTERACTIVE -> Signal.OFF
                UsageEvents.Event.DEVICE_STARTUP, UsageEvents.Event.DEVICE_SHUTDOWN -> Signal.REBOOT
                else -> continue
            }
            add(Mark(event.timeStamp, type, if (type == Signal.RESUME || type == Signal.PAUSE) event.packageName.orEmpty() else "",
                if (safety && type == Signal.RESUME) event.className else null))
        }
    }
}.getOrNull()

internal fun Context.label(pkg: String): String? = runCatching {
    @Suppress("DEPRECATION")
    packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString().take(80)
}.getOrNull()
