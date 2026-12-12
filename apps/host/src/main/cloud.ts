import { join } from 'node:path'
import type { CloudAdapter, CloudControl, SecretAccess } from '@toolbox/sdk'
import type { CloudCommand, CloudState } from '../bridge'
import { Drive, InvalidData, NeedsLogin, verify } from './drive'
import { authorize, refreshToken } from './google'
import type { Credentials } from './google'
import { Replica, prefixFor } from './replica'
import { readJson, writeAtomic } from './storage'

interface Settings {
  format?: number
  hidden?: string[]
  imports?: string[]
  account?: string
  enabled: string[]
  owned: string[]
  verifiedOwnership?: boolean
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
    return new Replica(join(this.root, account, 'v2'), adapter)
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
  // Older settings included attempted migrations. Only a durable checkpoint proves a handoff.
  // Also close the crash window between a checkpoint and the account settings write.
  private async recoverOwnership() {
    const c = this.config
    const owned = new Set(c.verifiedOwnership ? c.owned : c.legacy ? ['reader'] : [])
    const candidates = [...new Set([...c.owned, ...c.enabled])].filter(id => !owned.has(id) && /^[a-z]+$/.test(id))
    if (!candidates.length) return
    if (c.account && c.format === 2) for (const id of candidates) {
      const checkpoint = await readJson(join(this.root, c.account, 'v2', id + '.json'), { success: 0 })
      if (checkpoint.success > 0) owned.add(id)
    }
    if (!c.verifiedOwnership || owned.size !== c.owned.length)
      await this.save({ ...c, owned: [...owned], verifiedOwnership: true })
  }
  private async loadCredentials() {
    this.config = await readJson(this.file, this.config)
    verify(Array.isArray(this.config.enabled) && Array.isArray(this.config.owned))
    verify(!this.config.account || /^[a-f0-9]{64}$/.test(this.config.account))
    if (this.config.format !== 2) {
      const prior = JSON.parse(await this.old.get('connection') ?? '{}')
      const hidden = [...new Set([...this.config.enabled,...this.config.owned,...(prior.provider === 'drive' ? ['reader'] : [])])]
      await this.save({...this.config,format:2,signedOut:true,legacy:!!hidden.length,hidden,enabled:[],owned:[]})
    }
    await this.recoverOwnership()
    if (!this.config.signedOut) {
      const value = await this.vault.get('google')
      if (value) this.credentials = JSON.parse(value)

    }
  }
  async start() {
    this.ready = true
    const adapters = this.adapters()
    for (const a of adapters) await a.selectionChanged?.().catch(() => {
      this.view.error = '旧来源设置读取失败，请核对原配置后重试'
    })
    this.view.rows = await Promise.all(adapters.map(async a => ({
      id: a.id, title: a.title, enabled: this.active(a.id), migrating: this.migrating(a.id), history: [],
      ...(this.config.account && this.active(a.id) ? await this.replica(a).status().catch(() => ({ error: '同步记录损坏，已保留本机内容' })) : {}),
    })))
    this.view.connected = !!this.credentials
    this.view.accountTag = this.credentials ? this.config.account?.slice(0, 10) : undefined
    this.view.sharedPaused = this.owns('todo') || this.owns('habits')
    this.view.sharedCommitted = this.sharedCommitted()
    this.view.legacy = this.config.legacy
    this.view.switching = this.config.switching
    this.changed()
    this.schedule(100)
  }
  private sharedCommitted() { return this.config.owned.some(id => id === 'todo' || id === 'habits') }
  private migrating(id: string) { return this.active(id) && !this.config.owned.includes(id) }
  owner = (id:string) => this.active(id) && this.config.owned.includes(id) ? this.config.account : undefined
  owns = (id: string) => this.config.owned.includes(id) || this.config.enabled.includes(id)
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
    if (!this.config.account) {
      await this.save({ ...this.config, account })
      this.view.accountTag = account.slice(0, 10)
    }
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
  async syncScope(id: string) {
    const signal = this.controller.signal
    await this.activeRun
    signal.throwIfAborted()
    if (this.mutating || !this.active(id)) throw Error('同步设置已变化，请重试')
    await this.sync(id)
    signal.throwIfAborted()
    const row = this.view.rows.find(r => r.id === id && r.enabled)
    if (this.view.error || row?.error || !row?.success) throw Error(this.view.error || row?.error || '同步未完成，请重试')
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
      const adapters = this.adapters()
      const blocked = new Set<string>()
      if (this.config.account) for (const a of adapters) {
        if (!this.migrating(a.id) || (only && only !== a.id)) continue
        try { await this.replica(a).protect() } catch (error) {
          this.view.rows.find(r => r.id === a.id)!.error = error instanceof SyntaxError || error instanceof InvalidData
            ? '本机数据或历史校验失败，请保留原文件并检查备份后重试' : '本机备份读写失败，请检查可用空间和文件权限后重试'
          blocked.add(a.id)
        }
      }
      if (!adapters.some(a => this.active(a.id) && (!only || only === a.id) && !blocked.has(a.id))) return
      const drive = await this.drive(signal)
      for (const a of adapters) {
        if (blocked.has(a.id)) continue
        if (!this.active(a.id) || (only && a.id !== only)) continue
        signal.throwIfAborted()
        this.view.running = a.title
        this.changed()
        const row = this.view.rows.find(row => row.id === a.id)!
        const replica = this.replica(a)
        try {
          await replica.run(drive, restore, this.config.hidden?.includes(a.id), this.config.imports?.includes(a.id))
          if (!this.config.owned.includes(a.id)) await this.save({ ...this.config, hidden:this.config.hidden?.filter(id=>id!==a.id), verifiedOwnership: true, owned: [...this.config.owned, a.id] })
          this.view.sharedCommitted = this.sharedCommitted()
          Object.assign(row, await replica.status(), { error: undefined, migrating: false })
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof NeedsLogin) throw error
          Object.assign(row, await replica.status().catch(() => ({})))
          row.error = error instanceof Error && error.message === 'legacy-github' ? '无法读取旧 GitHub 仓库，请核对旧授权或取消迁移后仅同步本机资料' :
            a.id === 'reader' ? '书库或正文未通过校验。请核对原书、收件内容及读取权限，补齐后重试' :
            error instanceof InvalidData ? '文件不完整或版本不兼容，已保留原数据' :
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
      verify(!this.activeRun && scopes.length === 1 && this.active(scopes[0]!) && !this.migrating(scopes[0]!) && digest)
      return this.sync(scopes[0], digest)
    }
    this.mutating = true
    this.stop()
    await this.activeRun
    this.controller = new AbortController()
    const signal = this.controller.signal
    try {
      this.view.error = undefined
      await this.recoverOwnership()
      if (action === 'login') {
        this.view.authorizing = true
        this.changed()
        const grant = await authorize({ openExternal: this.external }, signal, !!this.config.hidden?.length)
        const drive = new Drive(async () => (await refreshToken(grant)).access_token, signal)
        const account = await drive.identify()
        signal.throwIfAborted()
        // Credentials are pinned to this account before any group can run.
        const switching = this.config.switching || (!!this.config.account && account !== this.config.account) ||
          (!!this.config.legacy && !this.config.account)
        const previous = this.config
        const same = !previous.signedOut && previous.account === account
        await this.save({ ...previous, format:2, imports: same ? previous.imports : [], enabled: same ? previous.enabled : [], account, signedOut: false,
          owned: previous.account === account ? previous.owned : [], hidden: previous.account && previous.account !== account ? [] : previous.hidden,
          legacy: previous.legacy, switching })
        try {
          signal.throwIfAborted()
          await this.vault.set('google', JSON.stringify(grant))
        } catch (error) {
          await this.save(previous)
          throw error
        }
        this.credentials = grant
        this.view.consent = !same || !previous.enabled.length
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
        const requested = on && digest ? digest.split(',') : []
        verify(requested.every(id=>enabled.includes(id)))
        const imports = enabled.filter(id=>this.active(id) ? this.config.imports?.includes(id) : requested.includes(id))
        await this.save({ ...this.config, verifiedOwnership: true, switching: false, legacy: false, enabled, imports })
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
