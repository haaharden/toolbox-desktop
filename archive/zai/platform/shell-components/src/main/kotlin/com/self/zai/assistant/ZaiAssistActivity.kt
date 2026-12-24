package com.self.zai.assistant

import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import com.self.toolbox.pluginapi.PluginActivityDelegate
import com.self.toolbox.pluginapi.ZaiAssistActivityDelegateFactory
import com.self.toolbox.pluginapi.findToolboxService

/**
 * Host-owned translucent digital assistant Activity stub (`ACTION_ASSIST` / `ACTION_VOICE_ASSIST`).
 * Delegates full UI, speech recognition, screen capture, and lockscreen logic to the loaded Zai plugin.
 */
class ZaiAssistActivity : ComponentActivity() {

    private var delegate: PluginActivityDelegate? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val created = findToolboxService<ZaiAssistActivityDelegateFactory>()?.create()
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

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        delegate?.onUserLeaveHint(this)
    }

    override fun onPause() {
        delegate?.onPause(this)
        super.onPause()
    }

    override fun onStop() {
        delegate?.onStop(this)
        super.onStop()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (delegate?.onKeyDown(this, keyCode, event) == true) return true
        return super.onKeyDown(keyCode, event)
    }

    override fun onDestroy() {
        delegate?.onDestroy(this)
        delegate = null
        super.onDestroy()
    }
}
