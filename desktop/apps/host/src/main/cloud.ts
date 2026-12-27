import { join } from 'node:path'
import type { CloudAdapter, CloudControl, SecretAccess } from '@toolbox/sdk'
import type { CloudCommand, CloudState } from '../bridge'
import { Drive, DriveIssue, InvalidData, NeedsLogin, stopsExportBatch, verify } from './drive'
import { authorize, refreshToken } from './google'
import type { Credentials } from './google'
import { Replica } from './replica'
import { readJson, writeAtomic } from './storage'

interface Settings {
  account?: string
  enabled: string[]
  signedOut?: boolean
  switching?: boolean
}
const loginMessage = '授权已失效或账号有变，请重新连接原账号'
const supportedScopes = new Set(['todo', 'habits', 'meals', 'diet', 'symptoms', 'articles', 'focus'])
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
    if (stopsExportBatch(error))
      return '连接失败，请检查网络，稍后自动重试'
    if (error.message === '编辑期间有新改动') return '同步期间本机有新改动，稍后自动重试'
  }
  return group ? '未能合并同步记录，已保留本机数据，请重试' : '连接失败，联网后将自动重试'
}
export class Cloud implements CloudControl {
  private config: Settings = { enabled: [] }
  private credentials?: Credentials
  private verified?: { account: string; email?: string }
  private controller = new AbortController()
  private timer?: ReturnType<typeof setTimeout>
  private pullAt = 0
  private focusAt = Infinity
  private grant?: { credentials: Credentials; token: string; expires: number }
  private editAt = Infinity
  private revision = 0
  private edits = new Set<string>()
  private activeRun?: Promise<void>
  private detailRun?: { controller: AbortController; promise: Promise<void> }
  private activeScope?: string
  private queued?: { only?: string }
  private mutating = false
  private ready = false
  readonly view: CloudState = { connected: false, authorizing: false, pending: false, rows: [] }
  constructor(private root: string, private vault: SecretAccess,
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
    this.verified = undefined
    this.credentials = undefined
    try {
      await this.loadCredentials()
    } catch {
      // A damaged credential or index must never prevent offline use or enable another source.
      this.credentials = undefined
      this.view.error = '无法读取云同步设置，请重新连接'
    }
  }
  private showIdentity() {
    const account = this.credentials && !this.view.needsLogin ? this.config.account : undefined
    this.view.accountTag = account?.slice(0, 10)
    this.view.accountEmail = account && this.verified?.account === account ? this.verified.email : undefined
  }
  private requireLogin() {
    this.verified = undefined
    this.view.needsLogin = true
    this.view.consent = false
    this.view.error = loginMessage
    this.showIdentity()
    this.stop()
  }
  private async loadCredentials() {
    const settings = await readJson<Settings>(this.file, { enabled: [] })
    verify(Array.isArray(settings.enabled) && settings.enabled.every(id => typeof id === 'string' && /^[a-z]+$/.test(id)))
    verify(!settings.account || /^[a-f0-9]{64}$/.test(settings.account))
    // Ignore retired scopes without touching their data or resetting disabled plugins' consent.
    this.config = { ...settings, enabled: settings.enabled.filter(id => supportedScopes.has(id)) }
    if (settings.account && !settings.signedOut) {
      const value = await this.vault.get('google')
      if (value) this.credentials = JSON.parse(value)
    }
  }
  async start() {
    this.ready = false
    const adapters = this.adapters()
    this.view.rows = await Promise.all(adapters.map(async a => ({
      id: a.id, title: a.title, enabled: this.active(a.id), history: [],
      ...(this.config.account && this.active(a.id) ? await this.replica(a).status().catch(() => ({ error: '同步记录损坏，已保留本机内容' })) : {}),
    })))
    this.view.connected = !!this.credentials
    this.showIdentity()
    this.view.switching = this.config.switching
    for (const id of this.edits) if (!this.view.rows.some(row => row.id === id && row.enabled)) this.edits.delete(id)
    this.view.pending = this.edits.size > 0
    this.ready = true
    this.focusAt = Infinity
    this.pullAt = Date.now() + 100
    this.changed()
    this.schedule()
  }
  private hasCheckpoint(id: string) { return this.view.rows.some(r => r.id === id && r.enabled && r.success) }
  owns = (id: string) => this.config.enabled.includes(id)
  active = (id: string) => !!this.credentials && this.config.enabled.includes(id)
  edited = (priorityScope?: 'focus') => {
    if (priorityScope && this.active(priorityScope)) {
      this.edits.add(priorityScope)
      this.view.pending = true
      this.revision++
      this.focusAt = Date.now()
      void this.sync(priorityScope)
      return
    }
    if (!this.credentials || !this.config.enabled.length) return
    // A single-group retry cannot acknowledge edits to other groups.
    for (const row of this.view.rows) if (row.enabled) this.edits.add(row.id)
    if (!this.edits.size) return
    this.revision++
    this.editAt = Date.now() + 2500
    this.view.pending = true
    this.changed()
    this.schedule()
  }
  private canSync(explicit = false) {
    // A saved grant with no enabled groups still needs one identity check per session.
    return this.ready && !!this.credentials && !this.view.needsLogin && !this.controller.signal.aborted &&
      (!this.verified || (explicit && !this.verified.email) || this.view.rows.some(row => row.enabled))
  }
  private schedule() {
    clearTimeout(this.timer)
    if (this.activeRun || !this.canSync()) return
    const due = this.edits.size ? Math.min(this.editAt, this.pullAt) : this.pullAt
    // Poll the opted-in focus scope without postponing the full sync, starving
    // detail exports, or refreshing OAuth credentials on each short interval.
    const fast = this.active('focus') && this.focusAt < due
    this.timer = setTimeout(() => {
      if (fast && this.detailRun) {
        this.focusAt = Date.now() + 1000
        this.schedule()
      } else void this.sync(fast ? 'focus' : undefined)
    }, Math.max(0, (fast ? this.focusAt : due) - Date.now()))
  }
  async reconfigure(update: () => Promise<void>) {
    verify(!this.mutating)
    this.mutating = true
    this.stop()
    try {
      await this.activeRun
      await this.detailRun?.promise
      await update()
    } finally {
      this.controller = new AbortController()
      try { await this.start() } finally { this.mutating = false }
    }
  }
  async drainForUpgrade() {
    // The host has stopped admitting commands and drained existing RPCs.
    if (this.mutating) throw Error('请等待同步设置保存后重试')
    this.ready = false
    this.stop()
    await this.activeRun
    await this.detailRun?.promise
  }
  stop() {
    clearTimeout(this.timer)
    this.queued = undefined
    this.grant = undefined
    this.controller.abort()
  }
  private async drive(signal: AbortSignal) {
    const credentials = this.credentials
    if (!credentials || !this.config.account) throw new NeedsLogin()
    let initial = true
    const drive = new Drive(async () => {
      const cached = initial && this.grant
      initial = false
      if (cached && cached.credentials === credentials && cached.expires > Date.now()) return cached.token
      const token = await refreshToken(credentials, signal)
      signal.throwIfAborted()
      this.grant = { credentials, token: token.access_token, expires: Date.now() + (token.expires_in - 60) * 1000 }
      return token.access_token
    }, signal)
    const account = await drive.identify(this.config.account)
    signal.throwIfAborted()
    this.verified = { account, email: drive.accountEmail }
    this.showIdentity()
    return drive
  }
  private async exportDetails(drive: Drive, replicas: Replica[]) {
    for (const replica of replicas) {
      if (drive.signal.aborted) return
      const row = this.view.rows.find(r => r.id === replica.id)!
      let failure: unknown
      try {
        failure = await replica.exportDetails(drive)
        Object.assign(row, await replica.status())
      } catch (error) {
        failure = error
      }
      if (drive.signal.aborted) return
      if (failure instanceof NeedsLogin) {
        this.requireLogin()
        return
      }
      if (failure) row.detailError = failure instanceof DriveIssue || stopsExportBatch(failure)
        ? syncFailure(failure) : '未能生成或校验云端明细，稍后自动重试'
      this.changed()
      if (stopsExportBatch(failure)) return
    }
  }
  sync = (only?: string, restore?: string, explicit = false): Promise<void> => {
    if (!this.canSync(explicit) || this.mutating) return Promise.resolve()
    const identityOnly = !this.view.rows.some(row => row.enabled)
    if (this.activeRun) {
      // Coalesce explicit requests into one follow-up. A focus event is already covered by a full run.
      if (!identityOnly && (only || explicit || this.activeScope))
        this.queued = this.queued && this.queued.only !== only ? {} : { only }
      return this.activeRun
    }
    clearTimeout(this.timer)
    this.activeScope = only
    const batch = new AbortController()
    const signal = AbortSignal.any([this.controller.signal, batch.signal])
    // A failed run must retain edits, but should back off until the next retry or edit.
    const revision = this.revision
    if (!only || (this.edits.size === 1 && this.edits.has(only))) this.editAt = Infinity
    const quiet = only === 'focus' && !explicit && !restore && !this.edits.has('focus')
    if (!identityOnly && !quiet) {
      this.view.running = '正在连接'
      this.view.error = undefined
      this.changed()
    }
    this.activeRun = (async () => {
      // Exports use the same checkpoint. Interrupt their network work and drain
      // the last local write before reading it for the next business pass.
      if (this.detailRun) {
        this.detailRun.controller.abort()
        await this.detailRun.promise
        signal.throwIfAborted()
      }
      if (identityOnly) {
        await this.drive(signal)
        return
      }
      const adapters = this.adapters()
      const blocked = new Set<string>()
      if (this.config.account) for (const a of adapters) {
        if (!this.active(a.id) || this.hasCheckpoint(a.id) || (only && only !== a.id)) continue
        try { await this.replica(a).protect() } catch (error) {
          this.view.rows.find(r => r.id === a.id)!.error = error instanceof SyntaxError || error instanceof InvalidData
            ? '本机数据或历史校验失败，请保留原文件并检查备份后重试' : '本机备份读写失败，请检查可用空间和文件权限后重试'
          blocked.add(a.id)
        }
      }
      if (!adapters.some(a => this.active(a.id) && (!only || only === a.id) && !blocked.has(a.id))) {
        if (!this.verified) await this.drive(signal)
        return
      }
      const drive = await this.drive(signal)
      const exports: Replica[] = []
      for (const a of adapters) {
        if (blocked.has(a.id)) continue
        if (!this.active(a.id) || (only && a.id !== only)) continue
        signal.throwIfAborted()
        if (!quiet) {
          this.view.running = a.title
          this.changed()
        }
        const row = this.view.rows.find(row => row.id === a.id)!
        const replica = this.replica(a)
        try {
          await replica.run(drive, restore, true)
          Object.assign(row, await replica.status(), {
            error: replica.inboxIssue ? '普通同步成功，Dot 收件箱未处理。' + replica.inboxIssue : undefined, detailError: undefined,
          })
          if (row.detailPending) exports.push(replica)
          if (revision === this.revision) this.edits.delete(a.id)
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof NeedsLogin) throw error
          Object.assign(row, await replica.status().catch(() => ({})))
          row.error = syncFailure(error, a.id)
        }
      }
      // Optional exports continue after the business data has been committed.
      if (exports.length && !this.queued && revision === this.revision && !signal.aborted) {
        const promise = this.exportDetails(drive, exports).finally(() => {
          this.detailRun = undefined
          this.changed()
        })
        this.detailRun = { controller: batch, promise }
      }
    })().catch(error => {
      if (signal.aborted) return
      if (error instanceof NeedsLogin) this.requireLogin()
      else if (!identityOnly) this.view.error = syncFailure(error)
    }).finally(() => {
      this.view.running = undefined
      this.view.pending = this.edits.size > 0
      this.activeRun = undefined
      this.activeScope = undefined
      const failed = this.view.error || this.view.rows.some(row => row.enabled && row.error)
      if (!only || only === 'focus') {
        const row = this.view.rows.find(r => r.id === 'focus' && r.enabled)
        this.focusAt = row ? Date.now() + (row.error || this.view.error ? 30_000 : 5000) : Infinity
      }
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
    // Online events also send 'sync'. Only an explicit login may open the browser.
    if (action === 'sync') return this.sync(scopes[0], undefined, true)
    if (action === 'cancel') { if (this.view.authorizing) this.stop(); return }
    if (this.mutating) return
    if (this.view.needsLogin && (action === 'enable' || action === 'restore')) throw Error(loginMessage)
    if (action === 'restore') {
      verify(!this.activeRun && scopes.length === 1 && this.active(scopes[0]!) && this.hasCheckpoint(scopes[0]!) && digest)
      return this.sync(scopes[0], digest)
    }
    this.mutating = true
    this.stop()
    await this.activeRun
    await this.detailRun?.promise
    this.controller = new AbortController()
    const signal = this.controller.signal
    try {
      this.view.error = undefined
      if (action === 'login') {
        this.view.authorizing = true
        this.view.accountEmail = undefined
        this.changed()
        const grant = await authorize({ openExternal: this.external }, signal)
        const drive = new Drive(async () => (await refreshToken(grant, signal)).access_token, signal)
        const account = await drive.identify()
        signal.throwIfAborted()
        // Credentials are pinned to this account before any group can run.
        const previous = this.config
        const switching = previous.switching || (!!previous.account && account !== previous.account)
        const same = !previous.signedOut && previous.account === account
        await this.save({ enabled: same ? previous.enabled : [], account, switching })
        try {
          signal.throwIfAborted()
          await this.vault.set('google', JSON.stringify(grant))
        } catch (error) {
          await this.save(previous)
          throw error
        }
        this.credentials = grant
        this.verified = { account, email: drive.accountEmail }
        this.view.needsLogin = false
        this.view.consent = !same || !previous.enabled.length
      } else if (action === 'disconnect') {
        await this.save({ ...this.config, enabled: [], signedOut: true })
        this.credentials = undefined
        this.verified = undefined
        this.view.needsLogin = false
        this.showIdentity()
        this.view.consent = false
        await this.vault.delete('google')
      } else {
        verify(this.credentials && ['enable', 'disable'].includes(action) && Array.isArray(scopes) && scopes.length &&
          scopes.every(id => this.adapters().some(a => a.id === id)))
        const on = action === 'enable'
        const enabled = on ? [...new Set(scopes)] : this.config.enabled.filter(id => !scopes.includes(id))
        await this.save({ ...this.config, switching: false, enabled })
        this.view.consent = false
        this.view.switching = false
      }
    } catch {
      this.view.error = action === 'login' ? '未完成登录，可重新连接' : '设置未保存，请重试'
    } finally {
      if (signal.aborted) this.controller = new AbortController()
      if (this.view.needsLogin) this.view.error = loginMessage
      this.view.authorizing = false
      try { await this.start() } finally { this.mutating = false }
    }
  }
}
