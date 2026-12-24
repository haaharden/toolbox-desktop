package com.self.zai.assistant

import android.Manifest
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import com.self.toolbox.pluginapi.PluginActivityDelegate
import com.self.toolbox.pluginapi.findToolboxService
import com.self.zai.di.AppContainer
import com.self.zai.di.ZaiContainerProvider
import com.self.zai.model.CapturedScreenContext
import com.self.zai.model.MessageRole
import com.self.zai.model.VoiceListenState
import com.self.zai.model.ZaiComponentNames
import com.self.zai.permission.DevicePermissionHelper
import com.self.zai.phone.ZaiAccessibilityDriver
import com.self.zai.ui.theme.ZaiTheme
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Plugin-side delegate for the host-owned `ZaiAssistActivity` stub.
 */
class ZaiAssistActivityDelegate : PluginActivityDelegate {

    private var activityRef: ComponentActivity? = null
    private var audioPermLauncher: ActivityResultLauncher<String>? = null
    private var speechController: VoiceSpeechController? = null
    private var inputTextState = mutableStateOf("")
    private var attachScreenState = mutableStateOf(false)
    private var visibleState = mutableStateOf(true)
    private var overlaySessionId = mutableStateOf<String?>(null)
    private var overlayStartIndex = mutableStateOf<Int?>(null)
    private var invokedAtMs = mutableStateOf(System.currentTimeMillis())
    private var isResumedState = mutableStateOf(false)
    private var lastAutoListenedInvocationMs: Long = -1L
    private var lastSpokenMessageId: String? = null
    private var suppressAutoDismissUntilMs: Long = 0L
    private var systemReceiverRegistered: Boolean = false
    private var unlockRequesterRef: (suspend (String) -> Boolean)? = null

    private val systemDismissReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_SCREEN_OFF -> dismissCleanly()
                @Suppress("DEPRECATION")
                Intent.ACTION_CLOSE_SYSTEM_DIALOGS -> {
                    val reason = intent.getStringExtra("reason").orEmpty()
                    if (reason in SYSTEM_DISMISS_REASONS) {
                        dismissCleanly()
                    }
                }
            }
        }
    }

    override fun onCreate(activity: ComponentActivity, savedInstanceState: Bundle?) {
        activityRef = activity
        disableTransitionAnimation(activity)
        activity.enableEdgeToEdge()
        registerSystemDismissReceiver(activity)

        audioPermLauncher = activity.registerForActivityResult(
            ActivityResultContracts.RequestPermission(),
        ) { granted ->
            suppressAutoDismissUntilMs = 0L
            if (granted) {
                speechController?.startListening()
            } else {
                Toast.makeText(activity, "需要麦克风权限才能语音提问", Toast.LENGTH_SHORT).show()
            }
        }

        val container = activity.findToolboxService<ZaiContainerProvider>()?.container ?: run {
            activity.finish()
            return
        }
        val bridge = container.assistantSessionBridge
        container.deviceHealthCoordinator.ensureHealthyOnForeground()
        val settings = container.sessionRepository.settings.value

        val unlockHandler: suspend (String) -> Boolean = { reason -> requestUnlockForSensitiveTool(activity, reason) }
        unlockRequesterRef = unlockHandler
        bridge.lockscreenUnlockRequester = unlockHandler

        if (isDeviceLocked(activity)) {
            bridge.clearScreenContext()
            attachScreenState.value = false
        } else {
            captureScreenIfMissing(activity, container)
            attachScreenState.value = settings.assistantAttachScreenDefault &&
                bridge.currentValidScreenContext() != null
        }
        prepareOverlaySession(activity, container)
        bridge.overlayOpenedAtMs = System.currentTimeMillis()

        val controller = VoiceSpeechController(
            context = activity,
            onPartialTranscript = { partial -> inputTextState.value = partial },
            onFinalTranscript = { finalText ->
                inputTextState.value = finalText
                dispatchCurrentPrompt(activity, container)
            },
            onErrorMessage = { msg ->
                Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show()
            },
        )
        speechController = controller

        activity.setContent {
            val liveSettings by container.sessionRepository.settings.collectAsState()
            val sessions by container.sessionRepository.sessions.collectAsState()
            val activeSessionId by container.agentCoordinator.activeSessionId.collectAsState()
            val providers by container.agentRuntime.providers.collectAsState()
            val piReady by container.agentRuntime.isReady.collectAsState()
            val isRunning by container.agentCoordinator.isRunning.collectAsState()
            val liveStepLabel by container.agentCoordinator.liveStepLabel.collectAsState()
            val pendingConfirmation by container.agentCoordinator.phoneController.pendingConfirmation.collectAsState()
            val capturedScreen by bridge.screenContext.collectAsState()
            val listenState by controller.listenState.collectAsState()
            val rmsDb by controller.rmsDb.collectAsState()
            val isSpeaking by controller.isSpeaking.collectAsState()

            val activeSession = remember(sessions, activeSessionId) {
                sessions.firstOrNull { it.id == activeSessionId } ?: container.agentCoordinator.currentSession()
            }
            val sessionModel = remember(providers, activeSession.providerId, activeSession.modelId, liveSettings.activeModelId) {
                container.modelSelectionManager.sessionModelOption(activeSession)
            }

            val startIdx = if (overlaySessionId.value == activeSession.id) overlayStartIndex.value else null
            val overlayMessages = remember(activeSession.messages, startIdx) {
                if (startIdx == null || startIdx >= activeSession.messages.size) {
                    emptyList()
                } else {
                    activeSession.messages.subList(startIdx.coerceAtLeast(0), activeSession.messages.size)
                }
            }

            LaunchedEffect(Unit) {
                bridge.dismissOverlayRequests.collect {
                    dismissCleanly()
                }
            }

            var wasRunning by remember { mutableStateOf(false) }
            LaunchedEffect(isRunning, activeSession.messages.lastOrNull()?.id) {
                if (wasRunning && !isRunning && overlayMessages.isNotEmpty()) {
                    val lastReply = overlayMessages.lastOrNull { it.role == MessageRole.ASSISTANT }
                    if (lastReply != null && !lastReply.isError && lastReply.text.isNotBlank() && lastReply.id != lastSpokenMessageId) {
                        lastSpokenMessageId = lastReply.id
                        speechController?.speakIfEligible(lastReply.text, liveSettings.assistantTtsMode)
                    }
                }
                wasRunning = isRunning
            }

            LaunchedEffect(invokedAtMs.value, isResumedState.value) {
                val invocationToken = invokedAtMs.value
                if (isResumedState.value &&
                    lastAutoListenedInvocationMs != invocationToken &&
                    liveSettings.assistantAutoListen &&
                    DevicePermissionHelper.hasAudioPermission(activity) &&
                    !container.agentCoordinator.isRunning.value
                ) {
                    delay(180L)
                    if (!activity.isFinishing && !activity.isDestroyed && isResumedState.value && lastAutoListenedInvocationMs != invocationToken) {
                        lastAutoListenedInvocationMs = invocationToken
                        speechController?.startListening()
                    }
                }
            }

            ZaiTheme(themeMode = liveSettings.themeMode) {
                AssistantOverlayScreen(
                    visible = visibleState.value,
                    model = sessionModel,
                    piReady = piReady,
                    isRunning = isRunning,
                    liveStepLabel = liveStepLabel,
                    listenState = listenState,
                    rmsDb = rmsDb,
                    isSpeaking = isSpeaking,
                    inputText = inputTextState.value,
                    onInputChange = { next ->
                        if (controller.listenState.value == VoiceListenState.LISTENING) {
                            controller.cancelListening()
                        }
                        inputTextState.value = next
                    },
                    onCancelMic = { controller.cancelListening() },
                    attachScreen = attachScreenState.value,
                    capturedScreen = capturedScreen,
                    onToggleAttachScreen = {
                        if (isDeviceLocked(activity)) {
                            attachScreenState.value = false
                            Toast.makeText(activity, "锁屏状态下无法附带屏幕，请先解锁", Toast.LENGTH_SHORT).show()
                        } else {
                            attachScreenState.value = !attachScreenState.value
                        }
                    },
                    overlayMessages = overlayMessages,
                    pendingConfirmation = pendingConfirmation,
                    onSend = { dispatchCurrentPrompt(activity, container) },
                    onStopRun = {
                        speechController?.stopSpeaking()
                        container.agentCoordinator.stopActiveRun()
                    },
                    onToggleMic = {
                        val sc = speechController ?: return@AssistantOverlayScreen
                        if (sc.listenState.value == VoiceListenState.LISTENING) {
                            sc.stopListening()
                        } else if (DevicePermissionHelper.hasAudioPermission(activity)) {
                            sc.startListening()
                        } else {
                            suppressAutoDismissUntilMs = System.currentTimeMillis() + 10_000L
                            audioPermLauncher?.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    },
                    onToggleSpeakLatest = {
                        val sc = speechController ?: return@AssistantOverlayScreen
                        if (sc.isSpeaking.value) {
                            sc.stopSpeaking()
                        } else {
                            val latest = overlayMessages.lastOrNull { it.role == MessageRole.ASSISTANT }?.text.orEmpty()
                            if (latest.isNotBlank()) sc.speakNow(latest)
                        }
                    },
                    onNewOverlayChat = {
                        speechController?.stopSpeaking()
                        val created = container.agentCoordinator.startNewSession()
                        overlaySessionId.value = created.id
                        overlayStartIndex.value = 0
                        inputTextState.value = ""
                    },
                    onExpandFullApp = { expandToFullApp(activity) },
                    onResolveConfirmation = { callId, allow ->
                        container.agentCoordinator.phoneController.resolveConfirmation(callId, allow)
                    },
                    onDismiss = { dismissCleanly() },
                )
            }
        }
    }

    private fun containerOrNull(activity: ComponentActivity): AppContainer? =
        activity.findToolboxService<ZaiContainerProvider>()?.container

    override fun onNewIntent(activity: ComponentActivity, intent: Intent) {
        val container = containerOrNull(activity) ?: return
        val bridge = container.assistantSessionBridge
        if (intent.getBooleanExtra(ZaiComponentNames.EXTRA_FROM_ASSISTANT, false) &&
            bridge.shouldToggleDismissOnReinvoke()
        ) {
            dismissCleanly()
            return
        }
        container.deviceHealthCoordinator.ensureHealthyOnForeground()
        visibleState.value = true
        bridge.overlayOpenedAtMs = System.currentTimeMillis()
        if (isDeviceLocked(activity)) {
            bridge.clearScreenContext()
            attachScreenState.value = false
        } else {
            captureScreenIfMissing(activity, container)
        }
        prepareOverlaySession(activity, container)
        invokedAtMs.value = System.currentTimeMillis()
    }

    override fun onResume(activity: ComponentActivity) {
        isResumedState.value = true
        containerOrNull(activity)?.assistantSessionBridge?.isOverlayVisible = true
    }

    override fun onUserLeaveHint(activity: ComponentActivity) {
        val now = System.currentTimeMillis()
        val openedAt = containerOrNull(activity)?.assistantSessionBridge?.overlayOpenedAtMs ?: 0L
        if (now > suppressAutoDismissUntilMs && now - openedAt > 500L) {
            dismissCleanly()
        }
    }

    override fun onPause(activity: ComponentActivity) {
        isResumedState.value = false
        containerOrNull(activity)?.assistantSessionBridge?.isOverlayVisible = false
        speechController?.cancelListening()
        containerOrNull(activity)?.agentCoordinator?.onUiBackgroundedIfRunning()
    }

    override fun onStop(activity: ComponentActivity) {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager
        if (pm != null && !pm.isInteractive) {
            dismissCleanly()
        }
    }

    override fun onDestroy(activity: ComponentActivity) {
        val bridge = containerOrNull(activity)?.assistantSessionBridge
        bridge?.isOverlayVisible = false
        bridge?.clearScreenContext()
        if (bridge?.lockscreenUnlockRequester === unlockRequesterRef) {
            bridge?.lockscreenUnlockRequester = null
        }
        unlockRequesterRef = null
        unregisterSystemDismissReceiver(activity)
        speechController?.release()
        speechController = null
        audioPermLauncher = null
        if (activityRef === activity) activityRef = null
    }

    private fun registerSystemDismissReceiver(activity: ComponentActivity) {
        if (systemReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            @Suppress("DEPRECATION")
            addAction(Intent.ACTION_CLOSE_SYSTEM_DIALOGS)
        }
        runCatching {
            ContextCompat.registerReceiver(
                activity,
                systemDismissReceiver,
                filter,
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            systemReceiverRegistered = true
        }
    }

    private fun unregisterSystemDismissReceiver(activity: ComponentActivity) {
        if (!systemReceiverRegistered) return
        systemReceiverRegistered = false
        runCatching { activity.unregisterReceiver(systemDismissReceiver) }
    }

    private fun expandToFullApp(activity: ComponentActivity) {
        speechController?.stopSpeaking()
        speechController?.cancelListening()
        val launchMain = {
            activity.startActivity(
                Intent().apply {
                    setClassName(activity.packageName, ZaiComponentNames.MAIN_ACTIVITY)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                },
            )
            dismissCleanly()
        }
        val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        if (km != null && km.isKeyguardLocked) {
            suppressAutoDismissUntilMs = System.currentTimeMillis() + 15_000L
            km.requestDismissKeyguard(
                activity,
                object : KeyguardManager.KeyguardDismissCallback() {
                    override fun onDismissSucceeded() {
                        suppressAutoDismissUntilMs = 0L
                        launchMain()
                    }

                    override fun onDismissCancelled() {
                        suppressAutoDismissUntilMs = 0L
                    }

                    override fun onDismissError() {
                        suppressAutoDismissUntilMs = 0L
                        if (!km.isKeyguardLocked) {
                            launchMain()
                        }
                    }
                },
            )
        } else {
            launchMain()
        }
    }

    private fun isDeviceLocked(activity: ComponentActivity): Boolean =
        (activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager)?.isKeyguardLocked == true

    private suspend fun requestUnlockForSensitiveTool(activity: ComponentActivity, reason: String): Boolean =
        withContext(Dispatchers.Main) {
            val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager ?: return@withContext false
            if (!km.isKeyguardLocked) return@withContext true
            if (activity.isFinishing || activity.isDestroyed) return@withContext false

            Toast.makeText(activity, "「$reason」需要先解锁设备", Toast.LENGTH_SHORT).show()
            val deferred = CompletableDeferred<Boolean>()
            suppressAutoDismissUntilMs = System.currentTimeMillis() + 30_000L
            try {
                km.requestDismissKeyguard(
                    activity,
                    object : KeyguardManager.KeyguardDismissCallback() {
                        override fun onDismissSucceeded() {
                            if (!deferred.isCompleted) deferred.complete(!km.isKeyguardLocked)
                        }

                        override fun onDismissCancelled() {
                            if (!deferred.isCompleted) deferred.complete(false)
                        }

                        override fun onDismissError() {
                            if (!deferred.isCompleted) deferred.complete(!km.isKeyguardLocked)
                        }
                    },
                )
                withTimeoutOrNull(30_000L) { deferred.await() } ?: false
            } catch (_: Throwable) {
                false
            } finally {
                suppressAutoDismissUntilMs = 0L
            }
        }

    private fun prepareOverlaySession(activity: ComponentActivity, container: AppContainer) {
        val coordinator = container.agentCoordinator
        if (coordinator.isRunning.value) {
            val current = coordinator.currentSession()
            overlaySessionId.value = current.id
            val lastUserIdx = current.messages.indexOfLast { it.role == MessageRole.USER }
            overlayStartIndex.value = if (lastUserIdx >= 0) lastUserIdx else 0
            return
        }
        var current = coordinator.currentSession()
        val staleMs = System.currentTimeMillis() - current.updatedAtMs
        if (current.messages.isNotEmpty() && (isDeviceLocked(activity) || staleMs > FRESH_SESSION_THRESHOLD_MS)) {
            current = coordinator.startNewSession()
        }
        overlaySessionId.value = current.id
        overlayStartIndex.value = current.messages.size
    }

    private fun captureScreenIfMissing(activity: ComponentActivity, container: AppContainer) {
        if (isDeviceLocked(activity)) return
        val bridge = container.assistantSessionBridge
        if (bridge.currentValidScreenContext() != null) return
        val dm = activity.resources.displayMetrics
        val snap = runCatching {
            ZaiAccessibilityDriver.captureScreenTree(dm.widthPixels, dm.heightPixels)
        }.getOrNull() ?: return
        if (snap.packageName.isBlank() || snap.packageName == activity.packageName) return
        val label = container.appDirectory.resolveAppLabel(snap.packageName)
            .takeIf { it.isNotBlank() }
            ?: snap.packageName.substringAfterLast('.')
        bridge.updateScreenContext(
            CapturedScreenContext(
                packageName = snap.packageName,
                appLabel = label,
                summary = snap.formatForModel(label).take(3_600),
            ),
        )
    }

    private fun dispatchCurrentPrompt(activity: ComponentActivity, container: AppContainer) {
        val text = inputTextState.value.trim()
        if (text.isEmpty()) return
        speechController?.stopSpeaking()
        speechController?.cancelListening()

        val coordinator = container.agentCoordinator
        val current = coordinator.currentSession()
        if (overlaySessionId.value != current.id || overlayStartIndex.value == null) {
            overlaySessionId.value = current.id
            overlayStartIndex.value = current.messages.size
        }

        val screenContext = if (attachScreenState.value && !isDeviceLocked(activity)) {
            container.assistantSessionBridge.currentValidScreenContext()?.summary
        } else {
            null
        }
        val res = coordinator.sendUserMessage(
            rawText = text,
            extraContextForModel = screenContext,
        )
        res.onSuccess {
            inputTextState.value = ""
        }.onFailure { err ->
            Toast.makeText(activity, err.message ?: "无法发送请求", Toast.LENGTH_SHORT).show()
        }
    }

    private fun dismissCleanly() {
        val activity = activityRef ?: return
        if (activity.isFinishing || activity.isDestroyed) return
        val bridge = containerOrNull(activity)?.assistantSessionBridge
        bridge?.isOverlayVisible = false
        bridge?.clearScreenContext()
        speechController?.cancelListening()
        speechController?.stopSpeaking()
        visibleState.value = false
        activity.finishAndRemoveTask()
        disableTransitionAnimation(activity)
    }

    private fun disableTransitionAnimation(activity: ComponentActivity) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            activity.overrideActivityTransition(android.app.Activity.OVERRIDE_TRANSITION_OPEN, 0, 0)
            activity.overrideActivityTransition(android.app.Activity.OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            activity.overridePendingTransition(0, 0)
        }
    }

    companion object {
        private const val FRESH_SESSION_THRESHOLD_MS = 10 * 60 * 1000L
        private val SYSTEM_DISMISS_REASONS = setOf(
            "homekey",
            "recentapps",
            "dream",
            "lock",
            "globalactions",
        )
    }
}
