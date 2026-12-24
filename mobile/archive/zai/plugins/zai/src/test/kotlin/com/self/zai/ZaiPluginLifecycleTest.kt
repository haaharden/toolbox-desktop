package com.self.zai

import android.app.Application
import com.self.toolbox.pluginapi.ToolboxServiceRegistry
import com.self.zai.agent.AgentCoordinator
import com.self.zai.agent.AgentToolDispatcher
import com.self.zai.agent.AppReturnNavigator
import com.self.zai.agent.ModelSelectionManager
import com.self.zai.agent.RunChromeHost
import com.self.zai.data.SettingsStore
import com.self.zai.di.AppContainer
import com.self.zai.di.ZaiContainerProvider
import com.self.zai.model.ModelOption
import com.self.zai.phone.AppDirectory
import com.self.zai.phone.PhoneController
import com.self.zai.phone.SafetyGuard
import com.self.zai.phone.channel.PhoneDeviceChannel
import com.self.zai.pi.AgentRuntime
import com.self.zai.pi.PiSessionEvent
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`

class ZaiPluginLifecycleTest {
    @get:Rule val storage = TemporaryFolder()

    @Test
    fun `disable releases the runtime and services and reenable activates a fresh runtime lazily`() {
        val app = mock(Application::class.java)
        val registry = TestRegistry()
        val first = mock(AppContainer::class.java)
        val second = mock(AppContainer::class.java)
        val containers = ArrayDeque(listOf(first, second))
        val plugin = ZaiPlugin { containers.removeFirst() }
        plugin.onRegisterServices(app, registry)
        assertFalse(plugin.isActivated)
        val provider = checkNotNull(registry.find(ZaiContainerProvider::class.java))
        assertSame(first, provider.container)
        plugin.onActivate(app)
        verify(first).startRuntime()

        plugin.onEnabledChanged(app, false, registry)
        plugin.onEnabledChanged(app, false, registry)
        verify(first).shutdownRuntime()
        assertFalse(plugin.isActivated)
        assertTrue(registry.services.isEmpty())
        assertNull(provider.container)
        plugin.onActivate(app)
        assertFalse(plugin.isActivated)

        plugin.onEnabledChanged(app, true, registry)
        assertFalse(plugin.isActivated)
        assertSame(second, registry.find(ZaiContainerProvider::class.java)?.container)
        verify(second).startRuntime()
        assertTrue(plugin.isActivated)
    }

    @Test
    fun `shutdown aborts an active run rejects its pending confirmation and persists the stopped session`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = SettingsStore(storage.root, dispatcher)
        val session = store.createNewSession()
        val runtime = mock(AgentRuntime::class.java)
        val events = MutableSharedFlow<PiSessionEvent>()
        `when`(runtime.events).thenReturn(events)
        `when`(runtime.providers).thenReturn(MutableStateFlow(emptyList()))
        `when`(runtime.isReady).thenReturn(MutableStateFlow(true))
        val model = ModelOption("local", "Local", "test", "Test", 4096, false, listOf("off"))
        val models = mock(ModelSelectionManager::class.java)
        `when`(models.sessionModelOption(session)).thenReturn(model)
        `when`(models.sessionThinkingLevel(session, model)).thenReturn("off")
        val tools = mock(AgentToolDispatcher::class.java)
        `when`(tools.toolboxActionsFingerprint()).thenReturn("")
        `when`(tools.buildToolSpecs(store.settings.value, false)).thenReturn(JSONArray())
        val guard = SafetyGuard()
        val phone = PhoneController(store, mock(PhoneDeviceChannel::class.java), mock(AppDirectory::class.java), safetyGuard = guard)
        val chrome = mock(RunChromeHost::class.java)
        val agent = AgentCoordinator(store, runtime, phone, tools, models, mock(AppReturnNavigator::class.java), chrome,
            mainDispatcher = dispatcher)
        testScheduler.runCurrent()
        assertEquals(1, events.subscriptionCount.value)
        agent.isAppInForeground = false
        agent.sendUserMessage("Hello").getOrThrow()
        assertTrue(agent.isRunning.value)
        val confirmation = async(start = CoroutineStart.UNDISPATCHED) {
            guard.evaluate("call", "open_uri", JSONObject().put("uri", "tel:123"), "拨号", store.settings.value,
                activePackage = "target", ownPackage = "toolbox", targetElement = null)
        }
        assertEquals("call", guard.pendingConfirmation.value?.callId)

        agent.shutdown()
        store.close()
        testScheduler.runCurrent()
        verify(runtime).abort(session.id)
        verify(chrome).stopForegroundService()
        assertFalse(agent.isRunning.value)
        assertNull(guard.pendingConfirmation.value)
        assertTrue(confirmation.await()?.block == true)
        assertEquals(0, events.subscriptionCount.value)
        val reopened = SettingsStore(storage.root)
        assertEquals("任务已停止。", reopened.sessions.value.single().messages.last().text)
        reopened.close()
    }

    private class TestRegistry : ToolboxServiceRegistry {
        val services = mutableMapOf<Class<*>, () -> Any>()
        override fun <T : Any> register(type: Class<T>, ownerPluginId: String, instance: T) =
            registerLazy(type, ownerPluginId) { instance }
        override fun <T : Any> registerLazy(type: Class<T>, ownerPluginId: String, factory: () -> T) {
            services[type] = factory
        }
        override fun <T : Any> find(type: Class<T>): T? = services[type]?.invoke()?.let(type::cast)
        override fun unregisterOwnedBy(pluginId: String) {
            assertEquals("zai", pluginId)
            services.clear()
        }
    }
}
