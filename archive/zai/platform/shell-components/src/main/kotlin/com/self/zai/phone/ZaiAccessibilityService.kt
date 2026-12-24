package com.self.zai.phone

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import com.self.toolbox.pluginapi.HostAccessibilityBridge

/**
 * Host-owned AccessibilityService stub preserving the exact registered component name so existing
 * user Accessibility permission survives all plugin updates and host upgrades untouched.
 */
class ZaiAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        HostAccessibilityBridge.onServiceConnected(this)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        HostAccessibilityBridge.dispatchEvent(this, event)
    }

    override fun onInterrupt() = Unit

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        HostAccessibilityBridge.onServiceDisconnected(this)
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        HostAccessibilityBridge.onServiceDisconnected(this)
        super.onDestroy()
    }
}
