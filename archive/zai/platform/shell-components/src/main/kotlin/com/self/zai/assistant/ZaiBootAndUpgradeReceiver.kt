package com.self.zai.assistant

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.self.toolbox.pluginapi.ZaiBootBroadcastHandler
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned boot/upgrade BroadcastReceiver stub delegating self-healing to the loaded Zai plugin.
 */
class ZaiBootAndUpgradeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        context.findToolboxService<ZaiBootBroadcastHandler>()?.onReceive(context, intent)
    }
}
