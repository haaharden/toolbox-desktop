package com.self.zai.agent

import com.self.zai.data.CredentialVault
import com.self.zai.data.ModelDiscoveryClient
import com.self.zai.data.SettingsStore
import com.self.zai.model.AppSettings
import com.self.zai.model.ModelOption
import com.self.zai.model.ProviderStatus
import com.self.zai.model.ThinkingLevelDisplay
import com.self.zai.pi.AgentRuntime
import com.self.zai.pi.PiBridgeCodec
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.`when`

class SubscriptionModelsAndThinkingTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun `custom subscription models persist, auto-enable in subset mode, sync to runtime, and delete cleanly`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val store = SettingsStore(tempFolder.root, dispatcher)
        val vault = mock(CredentialVault::class.java)
        val runtime = mock(AgentRuntime::class.java)
        val codexBuiltIns = listOf(
            ModelOption("openai-codex", "ChatGPT Codex", "gpt-6.3-astra", "gpt-6.3-astra", 272_000, true, listOf("minimal", "low", "medium", "high", "xhigh", "max")),
            ModelOption("openai-codex", "ChatGPT Codex", "gpt-6.2-sol", "gpt-6.2-sol", 500_000, true, listOf("minimal", "low", "medium", "high", "xhigh", "max")),
        )
        `when`(runtime.providers).thenReturn(
            MutableStateFlow(
                listOf(
                    ProviderStatus(
                        id = "openai-codex",
                        name = "ChatGPT Codex",
                        credentialType = "oauth",
                        isCustom = false,
                        supportsOAuth = true,
                        models = codexBuiltIns,
                    ),
                ),
            ),
        )

        val manager = ModelSelectionManager(store, vault, runtime) {}
        // Start with subset enabled
        manager.updateSubscriptionEnabledModels("openai-codex", listOf("gpt-6.3-astra"))
        assertEquals(listOf("gpt-6.3-astra"), store.settings.value.enabledSubscriptionModels["openai-codex"])

        // Invalid inputs rejected
        assertTrue(manager.addSubscriptionCustomModel("openai-codex", "   ").isFailure)
        assertTrue(manager.addSubscriptionCustomModel("openai-codex", "gpt 6.4").isFailure)

        // Add new future model ID
        val added = manager.addSubscriptionCustomModel("openai-codex", "  gpt-6.4-astra ").getOrThrow()
        assertEquals("gpt-6.4-astra", added)
        assertEquals(listOf("gpt-6.4-astra"), store.settings.value.customSubscriptionModels["openai-codex"])
        // Auto-enabled in subset selection
        assertEquals(listOf("gpt-6.3-astra", "gpt-6.4-astra"), store.settings.value.enabledSubscriptionModels["openai-codex"])
        verify(runtime).syncSubscriptionModels(mapOf("openai-codex" to listOf("gpt-6.4-astra")))

        // Encode bridge payload
        val encoded = PiBridgeCodec.encodeSubscriptionCustomModels(store.settings.value.customSubscriptionModels)
        assertEquals(1, encoded.getJSONArray("openai-codex").length())
        assertEquals("gpt-6.4-astra", encoded.getJSONArray("openai-codex").getString(0))

        // Persist and reload from disk
        store.close()
        val reopened = SettingsStore(tempFolder.root, dispatcher)
        assertEquals(listOf("gpt-6.4-astra"), reopened.settings.value.customSubscriptionModels["openai-codex"])

        // Remove custom model
        val manager2 = ModelSelectionManager(reopened, vault, runtime) {}
        manager2.removeSubscriptionCustomModel("openai-codex", "gpt-6.4-astra")
        assertTrue(reopened.settings.value.customSubscriptionModels.isEmpty())
        assertEquals(listOf("gpt-6.3-astra"), reopened.settings.value.enabledSubscriptionModels["openai-codex"])
        verify(runtime).syncSubscriptionModels(emptyMap())
        reopened.close()
    }

    @Test
    fun `legacy AppSettings json without customSubscriptionModels deserializes cleanly`() {
        val json = Json { ignoreUnknownKeys = true }
        val decoded = json.decodeFromString<AppSettings>("""{"activeProviderId":"openai-codex","activeModelId":"gpt-6.2-astra"}""")
        assertTrue(decoded.customSubscriptionModels.isEmpty())
        assertEquals("gpt-6.2-astra", decoded.activeModelId)
    }

    @Test
    fun `model discovery detects gpt-6_3-astra and future families while preferring explicit fields`() {
        val payload = """
            {
              "data": [
                {"id": "gpt-6.3-astra"},
                {"id": "openai/gpt-7.1-sol"},
                {"id": "gpt-8-luna"},
                {"id": "gpt-9-terra"},
                {"id": "gpt-6-cyber"},
                {"id": "gpt-6.3-astra-text-only", "architecture": {"input_modalities": ["text"]}, "reasoning": false},
                {"id": "text-embedding-3-large"}
              ]
            }
        """.trimIndent()
        val parsed = ModelDiscoveryClient.parseModelsPayload(payload).associateBy { it.id }

        for (id in listOf("gpt-6.3-astra", "openai/gpt-7.1-sol", "gpt-8-luna", "gpt-9-terra", "gpt-6-cyber")) {
            val m = requireNotNull(parsed[id]) { "missing $id" }
            assertEquals("$id should detect vision", true, m.supportsImages)
            assertEquals("$id should detect reasoning", true, m.reasoning)
        }

        // Explicit API fields must override name heuristics
        val explicit = requireNotNull(parsed["gpt-6.3-astra-text-only"])
        assertEquals(false, explicit.supportsImages)
        assertEquals(false, explicit.reasoning)

        val embed = requireNotNull(parsed["text-embedding-3-large"])
        assertEquals(false, embed.supportsImages)
        assertEquals(false, embed.reasoning)
    }

    @Test
    fun `thinking level clamping and labels preserve max xhigh and forward-compatible ultra`() {
        val astra = ModelOption(
            providerId = "openai-codex",
            providerName = "ChatGPT Codex",
            id = "gpt-6.3-astra",
            name = "gpt-6.3-astra",
            contextWindow = 272_000,
            supportsImages = true,
            thinkingLevels = listOf("minimal", "low", "medium", "high", "xhigh", "max"),
        )
        assertEquals("minimal", astra.clampThinking("off"))
        assertEquals("xhigh", astra.clampThinking("xhigh"))
        assertEquals("max", astra.clampThinking("max"))
        // Clamping higher unknown/future ultra level degrades to max instead of medium
        assertEquals("max", astra.clampThinking("ultra"))

        val futureUltra = astra.copy(thinkingLevels = astra.thinkingLevels + "ultra")
        assertEquals("ultra", futureUltra.clampThinking("ultra"))
        assertEquals("极高", ThinkingLevelDisplay.label("xhigh"))
        assertEquals("最大", ThinkingLevelDisplay.label("max"))
        assertEquals("极致", ThinkingLevelDisplay.label("ultra"))
        assertFalse(ModelOption("p", "P", "m", "m", 4096, false, listOf("off")).supportsThinkingSelection)
    }
}
