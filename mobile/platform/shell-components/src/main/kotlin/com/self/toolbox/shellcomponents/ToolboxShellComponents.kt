package com.self.toolbox.shellcomponents

import android.app.Application
import android.content.Context
import android.content.Intent
import androidx.glance.appwidget.updateAll
import com.self.phonetodo.reminder.ReminderReceiver
import com.self.phonetodo.reminder.StrongAlertActivity
import com.self.phonetodo.service.PhoneTodoForegroundService
import com.self.phonetodo.widget.PhoneTodoWidget
import com.self.toolbox.pluginapi.HostComponentActions
import com.self.toolbox.pluginapi.HostComponentBridge
import com.self.toolbox.pluginapi.HostResourceIds
import com.self.toolbox.pluginapi.HostShellBridge
import com.self.toolbox.pluginapi.ToolboxServiceRegistry
import kotlinx.coroutines.flow.StateFlow

/**
 * Initializes host-owned system component bridges, resource IDs, and privileged Shizuku shell
 * service during `ToolboxApplication.onCreate()`.
 */
object ToolboxShellComponents {

    private const val HOST_OWNER_ID = "__toolbox_host__"

    fun init(app: Application, registry: ToolboxServiceRegistry) {
        HostResourceIds.todoNotificationIconRes = R.drawable.ic_stat_phonetodo
        HostResourceIds.todoThemeRes = R.style.Theme_PhoneToDo

        HostComponentBridge.attach(
            object : HostComponentActions {
                override val todoServiceRunning: StateFlow<Boolean>
                    get() = PhoneTodoForegroundService.isRunning

                override fun startTodoService(context: Context) {
                    runCatching {
                        context.startService(Intent(context, PhoneTodoForegroundService::class.java))
                    }
                }

                override fun stopTodoService(context: Context) {
                    runCatching {
                        context.stopService(Intent(context, PhoneTodoForegroundService::class.java))
                    }
                }

                override suspend fun updateTodoWidgets(context: Context) {
                    runCatching { PhoneTodoWidget().updateAll(context) }
                }

                override fun reminderReceiverIntent(context: Context, action: String): Intent =
                    Intent(context, ReminderReceiver::class.java).setAction(action)

                override fun strongAlertActivityIntent(context: Context): Intent =
                    Intent(context, StrongAlertActivity::class.java)
            },
        )

        registry.registerLazy(HostShellBridge::class.java, ownerPluginId = HOST_OWNER_ID) {
            HostShizukuShellBridge(app)
        }
    }
}
