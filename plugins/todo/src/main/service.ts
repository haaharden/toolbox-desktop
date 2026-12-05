import type { PluginHostContext } from '@toolbox/sdk'
import { dayKey, localZone, wallToEpoch } from '../dates'
import { decodeDocument, documentKeys, settingsDecoder } from '../model'
import type { DocumentKey, Documents, Settings, Snapshot, SyncStatus, Todo } from '../model'
import { cloudNames, GithubContents, githubErrorMessage, normalizePat, repositoryName } from './github'
import { canonical, equivalentForUpload, forCloud, merge, preserveLocalFold } from './merge'
import { rewardCatalogEmpty, revoke, seedRewards } from './rewards'
import { advanceReminders, habitDue } from './state'
import { Storage } from './storage'

const secretKey = 'github_pat'
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)
type ChangeOrigin = 'local' | 'cloud' | 'preferences'
type Undo = { before: Todo[]; after: Map<string, Todo>; ledger: Set<string> }

export class TodoService {
  private readonly storage: Storage
  private docs!: Documents
  private settings!: Settings
  private pat?: string
  private sync: SyncStatus = { running: false, warnings: {} }
  private chain = Promise.resolve()
  private syncRun?: Promise<Snapshot>
  private followUpSync = false
  private connection = new AbortController()
  private debounce?: ReturnType<typeof setTimeout>
  private timers: ReturnType<typeof setInterval>[] = []
  private ready = false
  private remoteEmpty = false
  private revision = 0
  private quickAdd = 0
  private today = ''
  private undo?: Undo
  private reminderBusy = false

  constructor(private readonly ctx: PluginHostContext, private readonly fetcher = fetch, readonly clock = Date.now, readonly zone = localZone) {
    this.storage = new Storage(ctx.dataDir)
  }

  async start() {
    const { settings, ...docs } = await this.storage.load()
    this.docs = docs
    this.settings = settings
    this.pat = await this.ctx.secrets.get(secretKey)
    this.today = dayKey(this.clock(), this.zone)
    this.ready = true
    this.timers.push(setInterval(() => this.runReminders(), 5_000), setInterval(() => this.runSync(), 300_000))
    this.ctx.registerHotkey('quick-add', 'Ctrl+Alt+N', () => {
      this.quickAdd++
      this.ctx.window.focusPlugin(this.ctx.pluginId)
      this.ctx.window.show()
      this.publish()
    })
    this.runReminders()
    this.runSync()
  }

  async stop() {
    this.ready = false
    this.connection.abort()
    this.timers.forEach(clearInterval)
    clearTimeout(this.debounce)
    await this.syncRun?.catch(() => {})
    await this.chain
  }

  snapshot(): Snapshot {
    return structuredClone({ docs: this.docs, settings: this.settings, hasPat: Boolean(this.pat), sync: this.sync,
      today: this.today, quickAdd: this.quickAdd, revision: this.revision, canUndo: Boolean(this.undo),
      canSeed: rewardCatalogEmpty(this.docs.rewards) && (!this.settings.githubSyncEnabled || this.remoteEmpty) })
  }

  private publish() {
    this.revision++
    if (this.ready) this.ctx.emit('state', this.snapshot())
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
      if (canonical(this.docs[key]) === canonical(draft[key])) return
      if (origin === 'local') draft[key] = merge(key, draft[key], draft[key], now)
      if (canonical(this.docs[key]) !== canonical(draft[key])) changes[key] = draft[key]
    }
    documentKeys.forEach(writeDocument)
    if (canonical(this.settings) !== canonical(settings)) changes.settings = settings
    if (!Object.keys(changes).length) return false
    await this.storage.commit(changes)
    this.docs = draft
    this.settings = settings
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
      const draft = structuredClone(this.docs)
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
        this.remoteEmpty = false
        this.sync = { running: false, warnings: {} }
        this.scheduleSync()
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

  private scheduleSync() {
    clearTimeout(this.debounce)
    if (this.settings.githubSyncEnabled) this.debounce = setTimeout(() => {
      this.debounce = undefined
      if (this.syncRun) this.followUpSync = true
      else this.runSync()
    }, 3_000)
  }

  private runSync() {
    if (this.ready) void this.syncNow().catch(error => console.warn('Todo sync:', githubErrorMessage(error, this.pat)))
  }
  private runReminders() { void this.reminderTick().catch(error => console.warn('Todo reminder:', errorMessage(error))) }

  async reminderTick() {
    if (this.reminderBusy) return
    this.reminderBusy = true
    try {
      const due = await this.change((docs, settings, now) => {
        const todos = advanceReminders(docs.todos, now)
        const date = dayKey(now, settings.reminderTimeZone)
        const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
        const habits = docs.todos.habits.filter(item => {
          if (!item.reminderTime || !habitDue(item, weekday) || settings.habitRemindedOn[item.id] === date || item.completedDates.includes(date)) return false
          const at = wallToEpoch(date, item.reminderTime, settings.reminderTimeZone)
          if (at === null || at > now || now - at > 5 * 60_000) return false
          settings.habitRemindedOn = { ...settings.habitRemindedOn, [item.id]: date }
          return true
        })
        return { todos, habits }
      })
      const today = dayKey(this.clock(), this.zone)
      if (today !== this.today) { this.today = today; this.publish() }
      for (const task of due.todos) this.notify('待办提醒', task.text, task.strongAlert)
      for (const habit of due.habits) this.notify('习惯提醒', habit.name, habit.strongAlert === true)
    } finally { this.reminderBusy = false }
  }

  private notify(title: string, body: string, strong: boolean) {
    this.ctx.notify({ title, body, silent: !strong, onClick: () => this.ctx.window.focusPlugin(this.ctx.pluginId) })
  }

  async syncNow(): Promise<Snapshot> {
    if (this.syncRun) return this.syncRun
    clearTimeout(this.debounce)
    this.debounce = undefined
    if (!this.ready || !this.settings.githubSyncEnabled || !this.pat) return this.snapshot()
    const signal = this.connection.signal
    const run = this.syncAll(this.settings.githubSyncRepo, this.pat, signal).finally(() => {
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
    const warnings: SyncStatus['warnings'] = {}
    this.remoteEmpty = false
    this.sync = { running: true, warnings }
    this.publish()
    try {
      const client = new GithubContents(repo, pat, signal, this.fetcher)
      await client.assertPrivate()
      await Promise.all(documentKeys.map(async key => {
        try { await this.syncFile(client, key, signal) }
        catch (error) { warnings[key] = cloudNames[key] + ' · ' + githubErrorMessage(error, pat) }
      }))
      if (!signal.aborted && !Object.keys(warnings).length) {
        await this.change((_docs, settings, now) => { if (!signal.aborted) settings.lastSyncAt = now }, false, 'cloud')
      }
    } catch (error) { warnings.connection = githubErrorMessage(error, pat) }
    finally {
      if (!signal.aborted) {
        this.sync = { running: false, warnings }
        this.publish()
      }
    }
    return this.snapshot()
  }

  private async syncFile<K extends DocumentKey>(client: GithubContents, key: K, signal: AbortSignal) {
    const candidate = (local: Documents[K], remote: Documents[K], now: number) => forCloud(key, merge(key, local, remote, now), remote)
    for (let round = 0; round < 3; round++) {
      signal.throwIfAborted()
      const pulled = await client.pull(key)
      const remote = pulled?.document ?? decodeDocument(key, {})
      const now = this.clock()
      const uploaded = candidate(this.docs[key], remote, now)
      if (!pulled || !equivalentForUpload(key, uploaded, remote)) {
        signal.throwIfAborted()
        if (!await client.push(key, uploaded, pulled?.sha)) continue
      }
      const settled = await this.change(docs => {
        signal.throwIfAborted()
        const latest = candidate(docs[key], remote, now)
        const unchanged = equivalentForUpload(key, latest, uploaded)
        // Reapply the original remote snapshot to the latest local document, before either side's evidence is pruned.
        const local = merge(key, docs[key], remote, now)
        docs[key] = (key === 'todos' ? preserveLocalFold(local as Documents['todos'], docs.todos) : local) as Documents[K]
        return unchanged
      }, false, 'cloud')
      if (settled) {
        if (key === 'rewards') {
          const rewards = uploaded as Documents['rewards']
          this.remoteEmpty = rewardCatalogEmpty(rewards) && !rewards.ledger.length && !rewards.settledUsageDays.length
        }
        return
      }
    }
    throw new Error('三轮同步后文件仍在变更，请重试')
  }
}
