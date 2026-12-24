package com.self.toolbox.pluginapi

/**
 * Metadata describing an action exposed by a plugin onto [PluginActionBus].
 * Any other plugin (such as an AI assistant or automation trigger) can discover and call it
 * with zero compile-time dependency on the providing plugin.
 */
data class PluginActionSpec(
    val id: String,
    val pluginId: String,
    val title: String,
    val description: String,
    val paramsSchemaJson: String = """{"type":"object","properties":{}}""",
)

data class PluginActionResult(
    val ok: Boolean,
    val summary: String,
    val payloadJson: String? = null,
)

interface PluginAction {
    val id: String
    val title: String
    val description: String
    /** Standard JSON Schema (`{"type":"object","properties":{...},"required":[...]}`). */
    val paramsSchemaJson: String
        get() = """{"type":"object","properties":{}}"""

    suspend fun execute(argsJson: String): PluginActionResult
}

/**
 * Zero-coupling cross-plugin command bus hosted by Toolbox.
 * - Disabled plugins' actions are automatically hidden & blocked.
 * - Executing an action lazily activates the providing plugin if needed.
 */
interface PluginActionBus {
    fun listEnabledActions(): List<PluginActionSpec>
    suspend fun execute(actionId: String, argsJson: String): PluginActionResult
    fun actionsFingerprint(): String
}
