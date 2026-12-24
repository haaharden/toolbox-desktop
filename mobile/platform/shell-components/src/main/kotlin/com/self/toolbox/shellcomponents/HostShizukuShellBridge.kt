package com.self.toolbox.shellcomponents

import android.content.ComponentName
import android.content.Context
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.IBinder
import android.os.ParcelFileDescriptor
import com.self.toolbox.pluginapi.HostShellBridge
import com.self.toolbox.pluginapi.HostShellStatus
import com.self.zai.shell.IZaiShellService
import com.self.zai.shell.ZaiShellService
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import rikka.shizuku.Shizuku
import java.io.File

/**
 * Host-owned Shizuku UserService bridge.
 * Lives in `:platform:shell-components` because Shizuku loads `ZaiShellService` directly from
 * the installed host APK. Exposed to all plugins & Toolbox Update Center via [HostShellBridge].
 */
internal class HostShizukuShellBridge(private val context: Context) : HostShellBridge {

    private val _status = MutableStateFlow(HostShellStatus())
    override val status: StateFlow<HostShellStatus> = _status.asStateFlow()

    private val bindMutex = Mutex()
    private var registered = false

    @Volatile
    private var shellService: IZaiShellService? = null

    @Volatile
    private var pendingBind: CompletableDeferred<IZaiShellService?>? = null

    private val userServiceArgs by lazy {
        Shizuku.UserServiceArgs(
            ComponentName(context.packageName, ZaiShellService::class.java.name),
        )
            .daemon(false)
            .processNameSuffix("shell_service")
            .debuggable(BuildConfig.DEBUG)
            .version(BuildConfig.VERSION_CODE)
    }

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val stub = service?.let { IZaiShellService.Stub.asInterface(it) }
            shellService = stub
            val uid = runCatching { stub?.uid ?: -1 }.getOrDefault(-1)
            refreshStatusInternal(boundOverride = stub != null, uidOverride = uid)
            pendingBind?.complete(stub)
            pendingBind = null
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            shellService = null
            refreshStatusInternal(boundOverride = false, uidOverride = -1)
        }
    }

    private val binderReceivedListener = Shizuku.OnBinderReceivedListener {
        refreshStatus()
        if (hasPermission()) {
            bindAsync()
        }
    }

    private val binderDeadListener = Shizuku.OnBinderDeadListener {
        shellService = null
        refreshStatusInternal(boundOverride = false, uidOverride = -1)
    }

    private val permissionListener = Shizuku.OnRequestPermissionResultListener { requestCode, grantResult ->
        if (requestCode == REQ_CODE_SHIZUKU) {
            refreshStatus()
            if (grantResult == PackageManager.PERMISSION_GRANTED) {
                bindAsync()
            }
        }
    }

    @Synchronized
    override fun register() {
        if (!registered) {
            registered = true
            runCatching {
                Shizuku.addBinderReceivedListenerSticky(binderReceivedListener)
                Shizuku.addBinderDeadListener(binderDeadListener)
                Shizuku.addRequestPermissionResultListener(permissionListener)
            }
        }
        refreshStatus()
        if (isBinderAlive() && hasPermission()) {
            bindAsync()
        }
    }

    override fun refreshStatus() {
        refreshStatusInternal(boundOverride = null, uidOverride = null)
    }

    private fun refreshStatusInternal(boundOverride: Boolean?, uidOverride: Int?) {
        val installed = isShizukuAppInstalled()
        val binder = isBinderAlive()
        val granted = binder && hasPermission()
        val aliveService = shellService?.takeIf { it.asBinder().isBinderAlive }
        val bound = boundOverride ?: (aliveService != null)
        val uid = uidOverride ?: if (bound) runCatching { aliveService?.uid ?: -1 }.getOrDefault(-1) else -1
        _status.value = HostShellStatus(
            installed = installed,
            binderAlive = binder,
            permissionGranted = granted,
            serviceBound = bound,
            uid = uid,
        )
    }

    override fun requestPermission(): Boolean {
        if (!isBinderAlive()) {
            refreshStatus()
            return false
        }
        if (hasPermission()) {
            bindAsync()
            return true
        }
        return runCatching {
            Shizuku.requestPermission(REQ_CODE_SHIZUKU)
            true
        }.getOrDefault(false)
    }

    override fun bindAsync() {
        if (!isBinderAlive() || !hasPermission()) return
        if (shellService?.asBinder()?.isBinderAlive == true) return
        runCatching {
            Shizuku.bindUserService(userServiceArgs, serviceConnection)
        }
    }

    override suspend fun ensureConnected(): Boolean = ensureService() != null

    private suspend fun ensureService(): IZaiShellService? = withContext(Dispatchers.IO) {
        shellService?.takeIf { it.asBinder().isBinderAlive }?.let { return@withContext it }
        if (!isBinderAlive() || !hasPermission()) {
            refreshStatusInternal(boundOverride = false, uidOverride = -1)
            return@withContext null
        }
        bindMutex.withLock {
            shellService?.takeIf { it.asBinder().isBinderAlive }?.let { return@withLock it }
            val deferred = CompletableDeferred<IZaiShellService?>()
            pendingBind = deferred
            val requested = runCatching {
                Shizuku.bindUserService(userServiceArgs, serviceConnection)
                true
            }.getOrDefault(false)
            if (!requested) {
                pendingBind = null
                return@withLock null
            }
            withTimeoutOrNull(5_000L) { deferred.await() }
        }
    }

    override suspend fun exec(command: String, timeoutMs: Int): Result<String> = withContext(Dispatchers.IO) {
        val svc = ensureService()
            ?: return@withContext Result.failure(IllegalStateException("Shizuku 未连接或未授权"))
        val raw = runCatching { svc.exec(command, timeoutMs) }
            .getOrElse { e ->
                shellService = null
                refreshStatusInternal(boundOverride = false, uidOverride = -1)
                return@withContext Result.failure(e)
            }
        if (raw.startsWith("ERR_")) {
            Result.failure(IllegalStateException(raw))
        } else {
            Result.success(raw)
        }
    }

    override suspend fun installApk(apk: File): Result<Unit> = withContext(Dispatchers.IO) {
        val svc = ensureService()
            ?: return@withContext Result.failure(IllegalStateException("Shizuku 未连接或未授权"))
        runCatching {
            // The shell UID cannot open the app's private cache by path. Pass the open file instead.
            val output = ParcelFileDescriptor.open(apk, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
                svc.installApk(fd, apk.length())
            }
            check(output.lineSequence().any { it.trim() == "Success" }) {
                output.ifBlank { "Shizuku 安装失败" }
            }
        }
    }

    override suspend fun screencapPng(): Result<ByteArray> = withContext(Dispatchers.IO) {
        val svc = ensureService()
            ?: return@withContext Result.failure(IllegalStateException("Shizuku 未连接或未授权"))
        runCatching { svc.screencapPng() ?: ByteArray(0) }
    }

    private fun isBinderAlive(): Boolean = runCatching { Shizuku.pingBinder() }.getOrDefault(false)

    private fun hasPermission(): Boolean = runCatching {
        Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
    }.getOrDefault(false)

    private fun isShizukuAppInstalled(): Boolean = runCatching {
        context.packageManager.getPackageInfo("moe.shizuku.privileged.api", 0)
        true
    }.getOrDefault(false)

    companion object {
        const val REQ_CODE_SHIZUKU = 9101
    }
}
