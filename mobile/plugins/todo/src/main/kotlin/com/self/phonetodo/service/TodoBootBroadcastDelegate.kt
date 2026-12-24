package com.self.phonetodo.service

import android.content.Context
import android.content.Intent
import com.self.phonetodo.model.PhoneTodoRuntimeHost
import com.self.toolbox.pluginapi.HostComponentBridge
import com.self.toolbox.pluginapi.TodoBootBroadcastHandler
import com.self.toolbox.pluginapi.findToolboxService

class TodoBootBroadcastDelegate : TodoBootBroadcastHandler {
    override fun onReceive(context: Context, intent: Intent) {
        val host = context.findToolboxService<PhoneTodoRuntimeHost>() ?: return
        // Permission changes need a local retry, not a background service launch.
        if (intent.action == android.app.NotificationManager.ACTION_APP_BLOCK_STATE_CHANGED ||
            intent.action == android.app.NotificationManager.ACTION_NOTIFICATION_CHANNEL_BLOCK_STATE_CHANGED ||
            intent.action == Intent.ACTION_DATE_CHANGED
        ) {
            host.refreshDailyReminders()
            return
        }
        host.syncReminders(fireMissed = true)
        if (host.isKeepAliveServiceEnabled()) {
            HostComponentBridge.getOrNull()?.startTodoService(context)
        }
    }
}
