package com.self.phonetodo.service

import android.app.KeyguardManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.PowerManager
import androidx.core.content.ContextCompat
import com.self.phonetodo.model.PhoneTodoRuntimeHost
import com.self.phonetodo.reminder.NotificationHelper
import com.self.toolbox.pluginapi.TodoBackgroundServiceDelegate
import com.self.toolbox.pluginapi.findToolboxService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Plugin-side delegate for the host-owned `PhoneTodoForegroundService`.
 * Runs unlock detection, top unlock capsule, and screen-time tracking without requiring
 * the Service class itself to live inside the plugin.
 */
class TodoBackgroundServiceController : TodoBackgroundServiceDelegate {

    private var scope: CoroutineScope? = null
    private var receiverRegistered = false

    @Volatile
    private var awaitingUnlock: Boolean = false

    @Volatile
    private var lastUnlockHandledAt: Long = 0L

    private var activeService: Service? = null

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val svc = activeService ?: return
            val host = svc.findToolboxService<PhoneTodoRuntimeHost>() ?: return
            when (intent.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    awaitingUnlock = true
                    host.onScreenOff()
                }

                Intent.ACTION_USER_PRESENT -> {
                    handlePhoneUnlocked(host)
                }

                Intent.ACTION_SCREEN_ON -> {
                    host.syncReminders(fireMissed = true)
                    // SCREEN_ON alone is not evidence of an unlock.
                }
            }
        }
    }

    @Synchronized
    private fun handlePhoneUnlocked(host: PhoneTodoRuntimeHost) {
        val now = System.currentTimeMillis()
        if (!awaitingUnlock || now - lastUnlockHandledAt < 1_500L) return
        lastUnlockHandledAt = now
        awaitingUnlock = false
        host.onPhoneUnlocked(now)
    }

    override fun onCreate(service: Service) {
        activeService = service
        scope?.cancel()
        val newScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        scope = newScope

        NotificationHelper.ensureChannels(service)
        val host = service.findToolboxService<PhoneTodoRuntimeHost>()

        val pm = service.getSystemService(Context.POWER_SERVICE) as PowerManager
        val km = service.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        awaitingUnlock = !pm.isInteractive || km.isKeyguardLocked
        host?.ensureUsageActiveIfInteractive(pm.isInteractive && !km.isKeyguardLocked)

        if (!receiverRegistered) {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_USER_PRESENT)
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
            }
            ContextCompat.registerReceiver(service, screenReceiver, filter, ContextCompat.RECEIVER_EXPORTED)
            receiverRegistered = true
        }

        newScope.launch {
            while (isActive) {
                delay(60_000L)
                service.findToolboxService<PhoneTodoRuntimeHost>()?.onPeriodicTick()
            }
        }
    }

    override fun onStartCommand(service: Service, intent: Intent?, flags: Int, startId: Int): Int {
        activeService = service
        return Service.START_STICKY
    }

    override fun onDestroy(service: Service) {
        if (receiverRegistered) {
            runCatching { service.unregisterReceiver(screenReceiver) }
            receiverRegistered = false
        }
        scope?.cancel()
        scope = null
        if (activeService === service) activeService = null
    }
}
