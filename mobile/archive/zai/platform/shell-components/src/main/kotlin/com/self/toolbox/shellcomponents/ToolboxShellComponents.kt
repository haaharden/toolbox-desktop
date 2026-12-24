package com.self.toolbox.shellcomponents

import android.app.Application
import android.app.Service
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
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
import com.self.zai.assistant.ZaiAssistActivity
import com.self.zai.service.ZaiAgentService
import kotlinx.coroutines.flow.StateFlow

/**
 * Initializes host-owned system component bridges, resource IDs, and privileged Shizuku shell
 * service during `ToolboxApplication.onCreate()`.
 */
object ToolboxShellComponents {

    private const val HOST_OWNER_ID = "__toolbox_host__"

    fun init(app: Application, registry: ToolboxServiceRegistry) {
        HostResourceIds.zaiNotificationIconRes = R.drawable.ic_stat_zai
        HostResourceIds.todoNotificationIconRes = R.drawable.ic_stat_phonetodo
        HostResourceIds.zaiAssistThemeRes = R.style.Theme_Zai_AssistOverlay
        HostResourceIds.todoThemeRes = R.style.Theme_PhoneToDo

        HostComponentBridge.attach(
            object : HostComponentActions {
                override val todoServiceRunning: StateFlow<Boolean>
                    get() = PhoneTodoForegroundService.isRunning

                override val zaiAgentServiceInstance: Service?
                    get() = ZaiAgentService.instance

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

                override fun startOrUpdateZaiAgentService(context: Context, status: String) {
                    runCatching {
                        val intent = Intent(context, ZaiAgentService::class.java).apply {
                            action = ZaiAgentService.ACTION_UPDATE
                            putExtra(ZaiAgentService.EXTRA_STATUS, status)
                        }
                        ContextCompat.startForegroundService(context, intent)
                    }
                }

                override fun stopZaiAgentService(context: Context) {
                    if (ZaiAgentService.instance == null) return
                    runCatching {
                        val intent = Intent(context, ZaiAgentService::class.java)
                            .setAction(ZaiAgentService.ACTION_STOP_SERVICE)
                        context.startService(intent)
                    }
                }

                override fun zaiAgentServiceIntent(context: Context, action: String): Intent =
                    Intent(context, ZaiAgentService::class.java).setAction(action)

                override fun zaiAssistActivityIntent(context: Context): Intent =
                    Intent(context, ZaiAssistActivity::class.java)
            },
        )

        registry.registerLazy(HostShellBridge::class.java, ownerPluginId = HOST_OWNER_ID) {
            HostShizukuShellBridge(app)
        }
    }
}
