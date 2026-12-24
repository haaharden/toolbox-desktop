package com.self.zai.service

import android.app.Service
import android.content.Intent
import android.os.IBinder
import com.self.toolbox.pluginapi.ZaiAgentServiceDelegate
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned foreground service stub active while Zai executes a phone automation task.
 * Delegates notification building, wake-lock lifecycle, and stop actions to [ZaiAgentServiceDelegate].
 */
class ZaiAgentService : Service() {

    private var delegate: ZaiAgentServiceDelegate? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        delegate = findToolboxService<ZaiAgentServiceDelegate>()
        delegate?.onCreate(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        instance = this
        if (delegate == null) {
            delegate = findToolboxService<ZaiAgentServiceDelegate>()
            delegate?.onCreate(this)
        }
        return delegate?.onStartCommand(this, intent, flags, startId) ?: START_NOT_STICKY
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        delegate?.onDestroy(this)
        delegate = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        @Volatile
        var instance: ZaiAgentService? = null
            private set

        const val ACTION_UPDATE = "com.self.zai.action.UPDATE"
        const val ACTION_STOP_TASK = "com.self.zai.action.STOP_TASK"
        const val ACTION_STOP_SERVICE = "com.self.zai.action.STOP_SERVICE"
        const val EXTRA_STATUS = "extra_status"
    }
}
