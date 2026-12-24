package com.self.phonetodo.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.self.toolbox.pluginapi.TodoBootBroadcastHandler
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned boot/package-replaced BroadcastReceiver stub for the Todo plugin.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        context.findToolboxService<TodoBootBroadcastHandler>()?.onReceive(context, intent)
    }
}
