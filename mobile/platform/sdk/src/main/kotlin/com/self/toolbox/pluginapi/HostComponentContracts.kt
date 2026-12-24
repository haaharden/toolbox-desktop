package com.self.toolbox.pluginapi

import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import kotlinx.coroutines.flow.StateFlow
import java.io.File
import java.util.concurrent.atomic.AtomicReference

/**
 * Resource IDs owned by `:platform:shell-components` and injected at `Application.onCreate()`
 * so plugins can reuse resources owned by the host components.
 */
object HostResourceIds {
    @Volatile
    var todoNotificationIconRes: Int = 0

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

// ─── Broadcast & Widget Contracts ────────────────────────────────────────

interface TodoReminderBroadcastHandler {
    fun onReceive(context: Context, intent: Intent)
}

interface TodoBootBroadcastHandler {
    fun onReceive(context: Context, intent: Intent)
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

// ─── Host-Owned Component Bridge (populated by shell-components) ─────────

interface HostComponentActions {
    val todoServiceRunning: StateFlow<Boolean>

    fun startTodoService(context: Context)
    fun stopTodoService(context: Context)
    suspend fun updateTodoWidgets(context: Context)
    fun reminderReceiverIntent(context: Context, action: String): Intent
    fun strongAlertActivityIntent(context: Context): Intent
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
