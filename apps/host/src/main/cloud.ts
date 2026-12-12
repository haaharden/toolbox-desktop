import { join } from 'node:path'
import type { CloudAdapter, CloudControl, SecretAccess } from '@toolbox/sdk'
import type { CloudCommand, CloudState } from '../bridge'
import { Drive, DriveIssue, InvalidData, NeedsLogin, verify } from './drive'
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
function syncFailure(error: unknown, group?: string) {
  if (error instanceof NeedsLogin) return loginMessage
  if (error instanceof DriveIssue) return error.message
  if (error instanceof InvalidData || error instanceof SyntaxError) return '同步记录不完整或格式不兼容，已保留原数据'
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOSPC') return '本机空间不足，请释放空间后重试'
    if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') return '本机同步文件被占用或无读写权限，请检查后重试'
    if (code === 'EIO' || code === 'ENOENT') return '无法读写本机同步文件，请核对原文件和备份'
    if (error.name === 'TimeoutError' || code === 'ETIMEDOUT') return '连接超时，稍后自动重试'
    if (error.message === 'fetch failed' || ['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN'].includes(code ?? ''))
      return '连接失败，请检查网络，稍后自动重试'
    if (error.message === 'legacy-github') return '无法读取旧 GitHub 仓库，请核对旧授权或取消迁移后仅同步本机资料'
    if (['编辑期间有新改动', '书架已更新，请重试'].includes(error.message)) return '同步期间本机有新改动，稍后自动重试'
    // Only show known messages. Raw exceptions can contain local paths or request parameters.
    if (group === 'reader' && ['缺少正文，请找回原件', '书库文件不完整', '书库版本无效', '未找到已验证的正文', '未找到可读的原书库'].includes(error.message))
      return error.message
  }
  return group ? '未能合并同步记录，已保留本机数据，请重试' : '连接失败，联网后将自动重试'
}
export class Cloud implements CloudControl {
  private config: Settings = { enabled: [], owned: [] }
  private credentials?: Credentials
  private controller = new AbortController()
  private timer?: ReturnType<typeof setTimeout>
  private pullAt = 0
  private editAt = Infinity
  private revision = 0
  private edits = new Set<string>()
  private activeRun?: Promise<void>
  private activeScope?: string
  private queued?: { only?: string }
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
    this.ready = false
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
    for (const id of this.edits) if (!this.view.rows.some(row => row.id === id && row.enabled)) this.edits.delete(id)
    this.view.pending = this.edits.size > 0
    this.ready = true
    this.pullAt = Date.now() + 100
    this.changed()
    this.schedule()
  }
  private sharedCommitted() { return this.config.owned.some(id => id === 'todo' || id === 'habits') }
  private migrating(id: string) { return this.active(id) && !this.config.owned.includes(id) }
  owner = (id:string) => this.active(id) && this.config.owned.includes(id) ? this.config.account : undefined
  owns = (id: string) => this.config.owned.includes(id) || this.config.enabled.includes(id)
  active = (id: string) => !!this.credentials && this.config.enabled.includes(id)
  edited = () => {
    if (!this.credentials || !this.config.enabled.length) return
    // Plugins report edits without a scope. A reader-only pull cannot acknowledge todo edits.
    for (const row of this.view.rows) if (row.enabled) this.edits.add(row.id)
    if (!this.edits.size) return
    this.revision++
    this.editAt = Date.now() + 2500
    this.view.pending = true
    this.changed()
    this.schedule()
  }
  private schedule() {
    clearTimeout(this.timer)
    if (this.activeRun || !this.ready || !this.credentials || !this.config.enabled.length || this.controller.signal.aborted) return
    const due = this.edits.size ? Math.min(this.editAt, this.pullAt) : this.pullAt
    this.timer = setTimeout(() => { void this.sync() }, Math.max(0, due - Date.now()))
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
    this.queued = undefined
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
    signal.throwIfAborted()
    if (this.mutating || !this.active(id)) throw Error('同步设置已变化，请重试')
    await this.sync(id)
    signal.throwIfAborted()
    const row = this.view.rows.find(r => r.id === id && r.enabled)
    if (this.view.error || row?.error || !row?.success) throw Error(this.view.error || row?.error || '同步未完成，请重试')
  }
  sync = (only?: string, restore?: string, explicit = false): Promise<void> => {
    if (!this.ready || this.mutating || !this.credentials || !this.config.enabled.length || this.controller.signal.aborted) return Promise.resolve()
    if (this.activeRun) {
      // Coalesce explicit requests into one follow-up. A focus event is already covered by a full run.
      if (only || explicit || this.activeScope)
        this.queued = this.queued && this.queued.only !== only ? {} : { only }
      return this.activeRun
    }
    clearTimeout(this.timer)
    this.activeScope = only
    const signal = this.controller.signal
    // A failed run must retain edits, but should back off until the next retry or edit.
    const revision = this.revision
    if (!only || (this.edits.size === 1 && this.edits.has(only))) this.editAt = Infinity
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
          if (revision === this.revision) this.edits.delete(a.id)
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof NeedsLogin) throw error
          Object.assign(row, await replica.status().catch(() => ({})))
          row.error = syncFailure(error, a.id)
        }
      }
    })().catch(error => {
      if (signal.aborted) return
      this.view.error = syncFailure(error)
      if (error instanceof NeedsLogin) this.stop()
    }).finally(() => {
      this.view.running = undefined
      this.view.pending = this.edits.size > 0
      this.activeRun = undefined
      this.activeScope = undefined
      const failed = this.view.error || this.view.rows.some(row => row.enabled && row.error)
      if (!only) this.pullAt = Date.now() + (failed ? 30_000 : 180_000)
      else if (failed) this.pullAt = Math.min(this.pullAt, Date.now() + 30_000)
      const queued = this.queued
      this.queued = undefined
      if (queued && !signal.aborted) return this.sync(queued.only)
      this.changed()
      this.schedule()
    })
    return this.activeRun
  }
  async command(action: CloudCommand, scopes: string[] = [], digest?: string) {
    if (action === 'open') return this.open()
    if (action === 'sync') return this.sync(scopes[0], undefined, true)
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
      await this.start()
    }
  }
}
