import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as sdk from '@toolbox/sdk'
import type { DesktopPluginMain, PluginActions, PluginHostContext, PluginManifest } from '@toolbox/sdk'
import type { InstalledPlugin } from '../bridge'
import { MAX_BUNDLE_SIZE, MAX_UNPACKED_SIZE, PLUGIN_STYLES, safeBundlePath } from '../../../../tools/bundle-format.mjs'
import { sha256, verifyBundle } from './bundleVerifier'
import type { VerifiedBundle } from './bundleVerifier'
import { missing, readJson, validPluginId, writeAtomic } from './storage'

const signedFile = '.bundle.manifest.json'
const archiveFile = '.bundle.tbdx'
const runtime = Symbol.for('toolbox.runtime.v1')
const shared = globalThis as Record<symbol, unknown>
shared[runtime] ??= Object.freeze({ '@toolbox/sdk': sdk })

interface State {
  enabled: boolean
  failures: number
  digest?: string
  warning?: string
}

type RecordEntry = {
  manifest: PluginManifest
  files: ReadonlyMap<string, string>
  state: State
  revision: string
  main?: DesktopPluginMain
  context?: PluginHostContext
  failed: boolean
}

type Activation = { id: string; awaiting: string[] }
type Services = Omit<PluginHostContext, 'pluginId' | 'hostApiLevel' | 'dataDir' | 'actions'>
interface Options {
  root: string
  publicKey: string | Buffer
  baselineDir?: string
  services: (id: string) => Services
  changed?: () => void
  warn?: (error: unknown) => void
}

async function exists(path: string) {
  try { await lstat(path); return true }
  catch (error) { if (missing(error)) return false; throw error }
}

async function readLimited(path: string, max: number) {
  const info = await lstat(path)
  if (!info.isFile() || info.size > max) throw new Error('插件文件无效或大小超出限制')
  return readFile(path)
}

function errorText(error: unknown) { return error instanceof Error ? error.message : String(error) }

export class PluginManager {
  private readonly bus = new sdk.PluginActionBus()
  readonly actions: PluginActions = Object.freeze({
    listEnabledActions: () => this.bus.listEnabledActions(),
    execute: (id: string, params: unknown) => this.bus.execute(id, params),
    actionsFingerprint: () => this.bus.actionsFingerprint(),
  })
  private readonly records = new Map<string, RecordEntry>()
  private readonly operations = new Map<string, Promise<unknown>>()
  private readonly activation = new AsyncLocalStorage<Activation>()
  private readonly activating = new Map<string, Activation>()
  private readonly installed: string
  private installedRealpath?: Promise<string>

  constructor(private readonly options: Options) { this.installed = join(options.root, 'installed_plugins') }

  private slot(id: string, name: string) { return join(this.installed, id, name) }
  private changed() { this.options.changed?.() }
  private warn(error: unknown) { (this.options.warn ?? console.warn)(error) }

  private queue<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.operations.get(id) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(operation)
    this.operations.set(id, next)
    const clean = () => { if (this.operations.get(id) === next) this.operations.delete(id) }
    void next.then(clean, clean)
    return next
  }

  private async recover(id: string) {
    const current = this.slot(id, 'current')
    const previous = this.slot(id, 'previous')
    const staged = this.slot(id, 'staged')
    const retired = this.slot(id, 'retired')
    const rejected = this.slot(id, 'rejected')
    await rm(this.slot(id, 'stage-write'), { recursive: true, force: true })
    if (!(await exists(current))) {
      if (await exists(rejected) && await exists(previous)) await rename(previous, current)
      else if (await exists(staged)) await rename(staged, current)
      else if (await exists(previous)) await rename(previous, current)
    }
    if (!(await exists(previous)) && await exists(retired)) await rename(retired, previous)
    for (const scratch of [staged, retired, rejected]) await rm(scratch, { recursive: true, force: true })
  }

  private async readSlot(id: string, slot: 'current' | 'previous') {
    const directory = this.slot(id, slot)
    if (!(await lstat(directory)).isDirectory()) throw new Error('插件目录无效')
    const [bytes, signed] = await Promise.all([
      readLimited(join(directory, archiveFile), MAX_BUNDLE_SIZE), readLimited(join(directory, signedFile), 16_384),
    ])
    const bundle = await verifyBundle(bytes, signed.toString('utf8'), this.options.publicKey)
    if (bundle.manifest.id !== id) throw new Error('插件路径与签名标识不符')
    // Every addressable file must still match the signed archive before it becomes executable.
    for (const [name, expected] of bundle.files) {
      const file = await this.confinedFile(directory, name)
      if (!(await readLimited(file, expected.length)).equals(expected)) throw new Error('已安装的插件文件与签名不符: ' + name)
    }
    return bundle
  }

  private async confinedFile(directory: string, name: string) {
    this.installedRealpath ??= realpath(this.installed).catch(error => {
      this.installedRealpath = undefined
      throw error
    })
    const root = await this.installedRealpath
    const linkFree = join(root, relative(this.installed, directory), name)
    const resolved = await realpath(linkFree)
    if (relative(linkFree, resolved) || !(await lstat(linkFree)).isFile()) throw new Error('插件文件路径无效')
    return linkFree
  }

  private attach(bundle: VerifiedBundle, saved: State) {
    const state: State = saved.digest === bundle.sha256 ? saved : { enabled: saved.enabled, failures: 0, digest: bundle.sha256 }
    const record: RecordEntry = {
      manifest: bundle.manifest, state, revision: randomUUID(),
      files: new Map([...bundle.files].map(([name, value]) => [name, sha256(value)])), failed: Boolean(state.failures),
    }
    this.records.set(bundle.manifest.id, record)
    return record
  }

  async start() {
    await mkdir(this.installed, { recursive: true })
    for (const item of await readdir(this.installed, { withFileTypes: true })) {
      if (!item.isDirectory() || !validPluginId(item.name)) continue
      const id = item.name
      try {
        await this.recover(id)
        if (!(await exists(this.slot(id, 'current')))) continue
        const state = await readJson<State>(this.slot(id, 'state.json'), { enabled: true, failures: 0 })
        let record = this.attach(await this.readSlot(id, 'current'), state)
        if (record.state.enabled) {
          if (record.state.failures >= 2) record = await this.rollback(record) ?? record
          await this.loadMain(record)
        }
      } catch (error) { this.warn(error) }
    }
    await this.installBaseline()
    await Promise.all([...this.records.values()].map(record => this.autostart(record)))
    this.changed()
  }

  private tombstone(id: string) { return join(this.options.root, 'uninstalled_plugins', id) }

  private async installBaseline() {
    const directory = this.options.baselineDir
    if (!directory) return
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (!missing(error)) this.warn(error)
      return []
    })
    const seen = new Set<string>()
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.tbdx')) continue
      const path = join(directory, entry.name)
      try {
        const signature = (await readLimited(path + '.manifest.json', 16_384)).toString('utf8')
        const { id } = JSON.parse(signature) ?? {}
        if (!validPluginId(id)) throw new Error('插件标识无效')
        if (seen.has(id)) continue
        if (!(await this.skipBaseline(id))) await this.install(await readLimited(path, MAX_BUNDLE_SIZE), signature, true)
        seen.add(id)
      } catch (error) { this.warn(error) }
    }
  }

  private async skipBaseline(id: string) {
    return this.records.has(id) || await exists(this.tombstone(id)) || await exists(this.slot(id, 'current'))
  }

  private async autostart(record?: RecordEntry) {
    if (record?.manifest.activateOnStartup && record.state.enabled && record.main) {
      await this.activate(record.manifest.id, record.revision).catch(async error => {
        this.warn(error)
        const replacement = this.records.get(record.manifest.id)
        if (replacement !== record) await this.autostart(replacement)
      })
    }
  }

  list(): InstalledPlugin[] {
    return [...this.records.values()].map(({ manifest, state, revision, context, failed, files }): InstalledPlugin => ({
      ...manifest, enabled: state.enabled, revision, warning: state.warning,
      status: !state.enabled ? 'disabled' : context ? 'active' : failed ? 'failed' : 'ready',
      stylePath: files.has(PLUGIN_STYLES) ? PLUGIN_STYLES : undefined,
    })).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  }

  async installFiles(bundlePath: string, manifestPath = bundlePath + '.manifest.json', baseline = false) {
    const [bytes, signature] = await Promise.all([readLimited(bundlePath, MAX_BUNDLE_SIZE), readLimited(manifestPath, 16_384)])
    return this.install(bytes, signature.toString('utf8'), baseline)
  }

  async install(bytes: Buffer, signature: string, baseline = false) {
    // Copy caller-owned bytes before asynchronous validation and use that snapshot for extraction and storage.
    bytes = Buffer.from(bytes)
    const bundle = await verifyBundle(bytes, signature, this.options.publicKey)
    const id = bundle.manifest.id
    await this.queue(id, async () => {
      const existing = this.records.get(id)
      if (baseline && await this.skipBaseline(id)) return
      if (existing?.state.digest === bundle.sha256) return
      const stageWrite = this.slot(id, 'stage-write')
      const staged = this.slot(id, 'staged')
      const current = this.slot(id, 'current')
      const previous = this.slot(id, 'previous')
      const retired = this.slot(id, 'retired')
      await this.recover(id)
      await mkdir(stageWrite, { recursive: true })
      try {
        for (const [file, contents] of bundle.files) {
          const target = join(stageWrite, file)
          await mkdir(dirname(target), { recursive: true })
          await writeFile(target, contents, { flag: 'wx' })
        }
        await writeFile(join(stageWrite, archiveFile), bytes)
        await writeFile(join(stageWrite, signedFile), signature)
        await rename(stageWrite, staged)
        if (existing) await this.deactivate(existing)
        const hadPrevious = await exists(previous)
        const hadCurrent = await exists(current)
        if (hadPrevious) await rename(previous, retired)
        try {
          if (hadCurrent) await rename(current, previous)
          try { await rename(staged, current) }
          catch (error) { if (hadCurrent) await rename(previous, current); throw error }
        } catch (error) {
          if (hadPrevious) await rename(retired, previous)
          if (existing?.state.enabled) await this.loadMain(existing).catch(problem => this.warn(problem))
          throw error
        }
        const record = this.attach(bundle, { enabled: existing?.state.enabled ?? true, failures: 0 })
        await this.save(record)
        if (!baseline) await rm(this.tombstone(id), { force: true })
        if (record.state.enabled) await this.loadMain(record).catch(error => this.warn(error))
        await rm(retired, { recursive: true, force: true })
      } finally {
        await rm(stageWrite, { recursive: true, force: true })
        await rm(staged, { recursive: true, force: true })
        this.changed()
      }
    })
    if (!baseline) await this.autostart(this.records.get(id))
    return bundle.manifest
  }

  private save(record: RecordEntry) {
    return writeAtomic(this.slot(record.manifest.id, 'state.json'), JSON.stringify(record.state))
  }

  private async attempt<T>(record: RecordEntry, task: () => Promise<T>, activation: boolean) {
    const failures = record.state.failures
    record.state.failures = failures + 1
    try { await this.save(record) }
    catch (error) { record.state.failures = failures; throw error }
    try {
      const result = await task()
      record.state.failures = activation ? 0 : failures
      record.failed = false
      if (activation && record.state.warning?.startsWith('启动失败')) record.state.warning = undefined
      await this.save(record)
      return result
    } catch (error) {
      record.state.failures = failures + 1
      record.failed = true
      record.state.warning = '启动失败（' + record.state.failures + ' 次）：' + errorText(error)
      await this.save(record)
      if (record.state.failures >= 2) {
        const previous = await this.rollback(record).catch(problem => { this.warn(problem); return undefined })
        if (previous) throw new Error(previous.state.warning)
      }
      throw error
    } finally { this.changed() }
  }

  private async rollback(record: RecordEntry) {
    const id = record.manifest.id
    const previous = this.slot(id, 'previous')
    if (!(await exists(previous))) return
    const bundle = await this.readSlot(id, 'previous')
    const current = this.slot(id, 'current')
    const rejected = this.slot(id, 'rejected')
    await this.deactivate(record)
    await rename(current, rejected)
    try { await rename(previous, current) }
    catch (error) { await rename(rejected, current); throw error }
    const replacement = this.attach(bundle, { enabled: true, failures: 0 })
    replacement.state.warning = record.manifest.version + ' 启动失败，已回退至 ' + bundle.manifest.version
    await this.save(replacement)
    this.warn(replacement.state.warning)
    await rm(rejected, { recursive: true, force: true })
    await this.loadMain(replacement).catch(error => this.warn(error))
    return replacement
  }

  private async loadMain(record: RecordEntry) {
    if (record.main) return record.main
    return this.attempt(record, async () => {
      const { id, mainEntry } = record.manifest
      const file = await this.confinedFile(this.slot(id, 'current'), mainEntry)
      if (sha256(await readLimited(file, MAX_UNPACKED_SIZE)) !== record.files.get(mainEntry)) {
        throw new Error('插件主进程入口与签名不符')
      }
      const url = pathToFileURL(file)
      url.searchParams.set('rev', randomUUID())
      const entry = await import(/* @vite-ignore */ url.href)
      const main: DesktopPluginMain = entry.default ?? entry
      if (typeof main.onActivate !== 'function') throw new Error('插件未导出 onActivate')
      const { revision } = record
      this.bus.register(id, main.actions ?? [], () => this.activate(id, revision))
      record.main = main
      return main
    }, false)
  }

  private require(id: string, revision?: string) {
    const record = this.records.get(id)
    if (!record || (revision !== undefined && revision !== record.revision)) throw new Error('插件已变更，请重新打开')
    return record
  }

  private hasActivationPath(from: string, target: string): boolean {
    return from === target || (this.activating.get(from)?.awaiting.some(id => this.hasActivationPath(id, target)) ?? false)
  }

  async activate(id: string, revision?: string): Promise<PluginHostContext> {
    const caller = this.activation.getStore()
    if (!caller || this.activating.get(caller.id) !== caller) return this.activateQueued(id, revision)
    if (this.hasActivationPath(id, caller.id)) throw new Error('插件激活出现循环依赖: ' + id)
    caller.awaiting.push(id)
    try { return await this.activateQueued(id, revision) }
    finally { caller.awaiting.splice(caller.awaiting.indexOf(id), 1) }
  }

  private activateQueued(id: string, revision?: string) {
    return this.queue(id, async () => {
      const record = this.require(id, revision)
      if (!record.state.enabled) throw new Error('插件已停用')
      if (record.context) return record.context
      const main = await this.loadMain(record)
      return this.attempt(record, async () => {
        const services = this.options.services(id)
        const dataDir = join(this.options.root, 'plugins', id, 'data')
        await mkdir(dataDir, { recursive: true })
        const generation = record.revision
        let valid = true
        const isCurrent = () => valid && record.state.enabled && record.revision === generation
        const ctx = Object.freeze<PluginHostContext>({
          ...services, pluginId: id, hostApiLevel: sdk.HOST_API_LEVEL, dataDir, actions: this.actions,
          registerHotkey: (key, accelerator, handler) => isCurrent() && services.registerHotkey(key, accelerator, () => {
            if (isCurrent()) return handler()
          }),
          emit: (event, payload) => { if (isCurrent()) services.emit(event, payload) },
        })
        const scope: Activation = { id, awaiting: [] }
        this.activating.set(id, scope)
        try {
          await this.activation.run(scope, () => main.onActivate(ctx))
        } catch (error) {
          valid = false
          await Promise.resolve().then(() => main.onDeactivate?.()).catch(problem => this.warn(problem))
          ctx.unregisterHotkeys()
          throw error
        } finally { this.activating.delete(id) }
        record.context = ctx
        return ctx
      }, true)
    })
  }

  async invoke(id: string, revision: string, method: string, payload: unknown) {
    const ctx = await this.activate(id, revision)
    const record = this.require(id, revision)
    const rpc = record.main?.rpc
    const handler = rpc && Object.hasOwn(rpc, method) ? rpc[method] : undefined
    if (!record.state.enabled || record.context !== ctx || typeof handler !== 'function') throw new Error('插件调用不可用: ' + method)
    return handler(payload, ctx)
  }

  private async deactivate(record: RecordEntry) {
    const id = record.manifest.id
    this.bus.unregister(id)
    const ctx = record.context
    record.context = undefined
    const main = record.main
    record.main = undefined
    record.revision = randomUUID()
    if (ctx) {
      try { await main?.onDeactivate?.() }
      catch (error) { this.warn(error) }
      finally { ctx.unregisterHotkeys() }
    }
  }

  async setEnabled(id: string, enabled: boolean) {
    await this.queue(id, async () => {
      const record = this.require(id)
      if (record.state.enabled === enabled) return
      record.state.enabled = enabled
      try { await this.save(record) }
      catch (error) { record.state.enabled = !enabled; throw error }
      if (enabled) await this.loadMain(record).catch(error => this.warn(error))
      else await this.deactivate(record)
      this.changed()
    })
    if (enabled) await this.autostart(this.records.get(id))
  }

  async uninstall(id: string) {
    await this.queue(id, async () => {
      const record = this.require(id)
      await writeAtomic(this.tombstone(id), 'uninstalled\n')
      await this.deactivate(record)
      await rm(join(this.installed, id), { recursive: true, force: true })
      this.records.delete(id)
      this.changed()
    })
  }

  async readRendererFile(id: string, name: string, revision: string | null) {
    const record = this.records.get(id)
    if (!record?.state.enabled || (revision && revision !== record.revision) || !safeBundlePath(name)
      || (name !== record.manifest.uiEntry && !name.startsWith('assets/'))) return
    const expected = record.files.get(name)
    if (!expected) return
    const file = await this.confinedFile(this.slot(id, 'current'), name)
    const bytes = await readLimited(file, MAX_UNPACKED_SIZE)
    if (sha256(bytes) === expected && this.records.get(id) === record && record.state.enabled && (!revision || revision === record.revision)) return bytes
  }

  async stop() {
    await Promise.all([...this.records].map(([id, record]) => this.queue(id, () => this.deactivate(record))))
  }
}
