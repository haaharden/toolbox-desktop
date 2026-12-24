package com.self.zai.assistant

import android.content.Context
import android.content.Intent
import com.self.zai.model.ZaiComponentNames
import com.self.zai.permission.DevicePermissionHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.mockito.ArgumentMatchers.anyInt
import org.mockito.Mockito.mock
import org.mockito.Mockito.never
import org.mockito.Mockito.verify

class ZaiVoiceAssistantDelegateTest {

    @Test
    fun onShowPrefersPrivilegedLauncherAndSkipsFallbackWhenPrivilegedSucceeds() {
        val ctx = mock(Context::class.java)
        val privilegedIntent = mock(Intent::class.java)
        var privilegedCalled = 0
        var fallbackCalled = 0

        val delegate = ZaiVoiceAssistantDelegate(
            assistIntentFactory = { privilegedIntent },
            fallbackActivityStarter = { _, _ ->
                fallbackCalled++
                true
            },
        )

        delegate.onShow(
            context = ctx,
            showFlags = 7,
            launchPrivileged = { intent ->
                privilegedCalled++
                assertEquals(privilegedIntent, intent)
                true
            },
        )

        assertEquals(1, privilegedCalled)
        assertEquals(0, fallbackCalled)
        verify(privilegedIntent).putExtra(ZaiComponentNames.EXTRA_FROM_ASSISTANT, true)
        verify(privilegedIntent).putExtra(ZaiComponentNames.EXTRA_SHOW_FLAGS, 7)
        verify(privilegedIntent, never()).addFlags(anyInt())
    }

    @Test
    fun onShowFallsBackToStartActivityOnlyWhenPrivilegedFailsOrThrows() {
        val ctx = mock(Context::class.java)
        val firstIntent = mock(Intent::class.java)
        val fallbackIntent = mock(Intent::class.java)
        val created = ArrayDeque(listOf(firstIntent, fallbackIntent))
        var fallbackCalled = 0

        val delegate = ZaiVoiceAssistantDelegate(
            assistIntentFactory = { created.removeFirst() },
            fallbackActivityStarter = { _, intent ->
                fallbackCalled++
                assertEquals(fallbackIntent, intent)
                true
            },
        )

        delegate.onShow(
            context = ctx,
            showFlags = 3,
            launchPrivileged = { false },
        )

        assertEquals(1, fallbackCalled)
        verify(fallbackIntent).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_NO_ANIMATION or
                Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS,
        )
        verify(fallbackIntent).putExtra(ZaiComponentNames.EXTRA_FROM_ASSISTANT, true)
        verify(fallbackIntent).putExtra(ZaiComponentNames.EXTRA_SHOW_FLAGS, 3)

        // Also falls back when launchPrivileged throws an exception.
        val throwFirst = mock(Intent::class.java)
        val throwFallback = mock(Intent::class.java)
        val createdOnThrow = ArrayDeque(listOf(throwFirst, throwFallback))
        var throwFallbackCount = 0
        val delegateThrow = ZaiVoiceAssistantDelegate(
            assistIntentFactory = { createdOnThrow.removeFirst() },
            fallbackActivityStarter = { _, _ ->
                throwFallbackCount++
                true
            },
        )
        delegateThrow.onShow(
            context = ctx,
            showFlags = 1,
            launchPrivileged = { throw SecurityException("denied") },
        )
        assertEquals(1, throwFallbackCount)
    }

    @Test
    fun shizukuAssistantActivationCommandsAndBindingHealthCheck() {
        val pkg = "com.self.toolbox"
        val expectedComponent = "com.self.toolbox/com.self.zai.assistant.ZaiVoiceInteractionService"
        assertEquals(expectedComponent, DevicePermissionHelper.expectedVoiceInteractionComponent(pkg))

        val cmds = DevicePermissionHelper.buildShizukuActivateAssistantCommands(
            packageName = pkg,
            externalRecognitionComponent = "com.xiaomi.mibrain.speech/.SpeechRecognitionService",
        )
        assertEquals(3, cmds.size)
        assertEquals("cmd role add-role-holder android.app.role.ASSISTANT 'com.self.toolbox'", cmds[0])
        assertTrue(cmds[1].contains("settings put secure assistant '$expectedComponent'"))
        assertTrue(cmds[1].contains("settings put secure voice_interaction_service '$expectedComponent'"))
        assertEquals(
            "settings put secure voice_recognition_service 'com.xiaomi.mibrain.speech/.SpeechRecognitionService'",
            cmds[2],
        )

        // Never overwrite voice_recognition_service with our own package.
        val cmdsSelfAsr = DevicePermissionHelper.buildShizukuActivateAssistantCommands(
            packageName = pkg,
            externalRecognitionComponent = "com.self.toolbox/com.self.zai.assistant.ZaiRecognitionService",
        )
        assertEquals(2, cmdsSelfAsr.size)

        // Binding health status checks.
        assertTrue(
            DevicePermissionHelper.isAssistantBindingReady(
                roleHeld = true,
                secureAssistant = expectedComponent,
                secureVoiceInteraction = expectedComponent,
                packageName = pkg,
            ),
        )
        assertFalse(
            DevicePermissionHelper.isAssistantBindingReady(
                roleHeld = true,
                secureAssistant = expectedComponent,
                secureVoiceInteraction = "",
                packageName = pkg,
            ),
        )
        assertFalse(
            DevicePermissionHelper.isAssistantBindingReady(
                roleHeld = false,
                secureAssistant = "com.miui.voiceassist/.VoiceService",
                secureVoiceInteraction = "com.miui.voiceassist/.VoiceService",
                packageName = pkg,
            ),
        )
    }
}
