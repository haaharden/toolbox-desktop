package com.self.phonetodo.reminder

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.self.toolbox.pluginapi.TodoReminderBroadcastHandler
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned manifest BroadcastReceiver stub preserving exact class name for scheduled alarms.
 * Delegates all business logic to the loaded Todo plugin via [TodoReminderBroadcastHandler].
 */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        context.findToolboxService<TodoReminderBroadcastHandler>()?.onReceive(context, intent)
    }
}
