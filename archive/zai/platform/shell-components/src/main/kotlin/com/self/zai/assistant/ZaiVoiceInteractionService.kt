package com.self.zai.assistant

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.view.View
import com.self.toolbox.pluginapi.ZaiVoiceAssistantHandler
import com.self.toolbox.pluginapi.findToolboxService
import com.self.toolbox.shellcomponents.R

/**
 * Host-owned System Digital Assistant stub registered under `android.app.role.ASSISTANT`.
 * Preserves exact component names so Power-button 0.5s summon works seamlessly across plugin updates.
 */
class ZaiVoiceInteractionService : VoiceInteractionService() {
    override fun onReady() {
        super.onReady()
        setDisabledShowContext(
            VoiceInteractionSession.SHOW_WITH_ASSIST or VoiceInteractionSession.SHOW_WITH_SCREENSHOT,
        )
    }
}

class ZaiVoiceInteractionSessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession =
        ZaiVoiceInteractionSession(this)
}

class ZaiVoiceInteractionSession(context: Context) : VoiceInteractionSession(context) {

    override fun onCreate() {
        super.onCreate()
        setDisabledShowContext(SHOW_WITH_ASSIST or SHOW_WITH_SCREENSHOT)
        setTheme(R.style.Theme_Zai_AssistOverlay)
        setUiEnabled(false)
    }

    override fun onPrepareShow(args: Bundle?, showFlags: Int) {
        super.onPrepareShow(args, showFlags)
        setUiEnabled(false)
    }

    override fun onCreateContentView(): View = View(context).apply {
        setBackgroundColor(Color.TRANSPARENT)
    }

    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        context.findToolboxService<ZaiVoiceAssistantHandler>()?.onShow(
            context = context,
            showFlags = showFlags,
            launchPrivileged = { intent ->
                runCatching {
                    startAssistantActivity(intent)
                    true
                }.getOrDefault(false)
            },
        )
        hide()
    }

    override fun onHandleAssist(state: AssistState) {
        super.onHandleAssist(state)
        context.findToolboxService<ZaiVoiceAssistantHandler>()?.onHandleAssist(
            context = context,
            assistStructure = state.assistStructure,
        )
    }
}

class ZaiRecognitionService : RecognitionService() {
    override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) {
        runCatching { listener?.error(SpeechRecognizer.ERROR_CLIENT) }
    }

    override fun onCancel(listener: Callback?) = Unit

    override fun onStopListening(listener: Callback?) = Unit
}
