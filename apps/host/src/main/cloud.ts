import { join } from 'node:path'
import type { CloudAdapter, CloudControl, SecretAccess } from '@toolbox/sdk'
import type { CloudCommand, CloudState } from '../bridge'
import { Drive, InvalidData, NeedsLogin, verify } from './drive'
import { authorize, refreshToken } from './google'
import type { Credentials } from './google'
import { Replica, prefixFor } from './replica'
import { readJson, writeAtomic } from './storage'

interface Settings {
  account?: string
  enabled: string[]
  owned: string[]
  legacy?: boolean
  signedOut?: boolean
  switching?: boolean
}
const loginMessage = '授权已失效或账号有变，请重新连接原账号'
export class Cloud implements CloudControl {
  private config: Settings = { enabled: [], owned: [] }
  private credentials?: Credentials
  private controller = new AbortController()
  private timer?: ReturnType<typeof setTimeout>
  private activeRun?: Promise<void>
  private mutating = false
  private ready = false
  readonly view: CloudState = { connected: false, authorizing: false, pending: false, rows: [] }
  constructor(private root: string, private vault: SecretAccess, private old: SecretAccess,
    private adapters: () => CloudAdapter[], private changed: () => void, readonly open: () => void,
    private external: (url: string) => Promise<void>) {}
  private get file() { return join(this.root, 'settings.json') }
  private async save(next: Settings) {
    await writeAtomic(this.file, JSON.stringify(next))
    this.config = next
  }
  private replica(adapter: CloudAdapter) {
    const account = this.config.account
    verify(account && /^[a-f0-9]{64}$/.test(account) && /^[a-z]+$/.test(adapter.id))
    return new Replica(join(this.root, account), adapter)
  }
  async load() {
    try {
      await this.loadCredentials()
    } catch {
      // A damaged credential or index must never prevent offline use or enable another source.
      this.credentials = undefined
      this.view.error = '无法读取云同步设置，请重新连接'
    }
  }
  private async loadCredentials() {
    this.config = await readJson(this.file, this.config)
    verify(Array.isArray(this.config.enabled) && Array.isArray(this.config.owned))
    if (!this.config.signedOut) {
      const value = await this.vault.get('google')
      if (value) this.credentials = JSON.parse(value)
      else if (!this.config.account) {
        const prior = JSON.parse(await this.old.get('connection') ?? '{}')
        if (prior.provider === 'drive' && prior.refreshToken) {
          this.credentials = { refreshToken: prior.refreshToken }
          await this.vault.set('google', JSON.stringify(this.credentials))
          await this.save({ legacy: true, enabled: ['reader'], owned: ['reader'] })
        }
      }
    }
  }
  async start() {
    this.ready = true
    this.view.rows = await Promise.all(this.adapters().map(async a => ({
      id: a.id, title: a.title, enabled: this.active(a.id), history: [],
      ...(this.config.account && this.active(a.id) ? await this.replica(a).status().catch(() => ({ error: '同步记录损坏，已保留本机内容' })) : {}),
    })))
    this.view.connected = !!this.credentials
    this.view.legacy = this.config.legacy
    this.view.switching = this.config.switching
    this.changed()
    this.schedule(100)
  }
  owns = (id: string) => this.config.owned.includes(id)
  active = (id: string) => !!this.credentials && this.config.enabled.includes(id)
  edited = () => {
    if (!this.credentials || !this.config.enabled.length) return
    this.view.pending = true
    this.changed()
    this.schedule(2500)
  }
  private schedule(ms: number) {
    clearTimeout(this.timer)
    if (this.ready && this.credentials && this.config.enabled.length && !this.controller.signal.aborted)
      this.timer = setTimeout(() => { void this.sync() }, ms)
  }
  async reconfigure(update: () => Promise<void>) {
    verify(!this.mutating)
    this.mutating = true
    this.stop()
    try {
      await this.activeRun
      await update()
    } finally {
      this.controller = new AbortController()
      this.mutating = false
      await this.start()
    }
  }
  stop() {
    clearTimeout(this.timer)
    this.controller.abort()
  }
  private async drive(signal: AbortSignal) {
    const credentials = this.credentials
    if (!credentials) throw new NeedsLogin()
    const drive = new Drive(async () => {
      try { return (await refreshToken(credentials)).access_token }
      catch (e) { if (String(e).includes('400') || String(e).includes('401')) throw new NeedsLogin(); throw e }
    }, signal)
    const account = await drive.identify(this.config.account)
    signal.throwIfAborted()
    if (!this.config.account) await this.save({ ...this.config, account })
    return drive
  }
  async attachment(id: string, name: string) {
    const a = this.adapters().find(row => row.id === id)
    verify(a && this.active(id) && /^b-[a-f0-9]{64}$/.test(name))
    const signal = this.controller.signal
    const files = await (await this.drive(signal)).collection(prefixFor(a), { files: {} })
    const bytes = await files.read(name)
    files.check()
    return bytes
  }
  sync = (only?: string, restore?: string): Promise<void> => {
    if (!this.ready || this.mutating || !this.credentials || !this.config.enabled.length || this.controller.signal.aborted) return Promise.resolve()
    if (this.activeRun) return this.activeRun
    const signal = this.controller.signal
    this.view.pending = false
    this.view.running = '正在连接'
    this.view.error = undefined
    this.changed()
    this.activeRun = (async () => {
      const drive = await this.drive(signal)
      for (const a of this.adapters()) {
        if (!this.active(a.id) || (only && a.id !== only)) continue
        signal.throwIfAborted()
        this.view.running = a.title
        this.changed()
        const row = this.view.rows.find(row => row.id === a.id)!
        const replica = this.replica(a)
        try {
          await replica.run(drive, restore)
          Object.assign(row, await replica.status(), { error: undefined })
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof NeedsLogin) throw error
          Object.assign(row, await replica.status().catch(() => ({})))
          row.error = error instanceof InvalidData ? '文件不完整或版本不兼容，已保留原数据' :
            !row.success ? '首次合并未完成，请检查网络和原同步源后重试' : '同步未完成，请重试'
          this.view.pending = true
        }
      }
    })().catch(error => {
      if (signal.aborted) return
      this.view.pending = true
      this.view.error = error instanceof NeedsLogin ? loginMessage : '连接失败，联网后将自动重试'
      if (error instanceof NeedsLogin) this.stop()
    }).finally(() => {
      this.view.running = undefined
      this.activeRun = undefined
      this.view.pending ||= this.view.rows.some(row => row.enabled && !!row.error)
      this.changed()
      this.schedule(this.view.pending ? 30_000 : 180_000)
    })
    return this.activeRun
  }
  async command(action: CloudCommand, scopes: string[] = [], digest?: string) {
    if (action === 'open') return this.open()
    if (action === 'sync') return this.sync(scopes[0])
    if (action === 'cancel') { if (this.view.authorizing) this.stop(); return }
    if (this.mutating) return
    if (action === 'restore') {
      verify(!this.activeRun && scopes.length === 1 && this.active(scopes[0]!) && digest)
      return this.sync(scopes[0], digest)
    }
    this.mutating = true
    this.stop()
    await this.activeRun
    this.controller = new AbortController()
    const signal = this.controller.signal
    try {
      this.view.error = undefined
      if (action === 'login') {
        this.view.authorizing = true
        this.changed()
        const grant = await authorize({ openExternal: this.external }, signal)
        const drive = new Drive(async () => (await refreshToken(grant)).access_token, signal)
        const account = await drive.identify()
        signal.throwIfAborted()
        // Credentials are pinned to this account before any group can run.
        const switching = this.config.switching || (!!this.config.account && account !== this.config.account)
        const previous = this.config
        await this.save({ ...previous, enabled: [], account, signedOut: false, legacy: false, switching })
        try {
          signal.throwIfAborted()
          await this.vault.set('google', JSON.stringify(grant))
        } catch (error) {
          await this.save(previous)
          throw error
        }
        this.credentials = grant
        this.view.consent = true
      } else if (action === 'disconnect') {
        await this.save({ ...this.config, enabled: [], signedOut: true, legacy: false })
        this.credentials = undefined
        this.view.consent = false
        await this.vault.delete('google')
        const prior = JSON.parse(await this.old.get('connection') ?? '{}')
        if (prior.provider === 'drive') await this.old.delete('connection')
      } else {
        verify(this.credentials && ['enable', 'disable'].includes(action) && Array.isArray(scopes) && scopes.length &&
          scopes.every(id => this.adapters().some(a => a.id === id)))
        const on = action === 'enable'
        const enabled = on ? [...new Set(scopes)] : this.config.enabled.filter(id => !scopes.includes(id))
        await this.save({ ...this.config, switching: false, legacy: false, enabled, owned: [...new Set([...this.config.owned, ...scopes])] })
        this.view.consent = false
        this.view.switching = false
      }
    } catch {
      this.view.error = action === 'login' ? '未完成登录，可重新连接' : '设置未保存，请重试'
    } finally {
      if (signal.aborted) this.controller = new AbortController()
      this.mutating = this.view.authorizing = false
      this.view.pending = !!this.credentials && !!this.config.enabled.length
      await this.start()
    }
  }
}
