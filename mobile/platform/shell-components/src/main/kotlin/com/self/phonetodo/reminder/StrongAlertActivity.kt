package com.self.phonetodo.reminder

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import com.self.toolbox.pluginapi.PluginActivityDelegate
import com.self.toolbox.pluginapi.TodoStrongAlertDelegateFactory
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned full-screen strong alert Activity stub.
 * Delegates UI, audio, and snooze/complete actions to the loaded Todo plugin.
 */
class StrongAlertActivity : ComponentActivity() {

    private var delegate: PluginActivityDelegate? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val created = findToolboxService<TodoStrongAlertDelegateFactory>()?.create()
        if (created == null) {
            finish()
            return
        }
        delegate = created
        created.onCreate(this, savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        delegate?.onNewIntent(this, intent)
    }

    override fun onResume() {
        super.onResume()
        delegate?.onResume(this)
    }

    override fun onPause() {
        delegate?.onPause(this)
        super.onPause()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (delegate?.onKeyDown(this, keyCode, event) == true) return true
        return super.onKeyDown(keyCode, event)
    }

    override fun onStop() {
        delegate?.onStop(this)
        super.onStop()
    }

    override fun onDestroy() {
        delegate?.onDestroy(this)
        delegate = null
        super.onDestroy()
    }
}
