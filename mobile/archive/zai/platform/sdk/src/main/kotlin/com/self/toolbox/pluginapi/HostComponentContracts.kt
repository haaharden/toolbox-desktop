package com.self.toolbox.pluginapi

import android.accessibilityservice.AccessibilityService
import android.app.Service
import android.app.assist.AssistStructure
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.service.quicksettings.TileService
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import androidx.activity.ComponentActivity
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Resource IDs owned by `:platform:shell-components` and injected at `Application.onCreate()`
 * so plugins can reuse resources owned by the host components.
 */
object HostResourceIds {
    @Volatile
    var zaiNotificationIconRes: Int = 0

    @Volatile
    var todoNotificationIconRes: Int = 0

    @Volatile
    var zaiAssistThemeRes: Int = 0

    @Volatile
    var todoThemeRes: Int = 0
}

// ─── Activity & Service Delegation Contracts ─────────────────────────────

interface PluginActivityDelegate {
    fun onCreate(activity: ComponentActivity, savedInstanceState: Bundle?)
    fun onNewIntent(activity: ComponentActivity, intent: Intent) {}
    fun onResume(activity: ComponentActivity) {}
    fun onUserLeaveHint(activity: ComponentActivity) {}
    fun onPause(activity: ComponentActivity) {}
    fun onStop(activity: ComponentActivity) {}
    fun onDestroy(activity: ComponentActivity) {}
    fun onKeyDown(activity: ComponentActivity, keyCode: Int, event: KeyEvent?): Boolean = false
}

interface ZaiAssistActivityDelegateFactory {
    fun create(): PluginActivityDelegate
}

interface TodoStrongAlertDelegateFactory {
    fun create(): PluginActivityDelegate
}

object HostStrongAlertState {
    private val visibleTodoId = AtomicReference<String?>(null)

    fun markVisible(todoId: String?) {
        visibleTodoId.set(todoId?.takeIf { it.isNotBlank() })
    }

    fun clearIfMatching(todoId: String?) {
        if (todoId != null) {
            visibleTodoId.compareAndSet(todoId, null)
        }
    }

    fun isVisibleFor(todoId: String): Boolean = visibleTodoId.get() == todoId
}

interface TodoBackgroundServiceDelegate {
    fun onCreate(service: Service)
    fun onStartCommand(service: Service, intent: Intent?, flags: Int, startId: Int): Int
    fun onDestroy(service: Service)
}

interface ZaiAgentServiceDelegate {
    fun onCreate(service: Service)
    fun onStartCommand(service: Service, intent: Intent?, flags: Int, startId: Int): Int
    fun onDestroy(service: Service)
}

// ─── Broadcast & Widget Contracts ────────────────────────────────────────

interface TodoReminderBroadcastHandler {
    fun onReceive(context: Context, intent: Intent)
}

interface TodoBootBroadcastHandler {
    fun onReceive(context: Context, intent: Intent)
}

interface ZaiBootBroadcastHandler {
    fun onReceive(context: Context, intent: Intent?)
}

data class TodoWidgetRowItem(
    val title: String,
    val isUrgentRed: Boolean,
    val reminder: Reminder? = null,
) {
    data class Reminder(val time: String, val description: String, val strong: Boolean)
}

data class TodoWidgetSnapshot(
    val unlocks: Int = 0,
    val screenTime: String = "0m",
    val todayCount: Int = 0,
    val rows: List<TodoWidgetRowItem> = emptyList(),
)

interface TodoWidgetSnapshotProvider {
    fun buildSnapshot(nowMs: Long): TodoWidgetSnapshot
}

// ─── Voice Assistant & Quick Settings Tile Contracts ─────────────────────

interface ZaiVoiceAssistantHandler {
    fun onShow(context: Context, showFlags: Int, launchPrivileged: (Intent) -> Boolean)
    fun onHandleAssist(context: Context, assistStructure: AssistStructure?)
}

interface ZaiTileHandler {
    fun onClick(tileService: TileService)
}

// ─── Host-Owned Component Bridge (populated by shell-components) ─────────

interface HostComponentActions {
    val todoServiceRunning: StateFlow<Boolean>
    val zaiAgentServiceInstance: Service?

    fun startTodoService(context: Context)
    fun stopTodoService(context: Context)
    suspend fun updateTodoWidgets(context: Context)
    fun reminderReceiverIntent(context: Context, action: String): Intent
    fun strongAlertActivityIntent(context: Context): Intent

    fun startOrUpdateZaiAgentService(context: Context, status: String)
    fun stopZaiAgentService(context: Context)
    fun zaiAgentServiceIntent(context: Context, action: String): Intent
    fun zaiAssistActivityIntent(context: Context): Intent
}

object HostComponentBridge {
    @Volatile
    private var impl: HostComponentActions? = null

    fun attach(actions: HostComponentActions) {
        impl = actions
    }

    fun require(): HostComponentActions =
        impl ?: error("HostComponentBridge has not been initialized by ToolboxShellComponents")

    fun getOrNull(): HostComponentActions? = impl
}

// ─── Host-Owned Accessibility Bridge ─────────────────────────────────────

fun interface HostAccessibilityEventListener {
    fun onAccessibilityEvent(service: AccessibilityService, event: AccessibilityEvent)
}

interface HostAccessibilityConnectionListener {
    fun onServiceConnected(service: AccessibilityService) {}
    fun onServiceDisconnected() {}
}

object HostAccessibilityBridge {
    private val listenerLock = Any()
    private val eventListeners = CopyOnWriteArrayList<Pair<String, HostAccessibilityEventListener>>()
    private val connectionListeners = CopyOnWriteArrayList<Pair<String, HostAccessibilityConnectionListener>>()

    @Volatile
    var service: AccessibilityService? = null
        private set

    private val _isConnected = MutableStateFlow(false)
    val isConnected: StateFlow<Boolean> = _isConnected.asStateFlow()

    val eventSeq = AtomicLong(0L)

    @Volatile
    var lastEventUptimeMs: Long = 0L

    @Volatile
    var lastWindowChangeUptimeMs: Long = 0L

    @Volatile
    var lastEventPackage: String = ""

    fun registerEventListener(ownerPluginId: String, listener: HostAccessibilityEventListener) {
        synchronized(listenerLock) {
            if (eventListeners.none { (owner, registered) -> owner == ownerPluginId && registered === listener }) {
                eventListeners.add(ownerPluginId to listener)
            }
        }
    }

    fun registerConnectionListener(ownerPluginId: String, listener: HostAccessibilityConnectionListener) {
        synchronized(listenerLock) {
            if (connectionListeners.none { (owner, registered) -> owner == ownerPluginId && registered === listener }) {
                connectionListeners.add(ownerPluginId to listener)
            }
        }
    }

    fun unregisterOwnedBy(ownerPluginId: String) {
        synchronized(listenerLock) {
            eventListeners.removeIf { (owner, _) -> owner == ownerPluginId }
            connectionListeners.removeIf { (owner, _) -> owner == ownerPluginId }
        }
    }

    fun onServiceConnected(svc: AccessibilityService) {
        service = svc
        _isConnected.value = true
        for ((_, listener) in connectionListeners) {
            runCatching { listener.onServiceConnected(svc) }
        }
    }

    fun onServiceDisconnected(svc: AccessibilityService) {
        if (service !== svc) return
        service = null
        _isConnected.value = false
        for ((_, listener) in connectionListeners) {
            runCatching { listener.onServiceDisconnected() }
        }
    }

    fun dispatchEvent(service: AccessibilityService, event: AccessibilityEvent) {
        recordEvent(
            uptimeMs = SystemClock.uptimeMillis(),
            packageName = event.packageName?.toString(),
            isWindowStateChanged = event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED,
        )
        for ((_, listener) in eventListeners) {
            runCatching { listener.onAccessibilityEvent(service, event) }
        }
    }

    fun recordEvent(uptimeMs: Long, packageName: String?, isWindowStateChanged: Boolean) {
        lastEventUptimeMs = uptimeMs
        eventSeq.incrementAndGet()
        if (!packageName.isNullOrBlank()) {
            if (isWindowStateChanged) {
                lastWindowChangeUptimeMs = uptimeMs
                lastEventPackage = packageName
            } else if (lastEventPackage.isBlank()) {
                lastEventPackage = packageName
            }
        }
    }

    fun isReallyConnected(): Boolean {
        val svc = service ?: return false
        return runCatching { svc.serviceInfo != null }.getOrDefault(false)
    }
}

// ─── Host-Owned Notification Listener Bridge ─────────────────────────────

data class HostNotificationItem(
    val packageName: String,
    val title: String,
    val text: String,
    val postTimeMs: Long,
)

interface HostNotificationProvider {
    fun snapshotRecentNotifications(limit: Int): List<HostNotificationItem>
}

object HostNotificationListenerBridge {
    @Volatile
    private var provider: HostNotificationProvider? = null

    private val _isConnected = MutableStateFlow(false)
    val isConnected: StateFlow<Boolean> = _isConnected.asStateFlow()

    fun attach(source: HostNotificationProvider) {
        provider = source
        _isConnected.value = true
    }

    fun detach(source: HostNotificationProvider) {
        if (provider === source) {
            provider = null
        }
        _isConnected.value = false
    }

    fun snapshotRecentNotifications(limit: Int = 25): List<HostNotificationItem> =
        provider?.snapshotRecentNotifications(limit).orEmpty()
}

// ─── Host-Owned Shizuku / Shell Bridge ───────────────────────────────────

data class HostShellStatus(
    val installed: Boolean = false,
    val binderAlive: Boolean = false,
    val permissionGranted: Boolean = false,
    val serviceBound: Boolean = false,
    val uid: Int = -1,
) {
    val isReady: Boolean get() = binderAlive && permissionGranted && serviceBound
    val identityLabel: String
        get() = when (uid) {
            0 -> "Root (UID 0)"
            2000 -> "ADB Shell (UID 2000)"
            else -> if (serviceBound) "UID $uid" else "未连接"
        }
}

interface HostShellBridge {
    val status: StateFlow<HostShellStatus>
    fun register()
    fun refreshStatus()
    fun requestPermission(): Boolean
    fun bindAsync()
    suspend fun ensureConnected(): Boolean
    suspend fun exec(command: String, timeoutMs: Int = 10_000): Result<String>
    suspend fun installApk(apk: File): Result<Unit>
    suspend fun screencapPng(): Result<ByteArray>
}
