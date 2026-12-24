package com.self.zai.phone

import android.graphics.Rect
import com.self.zai.data.SettingsStore
import com.self.zai.phone.channel.PhoneDeviceChannel
import com.self.zai.model.AppSettings
import com.self.zai.model.ThemeMode
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`

class SafetyGuardTest {
    @get:Rule
    val settingsDirectory = TemporaryFolder()

    @Test
    fun `long runs allow 500 consecutive screen observations`() = runTest {
        val guard = SafetyGuard()
        val settings = AppSettings()
        for (step in 1..500) {
            val toolName = if (step % 2 == 0) "screenshot" else "read_screen"
            val verdict = guard.evaluate(
                callId = "observation-$step",
                toolName = toolName,
                args = JSONObject(),
                humanLabel = toolName,
                settings = settings,
                activePackage = "com.example.target",
                ownPackage = "com.self.zai",
                targetElement = null,
            )
            assertNull("Expected $toolName to be allowed at step $step", verdict)
        }
        assertNull(guard.pendingConfirmation.value)
    }

    @Test
    fun `tap inside Zai is blocked without terminating the run`() = runTest {
        val guard = SafetyGuard()
        val verdict = checkNotNull(guard.evaluate(
            callId = "self-tap",
            toolName = "tap",
            args = JSONObject(),
            humanLabel = "Tap",
            settings = AppSettings(),
            activePackage = "com.self.zai",
            ownPackage = "com.self.zai",
            targetElement = null,
        ))

        assertTrue(verdict.block)
        assertFalse(verdict.terminate)
        assertNull(guard.pendingConfirmation.value)
    }

    @Test
    fun `sensitive action follows the user confirmation decision`() = runTest {
        val guard = SafetyGuard()
        for (allow in listOf(false, true)) {
            val callId = "sensitive-$allow"
            val verdict = async(start = CoroutineStart.UNDISPATCHED) {
                guard.evaluate(
                    callId = callId,
                    toolName = "open_uri",
                    args = JSONObject().put("uri", "tel:5550100"),
                    humanLabel = "Open phone dialer",
                    settings = AppSettings(),
                    activePackage = "com.example.target",
                    ownPackage = "com.self.zai",
                    targetElement = null,
                )
            }

            assertEquals(callId, guard.pendingConfirmation.value?.callId)
            assertFalse(verdict.isCompleted)
            guard.resolveConfirmation(callId, allow)

            val result = verdict.await()
            if (allow) {
                assertNull(result)
            } else {
                val blocked = checkNotNull(result)
                assertTrue(blocked.block)
                assertFalse(blocked.terminate)
            }
            assertNull(guard.pendingConfirmation.value)
        }
    }

    @Test
    fun `submit keys require confirmation on a fresh payment or password screen`() = runTest {
        val device = RecordingDevice()
        val controller = controller(device)
        for (screen in listOf(element("确认支付"), element("", password = true))) {
            for (key in listOf("enter", "DPAD_CENTER", "numpad_enter", "space", 66, 23, 160, 62)) {
                device.visible = element("搜索")
                controller.refreshTreeSnapshot()
                device.visible = screen
                val verdict = async(start = CoroutineStart.UNDISPATCHED) {
                    controller.beforeTool("session", "submit", "press_key", JSONObject().put("key", key))
                }
                assertEquals("submit", controller.pendingConfirmation.value?.callId)
                controller.resolveConfirmation("submit", false)
                assertTrue(verdict.await()?.block == true)
            }
        }
    }

    @Test
    fun `navigation keys allow leaving a sensitive screen`() = runTest {
        val controller = controller(RecordingDevice().apply { visible = element("付款") })
        controller.refreshTreeSnapshot()
        for (key in listOf("home", "back", "recents")) {
            assertNull(controller.beforeTool("session", key, "press_key", JSONObject().put("key", key)))
            assertNull(controller.pendingConfirmation.value)
        }
    }

    @Test
    fun `batch rechecks the current screen and stops at the first denied step`() = runTest {
        val cases = listOf(
            JSONObject().put("type", "tap").put("id", 1) to element("确认支付"),
            JSONObject().put("type", "tap_xy").put("x", 450).put("y", 450) to element("确认支付"),
            JSONObject().put("type", "input_text").put("text", "123").put("id", 1) to element("", password = true),
            JSONObject().put("type", "press_key").put("key", "enter") to element("转账"),
        )
        for ((sensitiveStep, nextScreen) in cases) {
            val device = RecordingDevice().apply { afterSwipe = nextScreen }
            val controller = controller(device)
            val actions = JSONArray().put(JSONObject().put("type", "swipe").put("direction", "up"))
                .put(sensitiveStep).put(JSONObject().put("type", "press_key").put("key", "home"))
            val args = JSONObject().put("actions", actions)
            assertNull(controller.beforeTool("session", "batch", "run_actions", args))
            val batch = async(start = CoroutineStart.UNDISPATCHED) {
                controller.executeTool("session", "batch", "run_actions", args)
            }
            val prompt = checkNotNull(controller.pendingConfirmation.value)
            controller.resolveConfirmation(prompt.callId, false)
            val result = batch.await()
            assertTrue(result.isError)
            assertTrue(result.text.contains("第 2 步"))
            assertEquals(listOf("swipe"), device.executed)
            assertEquals(2, device.captures)
        }
    }

    @Test
    fun `batch checks an implicit enter after entering text changes the screen`() = runTest {
        val device = RecordingDevice().apply { afterInput = element("确认支付") }
        val controller = controller(device)
        val input = JSONObject().put("type", "input_text").put("id", 1).put("text", "1").put("press_enter", true)
        val args = JSONObject().put("actions", JSONArray().put(input).put(JSONObject().put("type", "swipe")))
        val result = async(start = CoroutineStart.UNDISPATCHED) {
            controller.executeTool("session", "batch", "run_actions", args)
        }
        val prompt = withTimeout(1_000) { controller.pendingConfirmation.filterNotNull().first() }
        controller.resolveConfirmation(prompt.callId, false)
        assertTrue(result.await().isError)
        assertEquals(listOf("input_text"), device.executed)
    }

    private fun controller(device: RecordingDevice): PhoneController {
        val apps = mock(AppDirectory::class.java)
        `when`(apps.resolveAppLabel("target")).thenReturn("Target")
        return PhoneController(SettingsStore(settingsDirectory.root), device, apps)
    }

    private class RecordingDevice : PhoneDeviceChannel by mock(PhoneDeviceChannel::class.java) {
        override val ownPackageName = "toolbox"
        var visible = element("搜索")
        var afterSwipe = visible
        var afterInput = visible
        var captures = 0
        val executed = mutableListOf<String>()
        override fun screenDimensions() = 1000 to 1000
        override suspend fun ensureReady() = Unit
        override suspend fun currentForegroundPackage() = "target"
        override suspend fun captureTree(width: Int, height: Int): ScreenSnapshot {
            captures++
            return ScreenSnapshot("target", width, height, listOf(visible), "test")
        }
        override suspend fun swipe(x1: Int, y1: Int, x2: Int, y2: Int, durationMs: Int): Boolean {
            visible = afterSwipe
            return executed.add("swipe")
        }
        override suspend fun tap(x: Int, y: Int) = executed.add("tap_xy")
        override suspend fun tapNode(bounds: Rect, centerX: Int, centerY: Int) = executed.add("tap")
        override suspend fun inputText(text: String, targetBounds: Rect?): Boolean {
            visible = afterInput
            return executed.add("input_text")
        }
        override suspend fun pressKey(key: String) = executed.add(key)
        override suspend fun waitForUiStable(minWaitMs: Long, quietWindowMs: Long, maxWaitMs: Long, waitForPackageChangeFrom: String?) = Unit
    }

    private companion object {
        fun element(text: String, password: Boolean = false) = UiElement(
            index = 1, text = text, contentDesc = "", viewId = "", className = "View",
            bounds = Rect().apply {
                left = 400
                top = 400
                right = 500
                bottom = 500
            },
            clickable = true, scrollable = false, editable = password, checked = null, isPassword = password,
        )
    }

    @Test
    fun `legacy settings ignore the old step limit and retain saved preferences`() {
        settingsDirectory.newFile("zai_settings.json").writeText(
            """{"themeMode":"DARK","maxStepsPerRun":40}""",
        )

        val store = SettingsStore(settingsDirectory.root)

        assertEquals(AppSettings(themeMode = ThemeMode.DARK), store.settings.value)
    }
}
