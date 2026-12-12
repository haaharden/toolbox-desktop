import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { access, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { HOST_API_LEVEL, PluginActionBus } from '@toolbox/sdk'
import type { DesktopPluginMain, HostActivity, PluginActions, PluginHostContext, PluginManifest } from '@toolbox/sdk'
import type { InstalledPlugin } from '../bridge'
import { missing, readJson, validPluginId, writeAtomic } from './storage'

export interface BuiltinPlugin {
  manifest: PluginManifest
  load: () => Promise<{ default: DesktopPluginMain }>
}

type Entry = BuiltinPlugin & {
  enabled: boolean
  revision: string
  main?: DesktopPluginMain
  context?: PluginHostContext
  releaseHotkeys?: () => void
  warning?: string
  tail?: Promise<unknown>
  activation?: Promise<PluginHostContext>
}
type Services = Omit<PluginHostContext, 'pluginId' | 'hostApiLevel' | 'dataDir' | 'actions'>
interface Options {
  root: string
  plugins: readonly BuiltinPlugin[]
  services: (id: string) => Services
  changed?: () => void
  warn?: (error: unknown) => void
}

export class PluginManager {
  private readonly bus = new PluginActionBus()
  readonly actions: PluginActions = Object.freeze({
    listEnabledActions: () => this.bus.listEnabledActions(),
    execute: (id: string, params: unknown) => this.bus.execute(id, params),
    actionsFingerprint: () => this.bus.actionsFingerprint(),
  })
  private readonly entries = new Map<string, Entry>()
  private readonly activationScope = new AsyncLocalStorage<{ id: string; waiting: Set<string> }>()
  private readonly activationWaits = new Map<string, Set<string>>()
  private readonly statePath: string
  private flags: Record<string, unknown> = {}
  private writing = Promise.resolve()
  private ready = false
  private stopped = false

  constructor(private readonly options: Options) {
    this.statePath = join(options.root, 'plugins-state.json')
    for (const plugin of options.plugins) {
      const { id } = plugin.manifest
      if (!validPluginId(id) || this.entries.has(id)) throw new Error('插件标识无效或重复: ' + id)
      this.entries.set(id, { ...plugin, enabled: true, revision: randomUUID() })
    }
  }

  private warn(error: unknown) { (this.options.warn ?? console.warn)(error) }
  private changed() { if (this.ready) this.options.changed?.() }
  private queue<T>(entry: Entry, operation: () => Promise<T>): Promise<T> {
    const job = (entry.tail ?? Promise.resolve()).catch(() => {}).then(operation)
    entry.tail = job
    return job
  }

  async start() {
    const saved = await readJson<Record<string, unknown> | null>(this.statePath, null).catch(error => { this.warn(error) })
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.flags = saved
    let migrated = false
    for (const [id, entry] of this.entries) {
      if (typeof this.flags[id] !== 'boolean') {
        // Import v0.2 switches and uninstall markers once, leaving legacy files in place.
        const uninstalled = await access(join(this.options.root, 'uninstalled_plugins', id)).then(() => true, error => {
          if (!missing(error)) this.warn(error)
          return false
        })
        const old = uninstalled ? { enabled: false }
          : await readJson<{ enabled?: unknown } | null>(join(this.options.root, 'installed_plugins', id, 'state.json'), null)
            .catch(error => { this.warn(error) })
        if (typeof old?.enabled === 'boolean') { this.flags[id] = old.enabled; migrated = true }
      }
      entry.enabled = this.flags[id] !== false
      // Actions have to be discoverable before any plugin activates.
      if (entry.enabled) await this.load(entry).catch(error => this.warn(error))
    }
    if (migrated) await writeAtomic(this.statePath, JSON.stringify(this.flags)).catch(error => this.warn(error))
    this.ready = true
    this.changed()
    await Promise.all([...this.entries.values()].map(entry => this.autostart(entry)))
  }

  list(): InstalledPlugin[] {
    if (!this.ready) return []
    return [...this.entries.values()].map(({ manifest, enabled, context, revision, warning }): InstalledPlugin => ({
      ...manifest, enabled, revision, warning, status: !enabled ? 'disabled' : context ? 'active' : warning ? 'failed' : 'ready',
    })).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  }

  private entry(id: string, revision?: string) {
    const entry = this.entries.get(id)
    if (!entry || (revision !== undefined && entry.revision !== revision)) throw new Error('插件已变更，请重新打开')
    return entry
  }

  adapters() {
    return [...this.entries.values()].flatMap(entry => entry.enabled && entry.context && entry.main?.cloud
      ? entry.main.cloud(entry.context) : [])
  }

  async prepareCloud() {
    for (const entry of this.entries.values()) {
      if (entry.enabled && entry.main?.cloud) await this.activate(entry.manifest.id).catch(() => {})
    }
  }

  private async load(entry: Entry) {
    const { id } = entry.manifest
    try {
      if (entry.manifest.minHostApi > HOST_API_LEVEL) throw new Error('插件要求更高的宿主 API 版本')
      const main = entry.main ?? (await entry.load()).default
      if (typeof main?.onActivate !== 'function') throw new Error('插件未导出 onActivate')
      const { revision } = entry
      this.bus.register(id, main.actions ?? [], () => this.activate(id, revision))
      return entry.main = main
    } catch (error) { this.failure(entry, error); throw error }
  }

  private failure(entry: Entry, error: unknown) {
    entry.warning = '启动失败：' + (error instanceof Error ? error.message : String(error))
    this.changed()
  }

  private async autostart(entry: Entry) {
    if (entry.enabled && entry.main && entry.manifest.activateOnStartup && !this.stopped) {
      await this.activate(entry.manifest.id, entry.revision).catch(error => this.warn(error))
    }
  }

  // Follow only waits from active hooks so concurrent roots can share a dependency.
  private waitsFor(from: string, target: string, seen = new Set<string>()): boolean {
    if (from === target) return true
    if (seen.has(from)) return false
    seen.add(from)
    return [...(this.activationWaits.get(from) ?? [])].some(next => this.waitsFor(next, target, seen))
  }

  async activate(id: string, revision?: string): Promise<PluginHostContext> {
    const entry = this.entry(id, revision)
    const generation = entry.revision
    const scope = this.activationScope.getStore()
    const caller = scope && this.activationWaits.get(scope.id) === scope.waiting ? scope : undefined
    if (caller && this.waitsFor(id, caller.id)) throw new Error('插件激活出现循环依赖: ' + id)
    caller?.waiting.add(id)
    if (!entry.activation || entry.activation !== entry.tail) {
      entry.activation = this.queue(entry, () => this.activateEntry(entry, id, generation))
    }
    const pending = entry.activation
    try {
      const ctx = await pending
      this.entry(id, revision)
      return ctx
    } finally {
      if (entry.activation === pending) entry.activation = undefined
      caller?.waiting.delete(id)
    }
  }

  private async activateEntry(entry: Entry, id: string, revision: string) {
    this.entry(id, revision)
    if (!entry.enabled || this.stopped) throw new Error('插件已停用')
    if (entry.context) return entry.context
    const main = entry.main ?? await this.load(entry)
    const generation = entry.revision
    let valid = true
    const current = () => valid && !this.stopped && entry.enabled && entry.revision === generation
    const dataDir = join(this.options.root, 'plugins', id, 'data')
    try {
      await mkdir(dataDir, { recursive: true })
      const services = this.options.services(id)
      entry.releaseHotkeys = services.unregisterHotkeys
      const ctx = Object.freeze<PluginHostContext>({
        ...services, pluginId: id, hostApiLevel: HOST_API_LEVEL, dataDir,
        actions: Object.freeze<PluginActions>({ ...this.actions, execute: async (action, params) => {
          if (!current()) throw new Error('插件已停用')
          return this.actions.execute(action, params)
        } }),
        notify: options => { if (current()) services.notify(options) },
        registerHotkey: (key, accelerator, handler) => current() && services.registerHotkey(key, accelerator, () => {
          if (current()) handler()
        }),
        unregisterHotkeys: () => { if (current()) services.unregisterHotkeys() },
        emit: (event, payload) => { if (current()) services.emit(event, payload) },
      })
      const waiting = new Set<string>()
      this.activationWaits.set(id, waiting)
      try { await this.activationScope.run({ id, waiting }, () => main.onActivate(ctx)) }
      finally { this.activationWaits.delete(id) }
      entry.context = ctx
      entry.warning = undefined
      this.changed()
      return ctx
    } catch (error) {
      valid = false
      if (entry.releaseHotkeys) await this.cleanup(entry)
      this.failure(entry, error)
      throw error
    }
  }

  async invoke(id: string, revision: string, method: string, payload: unknown) {
    const ctx = await this.activate(id, revision)
    const entry = this.entry(id, revision)
    const rpc = entry.main?.rpc
    if (!this.stopped && entry.enabled && entry.context === ctx && rpc && Object.hasOwn(rpc, method) && typeof rpc[method] === 'function') {
      return rpc[method](payload, ctx)
    }
    throw new Error('插件调用不可用: ' + method)
  }

  private async cleanup(entry: Entry) {
    try { await entry.main?.onDeactivate?.() }
    catch (error) { this.warn(error) }
    finally { entry.releaseHotkeys?.(); entry.releaseHotkeys = undefined }
  }

  private async deactivate(entry: Entry) {
    const { id } = entry.manifest
    this.bus.unregister(id)
    entry.revision = randomUUID()
    if (!entry.context) return
    entry.context = undefined
    await this.cleanup(entry)
  }

  async setEnabled(id: string, enabled: boolean) {
    const entry = this.entry(id)
    await this.queue(entry, async () => {
      if (this.stopped) throw new Error('插件已停用')
      if (entry.enabled === enabled) return
      const commit = this.writing.then(async () => {
        const next = { ...this.flags, [id]: enabled }
        await writeAtomic(this.statePath, JSON.stringify(next))
        this.flags = next
      })
      this.writing = commit.catch(() => {})
      await commit
      entry.enabled = enabled
      if (enabled) await this.load(entry).catch(error => this.warn(error))
      else await this.deactivate(entry)
      this.changed()
    })
    if (enabled) await this.autostart(entry)
  }

  hostActivity(activity: HostActivity) {
    if (this.stopped) return
    for (const entry of this.entries.values()) {
      if (!entry.context) continue
      try { entry.main?.onHostActivity?.(activity) }
      catch (error) { this.warn(error) }
    }
  }

  async stop() {
    this.stopped = true
    await Promise.all([...this.entries.values()].map(entry => this.queue(entry, () => this.deactivate(entry))))
  }
}
