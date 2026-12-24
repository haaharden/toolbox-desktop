package com.self.zai.agent

import com.self.toolbox.pluginapi.PluginActionBus
import com.self.toolbox.pluginapi.PluginActionSpec
import com.self.zai.model.AppSettings
import com.self.zai.pi.ToolExecutionResult
import org.json.JSONArray
import org.json.JSONObject

/**
 * Dynamic [AgentToolProvider] that bridges Toolbox's [PluginActionBus] into Zai's LLM tool system.
 *
 * Zai has ZERO compile-time knowledge of sibling plugins (such as `:plugin-todo` or future plugins).
 * Any enabled plugin that declares `PluginAction`s is automatically exposed as `toolbox__<actionId>`,
 * and disabling a plugin immediately unregisters its tools on the next turn.
 */
class ToolboxActionToolProvider(
    private val actionBus: PluginActionBus?,
    private val onActivity: (label: String) -> Unit = {},
) : AgentToolProvider {

    fun enabledActions(): List<PluginActionSpec> = actionBus?.listEnabledActions().orEmpty()

    fun actionsFingerprint(): String = actionBus?.actionsFingerprint().orEmpty()

    override fun appendToolSpecs(settings: AppSettings, includeVisionTools: Boolean, target: JSONArray) {
        val bus = actionBus ?: return
        for (action in bus.listEnabledActions()) {
            val paramsObj = runCatching { JSONObject(action.paramsSchemaJson) }
                .getOrElse { JSONObject().put("type", "object").put("properties", JSONObject()) }
            target.put(
                JSONObject()
                    .put("name", "$TOOLBOX_PREFIX${action.id}")
                    .put("label", action.title)
                    .put("description", "[Toolbox插件] ${action.description}")
                    .put("parameters", paramsObj),
            )
        }
    }

    override fun handles(toolName: String): Boolean = toolName.startsWith(TOOLBOX_PREFIX)

    override fun isPhoneNamespace(): Boolean = false

    override fun isScreenOperating(toolName: String): Boolean = false

    override fun humanLabel(toolName: String, args: JSONObject): String {
        val actionId = toolName.removePrefix(TOOLBOX_PREFIX)
        val spec = actionBus?.listEnabledActions()?.firstOrNull { it.id == actionId }
        return spec?.title ?: actionId
    }

    override fun runningStatusLabel(toolName: String, args: JSONObject): String =
        "正在执行「${humanLabel(toolName, args)}」…"

    override suspend fun execute(
        sessionId: String,
        callId: String,
        tool: String,
        args: JSONObject,
    ): ToolExecutionResult {
        val bus = actionBus ?: return ToolExecutionResult(
            text = "Toolbox 插件总线不可用。",
            isError = true,
        )
        val actionId = tool.removePrefix(TOOLBOX_PREFIX)
        onActivity(runningStatusLabel(tool, args))
        val result = runCatching { bus.execute(actionId, args.toString()) }
            .getOrElse { err ->
                return ToolExecutionResult(
                    text = "插件动作执行异常：${err.message ?: err.javaClass.simpleName}",
                    isError = true,
                )
            }
        val text = buildString {
            append(result.summary)
            if (!result.payloadJson.isNullOrBlank()) {
                append("\n\n")
                append(result.payloadJson)
            }
        }
        return ToolExecutionResult(text = text, isError = !result.ok)
    }

    companion object {
        const val TOOLBOX_PREFIX = "toolbox__"
    }
}
