package com.self.zai.pi

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Watchdog & automatic rollback guard for a single WebView boot lifecycle.
 *
 * When booting a hot-updated `host.js`, monitors for:
 * 1. Startup timeout without receiving `ready`
 * 2. Protocol mismatch (`ready.bridgeVersion != expectedBridgeVersion`)
 * 3. WebView renderer crash (`onRenderProcessGone`)
 * 4. Fatal pre-ready initialization errors
 *
 * Guarantees rollback fires at most once per boot attempt and never enters a rollback loop.
 */
internal class PiHostBootGuard(
    private val scope: CoroutineScope,
    private val expectedBridgeVersion: Int = PiBridgeCodec.PI_HOST_BRIDGE_VERSION,
    private val startupTimeoutMs: Long = DEFAULT_STARTUP_TIMEOUT_MS,
    private val onRollbackToBuiltIn: (failedSha256: String, reason: String) -> Unit,
) {
    private val lock = Any()
    private var activeBootId: Long = 0L
    private var activeHotSha256: String? = null
    private var readyAccepted: Boolean = false
    private var rolledBack: Boolean = false
    private var watchdogJob: Job? = null

    fun beginBoot(bootId: Long, hotBundleSha256: String?) {
        val jobToStart: Boolean
        synchronized(lock) {
            watchdogJob?.cancel()
            watchdogJob = null
            activeBootId = bootId
            activeHotSha256 = hotBundleSha256
            readyAccepted = false
            rolledBack = false
            jobToStart = hotBundleSha256 != null
        }
        if (jobToStart) {
            val job = scope.launch {
                delay(startupTimeoutMs)
                triggerRollbackIfActive(bootId, "热更新引擎启动超时（>${startupTimeoutMs / 1000}秒）")
            }
            synchronized(lock) {
                if (activeBootId == bootId && !readyAccepted && !rolledBack) {
                    watchdogJob = job
                } else {
                    job.cancel()
                }
            }
        }
    }

    /**
     * Validates an incoming `ready` event for [bootId].
     * Returns `true` if accepted; returns `false` and triggers rollback if a hot-updated bundle
     * violates the bridge protocol version lock.
     */
    fun onReadyReceived(bootId: Long, bridgeVersion: Int?): Boolean {
        val mismatchReason: String?
        synchronized(lock) {
            if (bootId != activeBootId || rolledBack) return false
            val hotSha = activeHotSha256
            if (hotSha != null && bridgeVersion != expectedBridgeVersion) {
                mismatchReason = "热更新协议版本不匹配（收到 ${bridgeVersion ?: "缺失"}，需要 $expectedBridgeVersion）"
            } else {
                mismatchReason = null
                readyAccepted = true
                watchdogJob?.cancel()
                watchdogJob = null
            }
        }
        if (mismatchReason != null) {
            triggerRollbackIfActive(bootId, mismatchReason)
            return false
        }
        return true
    }

    /**
     * Handles a WebView renderer crash. Returns `true` if a hot-updated bundle was active and
     * rollback to built-in was triggered; `false` if built-in was running (caller should do normal rebuild).
     */
    fun onRenderProcessGone(bootId: Long): Boolean =
        triggerRollbackIfActive(bootId, "热更新引擎渲染进程崩溃", allowAfterReady = true)

    /**
     * Handles a fatal JS / loading error prior to `ready`.
     * Returns `true` if rollback was triggered.
     */
    fun onFatalPreReadyError(bootId: Long, detail: String): Boolean =
        triggerRollbackIfActive(bootId, "热更新引擎初始化异常：${detail.take(120)}", allowAfterReady = false)

    fun cancel() {
        synchronized(lock) {
            watchdogJob?.cancel()
            watchdogJob = null
            activeBootId = -1L
            activeHotSha256 = null
        }
    }

    private fun triggerRollbackIfActive(
        bootId: Long,
        reason: String,
        allowAfterReady: Boolean = false,
    ): Boolean {
        val failedSha: String = synchronized(lock) {
            if (bootId != activeBootId || rolledBack) return false
            if (!allowAfterReady && readyAccepted) return false
            val sha = activeHotSha256 ?: return false
            rolledBack = true
            watchdogJob?.cancel()
            watchdogJob = null
            sha
        }
        onRollbackToBuiltIn(failedSha, reason)
        return true
    }

    companion object {
        const val DEFAULT_STARTUP_TIMEOUT_MS = 10_000L
    }
}
