package com.self.toolbox.pluginapi

import android.content.Context

/**
 * Typed service registry hosted by [ToolboxHostApp] so plugin Services, BroadcastReceivers,
 * AccessibilityServices, and Widgets can locate their own runtime host WITHOUT forcing
 * `ToolboxApplication` to implement any plugin-specific interface.
 */
interface ToolboxServiceRegistry {
    /** Registers a pre-built singleton service implementation. */
    fun <T : Any> register(type: Class<T>, ownerPluginId: String, instance: T)

    /**
     * Registers a lazy factory that only activates the owning plugin on first lookup.
     * Calling this at startup costs near-zero CPU/RAM.
     */
    fun <T : Any> registerLazy(type: Class<T>, ownerPluginId: String, factory: () -> T)

    /** Resolves a registered service, returning null if unregistered or owning plugin is disabled. */
    fun <T : Any> find(type: Class<T>): T?

    /** Removes all services owned by [pluginId]. */
    fun unregisterOwnedBy(pluginId: String)
}

/**
 * Single Application contract implemented by `ToolboxApplication`.
 * Host Application never imports or implements any concrete plugin interface.
 */
interface ToolboxHostApp {
    fun refreshShortcuts() {}
    val services: ToolboxServiceRegistry
    val actionBus: PluginActionBus
    fun storageFor(pluginId: String): PluginStorageSandbox
}

inline fun <reified T : Any> ToolboxServiceRegistry.find(): T? = find(T::class.java)

inline fun <reified T : Any> Context.findToolboxService(): T? {
    val app = applicationContext
    if (app is ToolboxHostApp) {
        return app.services.find(T::class.java)
    }
    @Suppress("UNCHECKED_CAST")
    return app as? T
}

inline fun <reified T : Any> Context.requireToolboxService(): T =
    findToolboxService<T>()
        ?: error("Required Toolbox service ${T::class.java.simpleName} is unavailable or its plugin is disabled.")
