import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { FocusHudHandle, HostActivity, PluginHostContext } from '@toolbox/sdk'
import { dayKey, isClockTime, localZone, wallToEpoch } from '../dates'
import { decodeDocument, documentKeys, live, settingsDecoder, validZone } from '../model'
import type { DocumentKey, Documents, Settings, Snapshot, SyncStatus, Todo } from '../model'
import { GithubContents, githubErrorMessage, normalizePat, repositoryName, syncDocuments } from './githubSync'
import type { SyncUpdate } from './githubSync'
import { canonical, merge } from './merge'
import { disableLegacyAutoRules, rewardCatalogEmpty, revoke, seedPenalties, seedRewards } from './rewards'
import { rolloverFocus } from './focus'
import { handlers } from './rpc'
import { advanceReminders, dueReminders, enqueueDueAlerts, nextReminderWakeAt, reflectionStatus } from './scheduler'
import { habitDueOn } from './state'
import { Storage } from './storage'
import { monotonicTs, todoEffectiveTs } from './timestamps'
import { VaultManager, vaultPath } from './vault'

const secretKey = 'github_pat'
const focusCooldown = 15_000
const flushTimeout = 2_500
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)
type ChangeOrigin = 'local' | 'cloud' | 'preferences'
type Undo = { todoId: string; before: Todo[]; after: Map<string, Todo>; ledger: Set<string> }

export class TodoService {
  readonly rpc = handlers(this)
  readonly zone: string
  private storage!: Storage
  private docs!: Documents
  private settings!: Settings
  private pat?: string
  private sync: SyncStatus = { running: false, warnings: {} }
  private chain = Promise.resolve()
  private syncRun?: Promise<void>
  private syncRequested = false
  private lastSyncAttempt?: number
  private connection = new AbortController()
  private debounce?: ReturnType<typeof setTimeout>
  private syncTimer?: ReturnType<typeof setInterval>
  private reminderTimer?: ReturnType<typeof setTimeout>
  private backupTimer?: ReturnType<typeof setTimeout>
  private backupRun?: Promise<void>
  private ready = false
  private stopping = false
  private remoteEmpty = false
  private revision = 0
  private quickAdd = 0
  private focusHud?: FocusHudHandle
  private focusHudHidden = false
  private today = ''
  private undo?: Undo
  private reminderBusy = false
  private reminderSync?: Promise<void>
  private suspended = false
  private vault?: VaultManager
  private vaultProfileId!: string
  private vaultRun?: { vault: VaultManager; run: Promise<void> }
  private dueAlerts: Snapshot['dueAlerts'] = { todos: [], habits: [], reflection: null }

  constructor(private readonly ctx: PluginHostContext, private readonly fetcher = fetch, readonly clock = Date.now,
    zone = localZone, private readonly defaultVaultPath?: string) {
    this.zone = validZone(zone)
  }

  async start() {
    this.storage = new Storage(this.ctx.dataDir, () => {
      this.stopScheduling()
      this.ready = false
      this.vault?.close()
      this.connection.abort()
    })
    let backup: (() => Promise<void>) | undefined
    const [state, pat] = await Promise.all([
      this.storage.load(job => { backup = job }), this.ctx.secrets.get(secretKey),
    ])
    const createBackup = backup
    if (this.stopping) throw new Error('待办插件已停止')
    if (createBackup) this.backupTimer = setTimeout(() => {
      this.backupRun = createBackup().catch(error => console.warn('Todo backup:', errorMessage(error)))
    }, 4_000)
    this.vaultProfileId = await this.storage.vaultProfileId()
    const { settings, ...docs } = state
    this.docs = docs
    this.settings = settings
    this.pat = pat
    const now = this.clock()
    this.today = dayKey(now, this.zone)
    if (!settings.customPointsMigrated) {
      const rewards = structuredClone(this.docs.rewards)
      disableLegacyAutoRules(rewards, now)
      seedPenalties(rewards)
      // Commit the flag and catalog together, without normalizing any existing ledger rows.
      await this.write({ ...this.docs, rewards }, { ...this.settings, customPointsMigrated: true }, 'preferences', now)
    }
    if (this.docs.journals.reflectionReminderUpdatedAt === 0 && this.settings.reflectionReminderTime !== null) {
      const legacyTime = isClockTime(this.settings.reflectionReminderTime) ? this.settings.reflectionReminderTime : null
      const journals = legacyTime !== null
        ? { ...this.docs.journals, reflectionReminderTime: legacyTime, reflectionReminderUpdatedAt: now }
        : this.docs.journals
      await this.write({ ...this.docs, journals }, { ...this.settings, reflectionReminderTime: null }, 'preferences', now)
    }
    if (this.stopping) throw new Error('待办插件已停止')
    this.ready = true
    await this.change((draft, local, time) => rolloverFocus(draft.rewards, local.focusTracker, time, this.zone))
    this.focusHud = this.ctx.window.attachFocusHud?.({
      stop: async () => { await this.rpc.standaloneFocus({ action: 'stop' }) },
      visibilityChanged: visible => {
        if (this.focusHudHidden === !visible) return
        this.focusHudHidden = !visible
        this.publish()
      },
    })
    this.updateFocusHud()
    this.bindVault()
    await this.refreshVault(false)
    if (this.stopping) return
    this.restartSyncTimer()
    this.hostActivity('focus')
    this.ctx.registerHotkey('quick-add', 'Ctrl+Alt+N', () => {
      this.quickAdd++
      this.ctx.window.focusPlugin(this.ctx.pluginId)
      this.ctx.window.show()
      this.publish()
    })
  }

  private stopScheduling() {
    this.stopping = true
    this.focusHud?.dispose()
    this.focusHud = undefined
    this.vault?.stopWatching()
    clearInterval(this.syncTimer)
    clearTimeout(this.reminderTimer)
    clearTimeout(this.backupTimer)
    if (this.clearDebounce()) this.syncRequested = true
  }

  async stop() {
    this.stopScheduling()
    let deadline: ReturnType<typeof setTimeout> | undefined
    const flush = (async () => {
      await this.chain
      await this.vaultRun?.run
      await this.refreshVault(false, true)
      await this.drainSync()
      await Promise.all([this.backupRun, this.chain])
    })().catch(error => this.warnSync(error))
    try {
      await Promise.race([flush, new Promise<void>(resolve => { deadline = setTimeout(resolve, flushTimeout) })])
    } finally {
      clearTimeout(deadline)
      this.storage?.close()
    }
  }

  showFocusHud() { this.focusHud?.show() }

  private updateFocusHud() {
    const { runningStartedAt, sessionStartedAt, todaySeconds } = this.settings.focusTracker
    this.focusHud?.update(runningStartedAt === null ? null : { startedAt: sessionStartedAt ?? runningStartedAt, todaySeconds })
  }

  private state(): Snapshot {
    return { docs: this.docs, settings: this.settings, githubPaused: !!this.managed, hasPat: Boolean(this.pat), sync: this.sync,
      today: this.today, quickAdd: this.quickAdd, focusHudHidden: this.focusHudHidden, revision: this.revision, canUndo: Boolean(this.undo), dueAlerts: this.dueAlerts,
      vault: { ...(this.vault?.status ?? { enabled: false, path: this.vaultDirectory(), lastSyncedAt: null, warning: null }) },
      canSeed: rewardCatalogEmpty(this.docs.rewards) && (!this.settings.githubSyncEnabled || this.remoteEmpty) }
  }

  snapshot(): Snapshot { return structuredClone(this.state()) }

  private publish() {
    this.revision++
    if (this.ready && !this.stopping) this.ctx.emit('state', this.state())
  }

  private locked<T>(job: () => Promise<T>, syncing = false) {
    if (!this.ready || this.stopping && !syncing) return Promise.reject(new Error('待办插件已停止'))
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
    const scheduleSettingsChanged = savedSettings !== undefined && (
      !isDeepStrictEqual(this.settings.habitRemindedOn, savedSettings.habitRemindedOn) ||
      this.settings.reflectionRemindedOn !== savedSettings.reflectionRemindedOn
    )
    if (savedSettings) {
      this.settings = savedSettings
      this.updateFocusHud()
    }
    if (documents.todos || documents.journals || savedSettings) {
      const today = dayKey(now, this.zone)
      const todoData = this.docs.todos
      const nextTodos = this.dueAlerts.todos.filter(alert => todoData.todos.some(row => row.id === alert.id && live(row) && !row.done))
      const nextHabits = this.dueAlerts.habits.flatMap(alert => {
        const row = todoData.habits.find(item => item.id === alert.id && live(item) && !item.archived)
        if (!row || !row.reminderTime || row.completedDates.includes(today) || !habitDueOn(row, today)) return []
        if (this.settings.habitRemindedOn[row.id] !== today) return []
        return [{ ...alert, name: row.name }]
      })
      let nextReflection = this.dueAlerts.reflection
      if (nextReflection) {
        const status = reflectionStatus(this.docs.journals, nextReflection.date)
        const reminderTime = this.docs.journals.reflectionReminderTime
        if (!reminderTime || nextReflection.date !== today || this.settings.reflectionRemindedOn !== nextReflection.date || status.complete) {
          nextReflection = null
        } else {
          nextReflection = { ...nextReflection, time: reminderTime, pendingCount: status.pendingCount, totalCount: status.totalCount }
        }
      }
      this.dueAlerts = { todos: nextTodos, habits: nextHabits, reflection: nextReflection }
    }
    if (documents.todos || documents.journals || scheduleSettingsChanged) this.scheduleReminder()
    const changedDocs = documentKeys.some(key => changes[key] !== undefined)
    if (changedDocs) this.vault?.request()
    if (origin === 'local' && changedDocs) { this.scheduleSync(); this.ctx.cloud?.edited() }
    return true
  }

  change<T>(mutate: (docs: Documents, settings: Settings, now: number) => T | Promise<T>, undoTodoId: false | ((result: T) => string) = false, origin: ChangeOrigin = 'local') {
    return this.locked(async () => {
      const before = this.docs
      const docs = structuredClone(before), settings = structuredClone(this.settings)
      const now = this.clock()
      const result = await mutate(docs, settings, now)
      if (await this.write(docs, settings, origin, now)) {
        if (undoTodoId) {
          const previous = new Map(before.todos.todos.map(row => [row.id, row]))
          const entries = new Set(before.rewards.ledger.map(row => row.id))
          const after = new Map(this.docs.todos.todos.filter(row => previous.has(row.id) && canonical(row) !== canonical(previous.get(row.id)))
            .map(row => [row.id, row]))
          const completed = [...after.values()].some(row => {
            const prior = previous.get(row.id)!
            return !prior.done && (row.done || canonical(row.reminder) !== canonical(prior.reminder))
          })
          this.undo = completed ? { todoId: undoTodoId(result), before: [...after.keys()].map(id => previous.get(id)!), after,
            ledger: new Set(this.docs.rewards.ledger.filter(row => !entries.has(row.id)).map(row => row.id)) } : undefined
        }
        this.publish()
      }
      return result
    })
  }

  async undoTodo(todoId?: string) {
    return this.locked(async () => {
      const action = this.undo
      if (!action || (todoId !== undefined && action.todoId !== todoId)) return
      const draft = { ...this.docs, todos: structuredClone(this.docs.todos), rewards: structuredClone(this.docs.rewards) }
      const now = this.clock()
      for (const previous of action.before) {
        const index = draft.todos.todos.findIndex(row => row.id === previous.id)
        const current = draft.todos.todos[index]
        if (!current || canonical(current) !== canonical(action.after.get(previous.id))) throw new Error('待办已更新，无法撤销这次操作')
        draft.todos.todos[index] = { ...previous, updatedAt: monotonicTs(now, todoEffectiveTs(current)) }
      }
      revoke(draft.rewards, row => action.ledger.has(row.id), now)
      await this.write(draft, this.settings, 'local', now)
      this.undo = undefined
      this.publish()
    })
  }

  async configure(patch: Partial<Settings>, credential?: string | null) {
    const vaultChanged = await this.locked(async () => {
      const now = this.clock()
      const today = dayKey(now, this.zone)
      const nextPatch: Partial<Settings> = { ...patch }
      let draftDocs = this.docs
      let reflectionReminderChanged = false
      if (Object.hasOwn(nextPatch, 'reflectionReminderTime')) {
        const raw = nextPatch.reflectionReminderTime
        const normalized = raw === null || raw === '' ? null : raw
        if (normalized !== null && (typeof normalized !== 'string' || !isClockTime(normalized))) {
          throw new Error('提醒时间无效')
        }
        nextPatch.reflectionReminderTime = null
        const previousTime = this.docs.journals.reflectionReminderTime
        if (normalized !== previousTime) {
          reflectionReminderChanged = true
          draftDocs = {
            ...this.docs,
            journals: {
              ...this.docs.journals,
              reflectionReminderTime: normalized,
              reflectionReminderUpdatedAt: monotonicTs(now, this.docs.journals.reflectionReminderUpdatedAt),
            },
          }
          if (normalized !== null) {
            const scheduledAt = wallToEpoch(today, normalized, this.zone)
            if (scheduledAt !== null && scheduledAt > now && this.settings.reflectionRemindedOn === today) {
              nextPatch.reflectionRemindedOn = null
            }
          }
        }
      }
      const settings = settingsDecoder({ ...this.settings, ...nextPatch })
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
      try { await this.write(draftDocs, settings, reflectionReminderChanged ? 'local' : 'preferences', now) }
      catch (error) {
        if (pat !== previous) {
          if (previous) await this.ctx.secrets.set(secretKey, previous)
          else await this.ctx.secrets.delete(secretKey)
        }
        throw error
      }
      this.pat = pat
      if (changed) {
        const refreshing = this.reminderSync !== undefined
        this.connection.abort()
        this.connection = new AbortController()
        this.syncRun = this.reminderSync = undefined
        this.syncRequested = false
        this.lastSyncAttempt = undefined
        this.remoteEmpty = false
        this.sync = { running: false, warnings: {} }
        this.restartSyncTimer()
        this.scheduleSync()
        if (refreshing) this.hostActivity('focus')
      }
      const vaultChanged = this.bindVault()
      this.publish()
      return vaultChanged
    })
    return vaultChanged ? this.syncVault() : this.snapshot()
  }

  private vaultDirectory() { return vaultPath(this.settings, this.ctx.dataDir, this.defaultVaultPath) }

  private bindVault() {
    if (this.stopping) return false
    const path = this.vaultDirectory()
    if (this.settings.vaultEnabled ? this.vault?.path === path : !this.vault) return false
    this.vault?.close()
    this.vault = this.settings.vaultEnabled ? new VaultManager(path, this.vaultProfileId, () => {
      if (!this.ready || this.stopping) return
      if (this.vaultRun?.vault === this.vault) this.vault?.request()
      else void this.refreshVault()
    }) : undefined
    return true
  }

  private refreshVault(publishStatus = true, closing = false): Promise<void> {
    const vault = this.vault
    if (!vault || !this.ready || this.stopping && !closing) return Promise.resolve()
    if (this.vaultRun?.vault === vault) return this.vaultRun.run
    const run = this.locked(async () => {
      if (this.vault !== vault) return
      const old = { ...vault.status }, now = this.clock()
      try {
        const scan = await vault.scan(this.docs, now, this.zone)
        if (!this.ready) return
        if (scan.edits.size || scan.absent.size) {
          const docs = structuredClone(this.docs)
          vault.apply(scan, docs, now, this.zone)
          if (await this.write(docs, this.settings, 'local', now)) this.publish()
        }
        if (this.ready) await vault.finish(scan, this.docs, now, this.zone)
      } catch (error) { vault.status.warning = errorMessage(error) }
      if (publishStatus && !isDeepStrictEqual(old, vault.status)) this.publish()
    }, closing).catch(error => {
      if (this.ready && this.vault === vault) { vault.status.warning = errorMessage(error); this.publish() }
    }).finally(() => {
      if (this.vaultRun?.run === run) this.vaultRun = undefined
    })
    this.vaultRun = { vault, run }
    return run
  }

  async syncVault() {
    await this.refreshVault()
    return this.snapshot()
  }

  async openVault() {
    const vault = this.vault
    if (!vault) throw new Error('Markdown Vault 未启用')
    await this.refreshVault()
    if (this.vault !== vault) throw new Error('Markdown Vault 目录已变更')
    if (!this.ctx.openPath) throw new Error('当前宿主不支持打开目录')
    await this.ctx.openPath(vault.path)
  }

  getAgentPrompt(kind: 'triage_inbox' | 'daily_review' | 'plan_breakdown') {
    const path = (name: string) => '`' + join(this.vaultDirectory(), name).replaceAll('`', '') + '`'
    const instructions = {
      triage_inbox: 'Review ' + path('INBOX.md') + ' and ' + path('tasks/active.md') + ' for duplicates. Check ' + path('plans') + ' for possible links. Propose what to keep, schedule, or archive.',
      daily_review: 'Review recent entries in ' + path('reflections') + ' and the checklist in ' + path('tasks/active.md') + '. Summarize recurring themes and suggest a next step.',
      plan_breakdown: 'Read ' + path('plans') + ' and ' + path('tasks/active.md') + '. Break the selected plan into milestones and small next steps.',
    }
    return 'Read ' + path('AGENT_GUIDE.md') + ' first and preserve stable IDs. ' + instructions[kind]
  }

  dismissAlert(kind: 'todo' | 'habit' | 'reflection', id?: string) {
    if (kind === 'reflection') {
      if (!this.dueAlerts.reflection) return
      this.dueAlerts = { ...this.dueAlerts, reflection: null }
      this.publish()
      return
    }
    const key = kind === 'todo' ? 'todos' : 'habits'
    if (!id || !this.dueAlerts[key].some(alert => alert.id === id)) return
    this.dueAlerts = { ...this.dueAlerts, [key]: this.dueAlerts[key].filter(alert => alert.id !== id) }
    this.publish()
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

  openCloud() { this.ctx.cloud?.open() }

  private get managed() { return this.ctx.cloud?.owns('todo') || this.ctx.cloud?.owns('habits') }

  async selectionChanged() {
    if (this.managed) {
      this.clearDebounce()
      this.connection.abort()
      await this.syncRun?.catch(() => {})
      this.connection = new AbortController()
      this.sync = { running: false, warnings: {} }
    }
    this.restartSyncTimer()
    this.publish()
  }

  async legacy(scope: 'todo' | 'habits'): Promise<Documents | undefined> {
    this.connection.abort()
    await this.syncRun?.catch(() => {})
    this.connection = new AbortController()
    if (!this.settings.githubSyncEnabled) return
    if (!this.pat) throw Error('请核对原同步源')
    const api = new GithubContents(this.settings.githubSyncRepo, this.pat, this.connection.signal, this.fetcher)
    await api.assertPrivate()
    const pull = async <K extends DocumentKey>(key: K, include = true) =>
      (include ? (await api.pull(key))?.document : undefined) ?? decodeDocument(key, {})
    return { todos: await pull('todos'), thoughts: await pull('thoughts', scope === 'todo'),
      journals: await pull('journals', scope === 'habits'), rewards: await pull('rewards', scope === 'todo') }
  }

  private syncConfigured() {
    if (this.managed) return
    return this.settings.githubSyncEnabled && this.settings.githubSyncRepo && this.pat
  }

  private restartSyncTimer() {
    clearInterval(this.syncTimer)
    this.syncTimer = this.syncConfigured() && !this.stopping
      ? setInterval(() => this.backgroundSync(), 300_000) : undefined
  }

  private clearDebounce() {
    const pending = this.debounce !== undefined
    clearTimeout(this.debounce)
    this.debounce = undefined
    return pending
  }

  private scheduleSync() {
    this.clearDebounce()
    if (!this.syncConfigured()) return
    if (this.stopping) this.syncRequested = true
    else this.debounce = setTimeout(() => {
      this.debounce = undefined
      this.backgroundSync(true)
    }, 3_000)
  }

  private warnSync(error: unknown, pat = this.pat) { console.warn('Todo sync:', githubErrorMessage(error, pat)) }

  private backgroundSync(queue = false) {
    const pat = this.pat
    void this.requestSync(queue)?.catch(error => this.warnSync(error, pat))
  }

  hostActivity(activity: HostActivity) {
    if (!this.ready || this.stopping) return
    if (activity === 'suspend') {
      this.suspended = true
      clearTimeout(this.reminderTimer)
      return
    }
    if (activity === 'resume') this.suspended = false
    if (this.suspended || this.reminderSync) return
    const elapsed = this.clock() - (this.lastSyncAttempt ?? -Infinity)
    const run = this.managed ? this.ctx.cloud?.sync() : this.syncRun ?? (elapsed < 0 || elapsed >= focusCooldown ? this.requestSync() : undefined)
    if (!run) {
      this.scheduleReminder()
      return
    }
    const pat = this.pat
    this.reminderSync = run
    clearTimeout(this.reminderTimer)
    void run.catch(error => this.warnSync(error, pat)).finally(() => {
      if (this.reminderSync !== run) return
      this.reminderSync = undefined
      this.scheduleReminder()
    })
  }

  private remindersPaused() {
    return !this.ready || this.stopping || this.suspended || this.reminderSync !== undefined
  }

  private scheduleReminder(minimumDelay = 1) {
    clearTimeout(this.reminderTimer)
    if (this.remindersPaused() || this.reminderBusy) return
    const now = this.clock(), date = dayKey(now, this.zone)
    const wake = date === this.today ? nextReminderWakeAt(this.docs, this.settings, now, date, this.zone) : now
    this.reminderTimer = setTimeout(() => {
      void this.reminderTick().catch(error => console.warn('Todo reminder:', errorMessage(error)))
    }, Math.max(minimumDelay, wake - now))
  }

  async reminderTick() {
    if (this.remindersPaused() || this.reminderBusy) return
    this.reminderBusy = true
    let retryDelay: number | undefined
    try {
      const due = await this.locked(async () => {
        if (this.remindersPaused()) return
        const now = this.clock(), date = dayKey(now, this.zone)
        const due = dueReminders(this.docs, this.settings, now, date, this.zone)
        let changed = false
        const rollover = date !== this.settings.focusTracker.dayKey
        if (rollover || due.todos.length || due.habits.length || due.reflection) {
          const docs = { ...this.docs, todos: advanceReminders(this.docs.todos, due.todos, now) }
          const settings = { ...this.settings }
          if (rollover) {
            docs.rewards = structuredClone(docs.rewards)
            settings.focusTracker = structuredClone(settings.focusTracker)
            rolloverFocus(docs.rewards, settings.focusTracker, now, this.zone)
          }
          if (due.habits.length) settings.habitRemindedOn = { ...settings.habitRemindedOn,
            ...Object.fromEntries(due.habits.map(habit => [habit.id, date])) }
          if (due.reflection) settings.reflectionRemindedOn = date
          changed = await this.write(docs, settings, 'local', now)
        }
        if (due.todos.length || due.habits.length || due.reflection) this.dueAlerts = enqueueDueAlerts(this.dueAlerts, due, now)
        if (date !== this.today) {
          this.dueAlerts = {
            ...this.dueAlerts,
            habits: this.dueAlerts.habits.filter(alert => dayKey(alert.firedAt, this.zone) === date),
            reflection: this.dueAlerts.reflection?.date === date ? this.dueAlerts.reflection : null,
          }
        }
        if (changed || date !== this.today) {
          this.today = date
          this.publish()
        }
        return due
      })
      if (due && this.ready && !this.stopping) {
        for (const task of due.todos) this.notify('待办提醒', task.text, { domain: 'tasks' })
        for (const habit of due.habits) this.notify('习惯提醒', habit.name, { domain: 'tasks', range: 'today' })
        if (due.reflection) {
          const body = due.reflection.totalCount > 0
            ? `还有 ${due.reflection.pendingCount} 个反思主题待记录，花几分钟复盘今天`
            : '花几分钟记录今天的反思吧'
          this.notify('今晚反思提醒', body, { domain: 'reflections' })
        }
      }
    } catch (error) {
      retryDelay = 5_000
      throw error
    } finally {
      this.reminderBusy = false
      this.scheduleReminder(retryDelay)
    }
  }

  private notify(title: string, body: string, target: { domain: 'tasks' | 'reflections'; range?: 'today' }) {
    this.ctx.notify({
      title,
      body,
      silent: false,
      onClick: () => {
        this.ctx.window.focusPlugin(this.ctx.pluginId)
        this.ctx.emit('navigate', target)
      },
    })
  }

  async syncNow(): Promise<Snapshot> {
    if (this.managed) await this.ctx.cloud?.sync()
    else if (!this.stopping) await this.drainSync(true)
    return this.snapshot()
  }

  private async drainSync(force = false) {
    const signal = this.connection.signal
    while (this.ready && !signal.aborted) {
      const pending = this.clearDebounce() || this.syncRequested
      const run = force || pending ? this.requestSync(pending) : this.syncRun
      if (!run) return
      await run
      force = false
    }
  }

  private requestSync(queue = false) {
    const pat = this.syncConfigured()
    if (!this.ready || !pat || this.connection.signal.aborted) return
    if (this.syncRun) {
      if (queue) this.syncRequested = true
      return this.syncRun
    }
    this.clearDebounce()
    this.syncRequested = false
    const signal = this.connection.signal, repo = this.settings.githubSyncRepo
    const run = Promise.resolve().then(() => this.syncAll(repo, pat, signal)).finally(() => {
      if (this.syncRun !== run) return
      this.syncRun = undefined
      if (this.syncRequested) this.backgroundSync()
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
      }, true)
    } catch (error) { warnings.connection = githubErrorMessage(error, pat) }
    if (!signal.aborted) {
      this.lastSyncAttempt = this.clock()
      this.remoteEmpty = remoteEmpty
      this.sync = { running: false, warnings }
      this.publish()
    }
  }

  private applySync<K extends DocumentKey>(key: K, update: SyncUpdate<K>) {
    return this.locked(async () => {
      const now = this.clock()
      const today = dayKey(now, this.zone)
      const previous = this.docs[key]
      const { document, settled } = update(previous)
      let nextSettings = this.settings
      if (key === 'journals') {
        const prevTime = (previous as Documents['journals']).reflectionReminderTime
        const nextTime = (document as Documents['journals']).reflectionReminderTime
        if (nextTime !== null && nextTime !== prevTime && nextSettings.reflectionRemindedOn === today) {
          const scheduledAt = wallToEpoch(today, nextTime, this.zone)
          if (scheduledAt !== null && scheduledAt > now) {
            nextSettings = { ...nextSettings, reflectionRemindedOn: null }
          }
        }
      } else if (key === 'todos') {
        const prevHabits = new Map((previous as Documents['todos']).habits.map(item => [item.id, item.reminderTime]))
        let habitRemindedOn: Record<string, string> | undefined
        for (const item of (document as Documents['todos']).habits) {
          if (item.reminderTime !== null && item.reminderTime !== prevHabits.get(item.id) && nextSettings.habitRemindedOn[item.id] === today) {
            const scheduledAt = wallToEpoch(today, item.reminderTime, this.zone)
            if (scheduledAt !== null && scheduledAt > now) {
              habitRemindedOn ??= { ...nextSettings.habitRemindedOn }
              delete habitRemindedOn[item.id]
            }
          }
        }
        if (habitRemindedOn) nextSettings = { ...nextSettings, habitRemindedOn }
      }
      if (await this.write({ ...this.docs, [key]: document }, nextSettings, 'cloud', now)) this.publish()
      return settled
    }, true)
  }
}
