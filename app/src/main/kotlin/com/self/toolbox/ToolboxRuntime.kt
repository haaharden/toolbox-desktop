package com.self.toolbox

import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.self.toolbox.pluginapi.PluginAction
import com.self.toolbox.pluginapi.PluginActionBus
import com.self.toolbox.pluginapi.PluginActionResult
import com.self.toolbox.pluginapi.PluginActionSpec
import com.self.toolbox.pluginapi.PluginStorageSandbox
import com.self.toolbox.pluginapi.ToolboxPlugin
import com.self.toolbox.pluginapi.ToolboxServiceRegistry
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Thread-safe typed service registry supporting zero-cost lazy providers.
 */
class DefaultToolboxServiceRegistry(
    private val isPluginEnabled: (String) -> Boolean,
) : ToolboxServiceRegistry {

    private data class Entry(
        val ownerPluginId: String,
        val factory: () -> Any,
        @Volatile var cached: Any? = null,
    )

    private val entries = ConcurrentHashMap<Class<*>, Entry>()

    override fun <T : Any> register(type: Class<T>, ownerPluginId: String, instance: T) {
        entries[type] = Entry(ownerPluginId = ownerPluginId, factory = { instance }, cached = instance)
    }

    override fun <T : Any> registerLazy(type: Class<T>, ownerPluginId: String, factory: () -> T) {
        entries[type] = Entry(ownerPluginId = ownerPluginId, factory = factory, cached = null)
    }

    @Suppress("UNCHECKED_CAST")
    override fun <T : Any> find(type: Class<T>): T? {
        val entry = entries[type] ?: return null
        if (!isPluginEnabled(entry.ownerPluginId)) return null
        entry.cached?.let { return it as T }
        synchronized(entry) {
            entry.cached?.let { return it as T }
            val created = entry.factory()
            entry.cached = created
            return created as T
        }
    }

    override fun unregisterOwnedBy(pluginId: String) {
        entries.entries.removeIf { it.value.ownerPluginId == pluginId }
    }
}

/**
 * Zero-coupling cross-plugin command bus.
 * Automatically filters out disabled plugins and lazily activates the owning plugin on execution.
 */
class DefaultPluginActionBus(
    private val appProvider: () -> Application?,
    private val pluginsProvider: () -> List<ToolboxPlugin>,
    private val isPluginEnabled: (String) -> Boolean,
) : PluginActionBus {

    private fun enabledActionPairs(): List<Pair<ToolboxPlugin, PluginAction>> =
        pluginsProvider()
            .filter { isPluginEnabled(it.id) }
            .flatMap { plugin -> plugin.actions.map { plugin to it } }

    override fun listEnabledActions(): List<PluginActionSpec> =
        enabledActionPairs().map { (plugin, action) ->
            PluginActionSpec(
                id = action.id,
                pluginId = plugin.id,
                title = action.title,
                description = action.description,
                paramsSchemaJson = action.paramsSchemaJson,
            )
        }

    override suspend fun execute(actionId: String, argsJson: String): PluginActionResult {
        val match = enabledActionPairs().firstOrNull { (_, action) -> action.id == actionId }
            ?: return PluginActionResult(
                ok = false,
                summary = "未找到可用的插件动作「$actionId」（对应插件可能未启用）",
            )
        val (plugin, action) = match
        appProvider()?.let { app ->
            if (!plugin.isActivated) {
                plugin.onActivate(app)
            }
        }
        return runCatching { action.execute(argsJson) }.getOrElse { err ->
            PluginActionResult(
                ok = false,
                summary = "插件动作「${action.title}」执行失败：${err.message ?: err.javaClass.simpleName}",
            )
        }
    }

    override fun actionsFingerprint(): String = buildString {
        for ((plugin, action) in enabledActionPairs()) {
            append(plugin.id).append(':').append(action.id)
                .append('#').append(action.paramsSchemaJson.hashCode()).append(';')
        }
    }
}

class DefaultPluginStorageSandbox(
    private val context: Context,
    override val pluginId: String,
) : PluginStorageSandbox {

    override val filesDir: File
        get() = File(context.filesDir, "plugins/$pluginId").apply { mkdirs() }

    override val cacheDir: File
        get() = File(context.cacheDir, "plugins/$pluginId").apply { mkdirs() }

    override fun preferences(name: String): SharedPreferences =
        context.getSharedPreferences("toolbox_plugin_${pluginId}_$name", Context.MODE_PRIVATE)

    override fun totalStorageBytes(): Long =
        dirSize(filesDir) + dirSize(cacheDir)

    private fun dirSize(dir: File): Long {
        if (!dir.exists()) return 0L
        return dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    }
}

/**
 * Dynamically publishes Android launcher shortcuts from enabled plugins.
 * Disabling a plugin automatically removes its shortcuts from the launcher!
 */
object DynamicShortcutSync {
    fun publish(context: Context, enabledPlugins: List<ToolboxPlugin>) {
        runCatching {
            // One static shortcut opens recovery without rendering the plugin UI.
            val maxCount = (ShortcutManagerCompat.getMaxShortcutCountPerActivity(context) - 1).coerceIn(0, 4)
            val icon = IconCompat.createWithResource(context, R.mipmap.ic_launcher)
            val shortcuts = enabledPlugins
                .flatMap { plugin -> plugin.shortcuts }
                .take(maxCount)
                .map { spec ->
                    val intent = Intent(context, ToolboxActivity::class.java).apply {
                        action = Intent.ACTION_VIEW
                        spec.extras.forEach { (k, v) -> putExtra(k, v) }
                    }
                    ShortcutInfoCompat.Builder(context, spec.id)
                        .setShortLabel(spec.shortLabel)
                        .setLongLabel(spec.longLabel)
                        .setIcon(icon)
                        .setIntent(intent)
                        .build()
                }
            ShortcutManagerCompat.setDynamicShortcuts(context, shortcuts)
        }
    }
}
