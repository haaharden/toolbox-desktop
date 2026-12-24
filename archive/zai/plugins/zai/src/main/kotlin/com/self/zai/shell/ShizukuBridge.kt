package com.self.zai.shell

import android.content.Context
import com.self.toolbox.pluginapi.HostShellBridge
import com.self.toolbox.pluginapi.HostShellStatus
import com.self.toolbox.pluginapi.findToolboxService
import com.self.zai.permission.DevicePermissionHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import java.io.File

typealias ShizukuStatus = HostShellStatus

/**
 * Plugin-side shell helper wrapping Toolbox's host-owned [HostShellBridge] (Shizuku UserService).
 * Keeps Shizuku and AIDL dependencies out of `:plugins:zai`.
 */
class ShizukuBridge(private val context: Context) {

    private val fallbackStatus = MutableStateFlow(HostShellStatus())

    private fun hostBridge(): HostShellBridge? =
        context.findToolboxService<HostShellBridge>()

    val status: StateFlow<ShizukuStatus>
        get() = hostBridge()?.status ?: fallbackStatus

    fun register() {
        hostBridge()?.register()
    }

    fun refreshStatus() {
        hostBridge()?.refreshStatus()
    }

    fun requestPermission(): Boolean =
        hostBridge()?.requestPermission() ?: false

    fun bindAsync() {
        hostBridge()?.bindAsync()
    }

    suspend fun ensureConnected(): Boolean =
        hostBridge()?.ensureConnected() ?: false

    suspend fun exec(command: String, timeoutMs: Int = 10_000): Result<String> {
        val bridge = hostBridge()
            ?: return Result.failure(IllegalStateException("宿主 Shell 能力不可用"))
        return bridge.exec(command, timeoutMs)
    }

    suspend fun tap(x: Int, y: Int): Result<String> = exec("input tap $x $y")

    suspend fun longPress(x: Int, y: Int, durationMs: Int = 700): Result<String> =
        exec("input swipe $x $y $x $y $durationMs")

    suspend fun swipe(x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int = 350): Result<String> =
        exec("input swipe $x1 $y1 $x2 $y2 $durationMs")

    suspend fun keyEvent(keyCode: Int): Result<String> = exec("input keyevent $keyCode")

    suspend fun inputTextAscii(text: String): Result<String> {
        val escaped = text
            .replace("\\", "\\\\")
            .replace(" ", "%s")
            .replace("\"", "\\\"")
            .replace("'", "\\'")
            .replace("&", "\\&")
            .replace("(", "\\(")
            .replace(")", "\\)")
            .replace("<", "\\<")
            .replace(">", "\\>")
            .replace(";", "\\;")
        return exec("input text \"$escaped\"")
    }

    suspend fun screencapToFile(file: File): Result<File> = withContext(Dispatchers.IO) {
        file.parentFile?.mkdirs()
        if (file.exists()) file.delete()
        val path = shellQuote(file.absolutePath)
        val res = exec("screencap -p $path", timeoutMs = 8_000)
        if (res.isSuccess && file.exists() && file.length() > 100) {
            Result.success(file)
        } else {
            Result.failure(res.exceptionOrNull() ?: IllegalStateException("Shizuku 截屏写入失败"))
        }
    }

    suspend fun dumpUiXmlToFile(file: File): Result<String> = withContext(Dispatchers.IO) {
        file.parentFile?.mkdirs()
        if (file.exists()) file.delete()
        val path = shellQuote(file.absolutePath)
        val res = exec("uiautomator dump $path", timeoutMs = 10_000)
        if (res.isSuccess && file.exists() && file.length() > 20) {
            Result.success(file.readText(Charsets.UTF_8))
        } else {
            Result.failure(res.exceptionOrNull() ?: IllegalStateException("uiautomator dump 失败"))
        }
    }

    suspend fun getTopPackageName(): String? {
        val out = exec("dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -n 4", 4_000).getOrNull()
            ?: return null
        val match = Regex("([a-zA-Z0-9_]+(?:\\.[a-zA-Z0-9_]+)+)/").find(out)
        return match?.groupValues?.getOrNull(1)
    }

    suspend fun launchPackage(packageName: String): Result<String> =
        exec("monkey -p ${shellQuote(packageName)} -c android.intent.category.LAUNCHER 1", 6_000)

    suspend fun grantWriteSecureSettings(packageName: String = context.packageName): Result<Unit> =
        exec("pm grant ${shellQuote(packageName)} android.permission.WRITE_SECURE_SETTINGS", 5_000)
            .map { Unit }

    suspend fun activateDefaultAssistant(
        packageName: String = context.packageName,
        externalRecognitionComponent: String? = null,
    ): Result<Unit> {
        val currentRecognition = exec("settings get secure voice_recognition_service", 4_000)
            .getOrNull()?.trim().orEmpty()
        val shouldSetExternalAsr = !externalRecognitionComponent.isNullOrBlank() &&
            (currentRecognition.isEmpty() ||
                currentRecognition.equals("null", ignoreCase = true) ||
                currentRecognition.startsWith("$packageName/"))
        val commands = DevicePermissionHelper.buildShizukuActivateAssistantCommands(
            packageName = packageName,
            externalRecognitionComponent = if (shouldSetExternalAsr) externalRecognitionComponent else null,
        )
        // Best-effort role holder assignment (succeeds on Android 10+ AOSP/HyperOS).
        runCatching { exec(commands.first(), 5_000) }
        val secureWriteRes = exec(commands[1], 5_000)
        if (commands.size > 2) {
            runCatching { exec(commands[2], 4_000) }
        }
        return secureWriteRes.map { Unit }
    }

    suspend fun restoreAccessibilityService(
        fullComponent: String,
        shortComponent: String = fullComponent,
        forceRebind: Boolean = true,
    ): Result<Unit> {
        val currentRaw = exec("settings get secure enabled_accessibility_services", 4_000)
            .getOrElse { return Result.failure(it) }
            .trim()
        val plan = DevicePermissionHelper.buildAccessibilityRestorePlan(
            rawEnabledServices = currentRaw,
            fullComponent = fullComponent,
            shortComponent = shortComponent,
        )
        if (plan.alreadyPresent && forceRebind) {
            val clearCmd = if (plan.withoutSelf.isEmpty()) {
                "settings delete secure enabled_accessibility_services"
            } else {
                "settings put secure enabled_accessibility_services ${shellQuote(plan.withoutSelf)}"
            }
            exec(clearCmd, 4_000).getOrElse { return Result.failure(it) }
            delay(180L)
        }
        val putRes = exec(
            "settings put secure enabled_accessibility_services ${shellQuote(plan.withSelf)} && settings put secure accessibility_enabled 1",
            5_000,
        )
        return putRes.map { Unit }
    }

    private fun shellQuote(s: String): String = "'${s.replace("'", "'\"'\"'")}'"
}
