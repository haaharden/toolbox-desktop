import { isDeepStrictEqual } from 'node:util'
import type { PluginHostContext } from '@toolbox/sdk'
import { dayKey, localZone } from '../dates'
import { documentKeys, settingsDecoder, validZone } from '../model'
import type { DocumentKey, Documents, Settings, Snapshot, SyncStatus, Todo } from '../model'
import { GithubContents, githubErrorMessage, normalizePat, repositoryName, syncDocuments } from './githubSync'
import type { SyncUpdate } from './githubSync'
import { canonical, merge } from './merge'
import { rewardCatalogEmpty, revoke, seedRewards } from './rewards'
import { handlers } from './rpc'
import { advanceReminders, dueReminders, nextReminderWakeAt } from './scheduler'
import { Storage } from './storage'

const secretKey = 'github_pat'
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)
type ChangeOrigin = 'local' | 'cloud' | 'preferences'
type Undo = { before: Todo[]; after: Map<string, Todo>; ledger: Set<string> }

export class TodoService {
  readonly rpc = handlers(this)
  readonly zone: string
  private readonly storage: Storage
  private docs!: Documents
  private settings!: Settings
  private pat?: string
  private sync: SyncStatus = { running: false, warnings: {} }
  private chain = Promise.resolve()
  private syncRun?: Promise<void>
  private followUpSync = false
  private connection = new AbortController()
  private debounce?: ReturnType<typeof setTimeout>
  private syncTimer?: ReturnType<typeof setInterval>
  private reminderTimer?: ReturnType<typeof setTimeout>
  private backupTimer?: ReturnType<typeof setTimeout>
  private backupRun?: Promise<void>
  private ready = false
  private remoteEmpty = false
  private revision = 0
  private quickAdd = 0
  private today = ''
  private undo?: Undo
  private reminderBusy = false

  constructor(private readonly ctx: PluginHostContext, private readonly fetcher = fetch, readonly clock = Date.now, zone = localZone) {
    this.zone = validZone(zone)
    this.storage = new Storage(ctx.dataDir)
  }

  async start() {
    let backup: (() => Promise<void>) | undefined
    const [state, pat] = await Promise.all([
      this.storage.load(job => { backup = job }), this.ctx.secrets.get(secretKey),
    ])
    const createBackup = backup
    if (createBackup) this.backupTimer = setTimeout(() => {
      this.backupRun = createBackup().catch(error => console.warn('Todo backup:', errorMessage(error)))
    }, 4_000)
    const { settings, ...docs } = state
    this.docs = docs
    this.settings = settings
    this.pat = pat
    this.today = dayKey(this.clock(), this.zone)
    this.ready = true
    this.scheduleReminder()
    this.scheduleSync(true)
    this.ctx.registerHotkey('quick-add', 'Ctrl+Alt+N', () => {
      this.quickAdd++
      this.ctx.window.focusPlugin(this.ctx.pluginId)
      this.ctx.window.show()
      this.publish()
    })
  }

  async stop() {
    this.ready = false
    this.connection.abort()
    clearInterval(this.syncTimer)
    clearTimeout(this.reminderTimer)
    clearTimeout(this.backupTimer)
    clearTimeout(this.debounce)
    await Promise.all([this.backupRun, this.syncRun?.catch(() => {})])
    await this.chain
  }

  private state(): Snapshot {
    return { docs: this.docs, settings: this.settings, hasPat: Boolean(this.pat), sync: this.sync,
      today: this.today, quickAdd: this.quickAdd, revision: this.revision, canUndo: Boolean(this.undo),
      canSeed: rewardCatalogEmpty(this.docs.rewards) && (!this.settings.githubSyncEnabled || this.remoteEmpty) }
  }

  snapshot(): Snapshot { return structuredClone(this.state()) }

  private publish() {
    this.revision++
    if (this.ready) this.ctx.emit('state', this.state())
  }

  private locked<T>(job: () => Promise<T>) {
    const pending = this.chain.then(() => {
      if (!this.ready) throw new Error('待办插件已停止')
      return job()
    })
    this.chain = pending.then(() => {}, () => {})
    return pending
  }

  private async write(draft: Documents, settings: Settings, origin: ChangeOrigin, now: number) {
    const changes: Partial<Documents & { settings: Settings }> = {}
    const writeDocument = <K extends DocumentKey>(key: K) => {
      const previous = this.docs[key], next = draft[key]
      if (isDeepStrictEqual(previous, next)) return
      const value = origin === 'local' ? merge(key, next, next, now) : next
      if (origin !== 'local' || !isDeepStrictEqual(previous, value)) changes[key] = value
    }
    documentKeys.forEach(writeDocument)
    if (!isDeepStrictEqual(this.settings, settings)) changes.settings = settings
    if (!Object.keys(changes).length) return false
    await this.storage.commit(changes)
    const { settings: savedSettings, ...documents } = changes
    this.docs = { ...this.docs, ...documents }
    const habitScheduleChanged = savedSettings && !isDeepStrictEqual(this.settings.habitRemindedOn, savedSettings.habitRemindedOn)
    if (savedSettings) this.settings = savedSettings
    if (documents.todos || habitScheduleChanged) this.scheduleReminder()
    if (origin === 'local' && documentKeys.some(key => changes[key] !== undefined)) this.scheduleSync()
    return true
  }

  change<T>(mutate: (docs: Documents, settings: Settings, now: number) => T, captureTodoUndo = false, origin: ChangeOrigin = 'local') {
    return this.locked(async () => {
      const before = this.docs
      const docs = structuredClone(before), settings = structuredClone(this.settings)
      const now = this.clock()
      const result = mutate(docs, settings, now)
      if (await this.write(docs, settings, origin, now)) {
        if (captureTodoUndo) {
          const previous = new Map(before.todos.todos.map(row => [row.id, row]))
          const entries = new Set(before.rewards.ledger.map(row => row.id))
          const after = new Map(this.docs.todos.todos.filter(row => previous.has(row.id) && canonical(row) !== canonical(previous.get(row.id)))
            .map(row => [row.id, row]))
          const completed = [...after.values()].some(row => {
            const prior = previous.get(row.id)!
            return !prior.done && (row.done || canonical(row.reminder) !== canonical(prior.reminder))
          })
          this.undo = completed ? { before: [...after.keys()].map(id => previous.get(id)!), after,
            ledger: new Set(this.docs.rewards.ledger.filter(row => !entries.has(row.id)).map(row => row.id)) } : undefined
        }
        this.publish()
      }
      return result
    })
  }

  async undoTodo() {
    return this.locked(async () => {
      const action = this.undo
      if (!action) return
      const draft = { ...this.docs, todos: structuredClone(this.docs.todos), rewards: structuredClone(this.docs.rewards) }
      const now = this.clock()
      for (const previous of action.before) {
        const index = draft.todos.todos.findIndex(row => row.id === previous.id)
        if (index < 0 || canonical(draft.todos.todos[index]) !== canonical(action.after.get(previous.id))) throw new Error('待办已更新，无法撤销这次操作')
        draft.todos.todos[index] = { ...previous, updatedAt: now }
      }
      revoke(draft.rewards, row => action.ledger.has(row.id), now)
      await this.write(draft, this.settings, 'local', now)
      this.undo = undefined
      this.publish()
    })
  }

  configure(patch: Partial<Settings>, credential?: string | null) {
    return this.locked(async () => {
      const settings = settingsDecoder({ ...this.settings, ...patch })
      if (settings.githubSyncRepo) settings.githubSyncRepo = repositoryName(settings.githubSyncRepo)
      const pat = credential === undefined ? this.pat : credential === null ? undefined : normalizePat(credential) || undefined
      if (credential === null) settings.githubSyncEnabled = false
      if (settings.githubSyncEnabled && (!settings.githubSyncRepo || !pat)) throw new Error('启用同步需要私有仓库和访问令牌')
      const previous = this.pat
      if (credential !== undefined && pat !== previous) {
        if (pat) await this.ctx.secrets.set(secretKey, pat)
        else await this.ctx.secrets.delete(secretKey)
      }
      const changed = pat !== previous || settings.githubSyncRepo !== this.settings.githubSyncRepo || settings.githubSyncEnabled !== this.settings.githubSyncEnabled
      if (changed) settings.lastSyncAt = null
      try { await this.write(this.docs, settings, 'preferences', this.clock()) }
      catch (error) {
        if (pat !== previous) {
          if (previous) await this.ctx.secrets.set(secretKey, previous)
          else await this.ctx.secrets.delete(secretKey)
        }
        throw error
      }
      this.pat = pat
      if (changed) {
        this.connection.abort()
        this.connection = new AbortController()
        this.syncRun = undefined
        this.followUpSync = false
        this.remoteEmpty = false
        this.sync = { running: false, warnings: {} }
        this.scheduleSync(true)
      }
      this.publish()
      return this.snapshot()
    })
  }

  async testConnection(repo: string, pat?: string) {
    const token = (pat === undefined ? undefined : normalizePat(pat)) || this.pat
    if (!token) throw new Error('请填写 GitHub 访问令牌')
    try {
      await new GithubContents(repo, token, this.connection.signal, this.fetcher).assertPrivate()
      return true
    } catch (error) {
      throw new Error(githubErrorMessage(error, token))
    }
  }

  seed() {
    return this.change(docs => {
      if (this.settings.githubSyncEnabled && !this.remoteEmpty) throw new Error('请先同步并确认远端积分库为空')
      return seedRewards(docs.rewards)
    })
  }

  private scheduleSync(restartInterval = false) {
    const enabled = this.settings.githubSyncEnabled && this.pat
    if (restartInterval) {
      clearInterval(this.syncTimer)
      this.syncTimer = enabled ? setInterval(() => this.runSync(), 300_000) : undefined
    }
    clearTimeout(this.debounce)
    this.debounce = undefined
    if (enabled) this.debounce = setTimeout(() => {
      this.debounce = undefined
      if (this.syncRun) this.followUpSync = true
      else this.runSync()
    }, 3_000)
  }

  private runSync() {
    if (this.ready && this.settings.githubSyncEnabled && this.pat && !this.syncRun) {
      const pat = this.pat
      void this.startSync(pat).catch(error => console.warn('Todo sync:', githubErrorMessage(error, pat)))
    }
  }

  private scheduleReminder(minimumDelay = 1) {
    clearTimeout(this.reminderTimer)
    if (!this.ready || this.reminderBusy) return
    const now = this.clock(), date = dayKey(now, this.zone)
    const wake = date === this.today ? nextReminderWakeAt(this.docs.todos, this.settings, now, date, this.zone) : now
    this.reminderTimer = setTimeout(() => {
      void this.reminderTick().catch(error => console.warn('Todo reminder:', errorMessage(error)))
    }, Math.max(minimumDelay, wake - now))
  }

  async reminderTick() {
    if (!this.ready || this.reminderBusy) return
    this.reminderBusy = true
    let retryDelay: number | undefined
    try {
      const due = await this.locked(async () => {
        const now = this.clock(), date = dayKey(now, this.zone)
        const due = dueReminders(this.docs.todos, this.settings, now, date, this.zone)
        let changed = false
        if (due.todos.length || due.habits.length) {
          const docs = { ...this.docs, todos: advanceReminders(this.docs.todos, due.todos, now) }
          const settings = due.habits.length ? { ...this.settings, habitRemindedOn: { ...this.settings.habitRemindedOn,
            ...Object.fromEntries(due.habits.map(habit => [habit.id, date])) } } : this.settings
          changed = await this.write(docs, settings, 'local', now)
        }
        if (changed || date !== this.today) {
          this.today = date
          this.publish()
        }
        return due
      })
      if (this.ready) {
        for (const task of due.todos) this.notify('待办提醒', task.text, task.strongAlert)
        for (const habit of due.habits) this.notify('习惯提醒', habit.name, habit.strongAlert === true)
      }
    } catch (error) {
      retryDelay = 5_000
      throw error
    } finally {
      this.reminderBusy = false
      this.scheduleReminder(retryDelay)
    }
  }

  private notify(title: string, body: string, strong: boolean) {
    this.ctx.notify({ title, body, silent: !strong, onClick: () => this.ctx.window.focusPlugin(this.ctx.pluginId) })
  }

  async syncNow(): Promise<Snapshot> {
    if (this.syncRun) await this.syncRun
    else if (this.ready && this.settings.githubSyncEnabled && this.pat) await this.startSync(this.pat)
    return this.snapshot()
  }

  private startSync(pat: string) {
    clearTimeout(this.debounce)
    this.debounce = undefined
    const signal = this.connection.signal, repo = this.settings.githubSyncRepo
    const run = Promise.resolve().then(() => this.syncAll(repo, pat, signal)).finally(() => {
      if (this.syncRun !== run) return
      this.syncRun = undefined
      if (this.followUpSync) {
        this.followUpSync = false
        if (this.debounce === undefined) this.runSync()
      }
    })
    this.syncRun = run
    return run
  }

  private async syncAll(repo: string, pat: string, signal: AbortSignal) {
    if (signal.aborted) return
    this.remoteEmpty = false
    this.sync = { running: true, warnings: {} }
    this.publish()
    const { warnings, remoteEmpty } = await syncDocuments(repo, pat, signal, this.fetcher, {
      clock: this.clock,
      docs: () => this.docs,
      apply: (key, update) => this.applySync(key, update),
    })
    try {
      if (!signal.aborted && !Object.keys(warnings).length) await this.locked(async () => {
        if (signal.aborted) return
        const now = this.clock()
        if (await this.write(this.docs, { ...this.settings, lastSyncAt: now }, 'cloud', now)) this.publish()
      })
    } catch (error) { warnings.connection = githubErrorMessage(error, pat) }
    if (!signal.aborted) {
      this.remoteEmpty = remoteEmpty
      this.sync = { running: false, warnings }
      this.publish()
    }
  }

  private applySync<K extends DocumentKey>(key: K, update: SyncUpdate<K>) {
    return this.locked(async () => {
      const { document, settled } = update(this.docs[key])
      if (await this.write({ ...this.docs, [key]: document }, this.settings, 'cloud', this.clock())) this.publish()
      return settled
    })
  }
}
