package com.self.phonetodo.service

import android.app.Service
import android.content.Intent
import android.os.IBinder
import com.self.toolbox.pluginapi.TodoBackgroundServiceDelegate
import com.self.toolbox.pluginapi.findToolboxService
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Host-owned background listener Service stub for the Todo plugin.
 * Delegates unlock monitoring, screen-time tracking, and periodic ticks to [TodoBackgroundServiceDelegate].
 */
class PhoneTodoForegroundService : Service() {

    private var delegate: TodoBackgroundServiceDelegate? = null

    override fun onCreate() {
        super.onCreate()
        _isRunning.value = true
        delegate = findToolboxService<TodoBackgroundServiceDelegate>()
        delegate?.onCreate(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        _isRunning.value = true
        if (delegate == null) {
            delegate = findToolboxService<TodoBackgroundServiceDelegate>()
            delegate?.onCreate(this)
        }
        return delegate?.onStartCommand(this, intent, flags, startId) ?: START_STICKY
    }

    override fun onDestroy() {
        _isRunning.value = false
        delegate?.onDestroy(this)
        delegate = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private val _isRunning = MutableStateFlow(false)
        val isRunning: StateFlow<Boolean> = _isRunning.asStateFlow()
    }
}
