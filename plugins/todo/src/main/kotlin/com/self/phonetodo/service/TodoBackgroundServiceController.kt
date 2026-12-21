package com.self.phonetodo.service

import android.app.KeyguardManager
import android.app.Service
import android.content.Intent
import android.os.PowerManager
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
 * Keeps periodic work alive. Screen broadcasts have a single owner in the activated plugin.
 */
class TodoBackgroundServiceController : TodoBackgroundServiceDelegate {

    private var scope: CoroutineScope? = null
    override fun onCreate(service: Service) {
        scope?.cancel()
        val newScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        scope = newScope

        NotificationHelper.ensureChannels(service)
        val host = service.findToolboxService<PhoneTodoRuntimeHost>()

        val pm = service.getSystemService(PowerManager::class.java)
        val km = service.getSystemService(KeyguardManager::class.java)
        host?.ensureUsageActiveIfInteractive(pm.isInteractive && !km.isKeyguardLocked)

        newScope.launch {
            while (isActive) {
                val now = System.currentTimeMillis()
                val delayMs = (60_000L - (now % 60_000L) + 250L).coerceIn(1_000L, 60_000L)
                delay(delayMs)
                service.findToolboxService<PhoneTodoRuntimeHost>()?.onPeriodicTick()
            }
        }
    }

    override fun onStartCommand(service: Service, intent: Intent?, flags: Int, startId: Int): Int {
        return Service.START_STICKY
    }

    override fun onDestroy(service: Service) {
        scope?.cancel()
        scope = null
    }
}
