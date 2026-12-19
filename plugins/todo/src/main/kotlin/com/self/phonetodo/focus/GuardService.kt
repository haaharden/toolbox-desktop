package com.self.phonetodo.focus

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.provider.MediaStore
import android.view.accessibility.AccessibilityEvent
import com.self.phonetodo.domain.focus.*
import com.self.toolbox.pluginapi.findToolboxService

@Suppress("DEPRECATION")
internal fun Context.protectedHandlers(): Set<String> = buildSet {
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    val actions = listOf(home, Intent(Intent.ACTION_DIAL, Uri.parse("tel:")),
        Intent(MediaStore.ACTION_IMAGE_CAPTURE), Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0")),
        Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName")),
        Intent(android.provider.Settings.ACTION_SETTINGS), Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay")))
    for (intent in actions) packageManager.queryIntentActivities(intent, 0).forEach { add(it.activityInfo.packageName) }
    add(packageName)
    addAll(getSystemService(android.view.inputmethod.InputMethodManager::class.java).inputMethodList.map { it.packageName })
}

@Suppress("DEPRECATION")
internal fun Context.eligible(pkg: String, protected: Set<String> = protectedHandlers()) =
    !sensitive(pkg) && pkg !in protected && runCatching {
        val info = packageManager.getApplicationInfo(pkg, 0)
        val name = packageManager.getApplicationLabel(info).toString()
        info.flags and ApplicationInfo.FLAG_SYSTEM == 0 && packageManager.getLaunchIntentForPackage(pkg) != null &&
            !Regex("银行|钱包|支付|地图|导航|相机|电话|急救|设置|权限|桌面|输入法|密码|认证|金融|安全中心").containsMatchIn(name)
    }.getOrDefault(false)

/** Only window state metadata. No content, screenshots or gestures. */
class GuardService : AccessibilityService() {
    companion object {
        @Volatile internal var instance: GuardService? = null
    }

    @Volatile internal var available = false
    private val repo get() = findToolboxService<FocusRepository>()

    override fun onServiceConnected() {
        instance = this
        available = true
        repo?.refresh()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val owner = repo ?: return
        if (!available) {
            available = true
            owner.refresh()
        }
        owner.reminders?.window(event.packageName?.toString().orEmpty(), event.className?.toString())
    }

    override fun onInterrupt() {
        available = false
        repo?.let {
            it.reminders?.lostPermission()
            it.guardInterrupted()
            it.refresh()
        }
    }

    private fun disconnect() {
        if (instance !== this) return
        instance = null
        onInterrupt()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        disconnect()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        disconnect()
        super.onDestroy()
    }
}
