package com.self.toolbox.pluginapi

import android.content.SharedPreferences
import java.io.File

/**
 * Isolated per-plugin storage sandbox provided by Toolbox host so new plugins never collide
 * on SharedPreferences or file names, and Toolbox Settings can inspect or clear plugin data cleanly.
 */
interface PluginStorageSandbox {
    val pluginId: String
    val filesDir: File
    val cacheDir: File
    fun preferences(name: String = "default"): SharedPreferences
    fun totalStorageBytes(): Long
}

/**
 * Declarative Android launcher shortcut exposed by a plugin.
 * Toolbox dynamically publishes shortcuts for enabled plugins and auto-removes them when disabled.
 */
data class PluginShortcut(
    val id: String,
    val shortLabel: String,
    val longLabel: String,
    val extras: Map<String, String> = emptyMap(),
)
