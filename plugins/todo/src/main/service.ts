import { watch, type FSWatcher } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import type {
  FocusGuardHandle,
  FocusHudHandle,
  HostActivity,
  PluginHostContext,
  ReflectionPromptHandle,
  SedentaryHandle,
  SedentaryStatus,
} from '@toolbox/sdk'
import { effectiveReflectionReminderTime, isDailyReflectionCompleted } from '../contracts/dailyCheckins'
import { addDays, dayKey, isClockTime, localZone, wallParts, wallToEpoch } from '../dates'
import { hiddenIds, visibleState } from '../contracts/visibility'
import { weeklyReport } from '../contracts/weeklyReport'
import { DEFAULT_ZONE, documentKeys, live, settingsDecoder, validZone } from '../model'
import type { DocumentKey, Documents, Settings, Snapshot, Todo } from '../model'
import { rewardBalance } from '../points'
import { canonical, merge } from './merge'
import { awardMealLogged, awardPointRule, pointSourceKey, reconcileDeletedMeals, reconcileRewardEntitlements, revoke, revokeMealPoints, settleFitnessWeeks } from './rewards'
import type { Meal } from '../meals/shared'
import { lastRound, running } from '../contracts/focus'
import { importFocusReviews } from './focusReviews'
import { accountFocus, roundCommand, settleRounds } from './focusRounds'
import { rolloverFocus } from './focus'
import { settleExpiredStartFive } from './startFive'
import { handlers } from './rpc'
import { advanceReminders, dueReminders, enqueueDueAlerts, nextReminderWakeAt, reflectionStatus } from './scheduler'
import { ensureNamedPlansLater, habitDueOn } from './state'
import { Storage } from './storage'
import { monotonicTs, todoEffectiveTs } from './timestamps'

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
  private chain = Promise.resolve()
  private focusTimer?: ReturnType<typeof setTimeout>
  private reminderTimer?: ReturnType<typeof setTimeout>
  private backupTimer?: ReturnType<typeof setTimeout>
  private backupRun?: Promise<void>
  private externalWatcher?: FSWatcher
  private externalTimer?: ReturnType<typeof setTimeout>
  private ready = false
  private stopping = false
  private revision = 0
  private quickAdd = 0
  private focusHud?: FocusHudHandle
  private focusGuard?: FocusGuardHandle
  private sedentary?: SedentaryHandle
  private reflectionPrompt?: ReflectionPromptHandle
  private deliveredReflection?: string
  private sedentaryStatus: SedentaryStatus | null = null
  private sedentaryPauseKey: string | null = null
  private focusHudHidden = false
  private today = ''
  private rewardDay = ''
  private undo?: Undo
  private reminderBusy = false
  private reminderSync?: Promise<void>
  private suspended = false
  private dueAlerts: Snapshot['dueAlerts'] = { todos: [], habits: [], reflection: null }

  constructor(private readonly ctx: PluginHostContext, readonly clock = Date.now, zone = localZone) {
    this.zone = validZone(zone)
  }

  async start() {
    this.storage = new Storage(this.ctx.dataDir, () => {
      this.stopScheduling()
      this.ready = false
    })
    let backup: (() => Promise<void>) | undefined
    const state = await this.storage.load(job => { backup = job })
    const createBackup = backup
    if (this.stopping) throw new Error('待办插件已停止')
    if (createBackup) this.backupTimer = setTimeout(() => {
      this.backupRun = createBackup().catch(error => console.warn('Todo backup:', errorMessage(error)))
    }, 4_000)
    const { settings, ...docs } = state
    this.docs = docs
    this.settings = settings
    this.updatePrivacy(settings)
    const now = this.clock()
    this.today = dayKey(now, this.zone)
    this.rewardDay = dayKey(now, DEFAULT_ZONE)
    if (this.docs.journals.reflectionReminderUpdatedAt === 0 && this.settings.reflectionReminderTime !== null) {
      const legacyTime = isClockTime(this.settings.reflectionReminderTime) ? this.settings.reflectionReminderTime : null
      const journals = legacyTime !== null
        ? { ...this.docs.journals, reflectionReminderTime: legacyTime, reflectionReminderUpdatedAt: now }
        : this.docs.journals
      await this.write({ ...this.docs, journals }, { ...this.settings, reflectionReminderTime: null }, 'preferences', now)
    }
    if (this.stopping) throw new Error('待办插件已停止')
    this.ready = true
    await this.change((draft, local, time) => {
      ensureNamedPlansLater(draft, time)
      // Resolve a 5-minute starter that expired while the app was closed.
      // This keeps the reward and reflection counters independent of the next
      // reminder tick or a second user action.
      settleExpiredStartFive(draft, local, time, this.zone)
      reconcileRewardEntitlements(draft, time)
      rolloverFocus(draft.rewards, local.focusTracker, time, this.zone)
      accountFocus(draft, local, time)
      settleFitnessWeeks(draft, local, time, this.zone)
    })
    this.scheduleFocus()
    this.focusHud = this.ctx.window.attachFocusHud?.({
      stop: async () => {
        const s = running(this.docs.focus, this.clock())
        if (s) await this.rpc.focusRound({ action: 'end', id: s.id, opId: s.opId })
        else await this.rpc.standaloneFocus({ action: 'stop' })
      },
      visibilityChanged: visible => {
        if (this.focusHudHidden === !visible) return
        this.focusHudHidden = !visible
        this.publish()
      },
    })
    this.focusGuard = this.ctx.window.attachFocusGuard?.({
      redeemPeace: async minutes => await this.rpc.focusRound({ action: 'redeemPeace', minutes }) as { peaceUntil: number; balance: number },
      openRewards: () => {
        this.ctx.window.focusPlugin(this.ctx.pluginId)
        this.ctx.window.show()
        this.ctx.emit('navigate', { domain: 'points' })
      },
    })
    this.sedentary = this.ctx.window.attachSedentary?.({
      onStatus: status => {
        const previous = this.sedentaryStatus
        this.sedentaryStatus = status
        if (status.phase === 'resting' && status.restStartedAt !== null && status.restEndsAt !== null) {
          const pauseKey = 'sedentary-rest:' + status.restStartedAt
          if (this.sedentaryPauseKey !== pauseKey) {
            this.sedentaryPauseKey = pauseKey
            const pauseMs = Math.max(0, status.restEndsAt - status.restStartedAt)
            // A health rest temporarily suspends elapsed focus time. Shift
            // both timer forms by the exact rest duration so the rest card is
            // the only interruption the user sees.
            void this.change((docs, settings, now) => {
              const active = running(docs.focus, now)
              if (active?.kind === 'focus' && active.endedAt === null) {
                active.endsAt += pauseMs
                active.updatedAt = Math.max(now, active.updatedAt + 1)
                active.revision += 1
              }
              const tracker = settings.focusTracker
              if (tracker.runningStartedAt !== null) {
                tracker.runningStartedAt += pauseMs
                if (tracker.sessionStartedAt !== undefined) tracker.sessionStartedAt += pauseMs
              }
            }).catch(() => undefined)
          }
        }
        if (status.phase === 'rest_done' && previous?.phase !== 'rest_done' && status.restStartedAt !== null) {
          void this.change((draft, _local, now) => awardPointRule(
            draft.rewards, 'sedentaryRecovery', pointSourceKey.sedentaryRecovery(status.restStartedAt!),
            dayKey(now, this.zone), now, '久坐恢复', '完成有效走动/休息',
          )).catch(() => undefined)
        }
        this.publish()
      },
    })
    this.reflectionPrompt = this.ctx.window.attachReflectionPrompt?.({
      openToday: () => {
        this.ctx.window.focusPlugin(this.ctx.pluginId)
        this.ctx.window.show()
        this.ctx.emit('navigate', { domain: 'reflections' })
      },
      snooze: async () => {
        await this.snoozeReflection(30)
      },
      dismiss: () => {
        this.dismissAlert('reflection')
      },
    })
    this.deliveredReflection = this.settings.reflectionRemindedOn ?? undefined
    this.reconcileReflection(this.today, true)
    this.updateFocusHud()
    this.updateFocusGuard()
    this.updateSedentary()
    if (this.stopping) return
    try {
      this.externalWatcher = watch(this.ctx.dataDir, { persistent: false }, (_event, name) => {
        if (this.stopping || !this.ready) return
        if (name === 'focus-ai.json') { void this.receiveFocusReviews(); return }
        if (name && !['todos.json', 'thoughts.json', 'journals.json', 'rewards.json'].includes(String(name))) return
        if (this.externalTimer) clearTimeout(this.externalTimer)
        this.externalTimer = setTimeout(() => { void this.mergeExternalDiskChanges() }, 250)
      })
      this.externalWatcher.on('error', () => { /* ignore Windows watcher errors */ })
    } catch { /* ignore watcher setup failure */ }
    await this.receiveFocusReviews()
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
    this.focusGuard?.dispose()
    this.focusGuard = undefined
    this.sedentary?.dispose()
    this.sedentary = undefined
    this.reflectionPrompt?.dispose()
    this.reflectionPrompt = undefined
    clearTimeout(this.reminderTimer)
    clearTimeout(this.backupTimer)
    clearTimeout(this.focusTimer)
    clearTimeout(this.externalTimer)
    this.externalWatcher?.close()
    this.externalWatcher = undefined
  }

  async stop() {
    this.stopScheduling()
    let deadline: ReturnType<typeof setTimeout> | undefined
    const flush = (async () => {
      await Promise.all([this.backupRun, this.chain])
    })().catch(error => console.warn('Todo flush:', errorMessage(error)))
    try {
      await Promise.race([flush, new Promise<void>(resolve => { deadline = setTimeout(resolve, flushTimeout) })])
    } finally {
      clearTimeout(deadline)
      this.storage?.close()
    }
  }

  focusSnapshot() { return structuredClone(this.docs.focus) }

  private scheduleFocus() {
    clearTimeout(this.focusTimer)
    this.focusTimer = undefined
    const s = lastRound(this.docs.focus)
    if (!s || s.minutes === null || s.endedAt !== null || this.stopping || this.suspended) return
    // Recheck the absolute deadline after wall-clock changes even without a renderer.
    this.focusTimer = setTimeout(() => void this.focusTick(), Math.max(1, Math.min(30_000, s.endsAt - this.clock())))
  }

  async focusTick() {
    try {
      const s = lastRound(this.docs.focus)
      if (s && s.minutes !== null && s.endedAt === null && s.endsAt <= this.clock()) {
        await this.change(accountFocus)
        if (s.kind === 'focus' && s.minutes === 60 && !running(this.docs.focus, this.clock())) {
          await this.change((docs, settings, now) => roundCommand(docs, settings, now, { action: 'break' }, this.zone))
        }
        const result = this.settings.focusLocal.lastResult
        if (!this.workOnly && result?.id === s.id && this.clock() - result.at < 120_000) {
          this.ctx.notify({ key:'focus-round:' + s.id, silent:true, title:s.kind === 'break' ? '休息结束' : '本轮专注已结束',
            body:'打开专注查看本轮记录', onClick:() => {
              this.ctx.window.focusPlugin(this.ctx.pluginId)
              this.ctx.emit('navigate', {domain:'focus'})
            } })
        }
        this.updateSedentary()
      }
      this.scheduleFocus()
    } catch {
      if (this.ready && !this.stopping) this.focusTimer = setTimeout(() => void this.focusTick(), 5000)
    }
  }

  showFocusHud() { this.focusHud?.show() }

  private updateFocusHud() {
    const peaceUntil = this.docs.focus.settings.peaceUntil
    const peace = peaceUntil > 0 ? { peaceUntil } : {}
    const s = running(this.docs.focus, this.clock())
    if (s?.kind === 'focus') {
      this.focusHud?.update({ startedAt: s.startedAt, todaySeconds: 0, ...peace })
      return
    }
    const { runningStartedAt, sessionStartedAt, todaySeconds } = this.settings.focusTracker
    this.focusHud?.update(runningStartedAt === null ? null : { startedAt: sessionStartedAt ?? runningStartedAt, todaySeconds, ...peace })
  }

  private updateFocusGuard() {
    if (!this.focusGuard) return
    const { guardEnabled, peaceUntil, peaceCost } = this.docs.focus.settings
    const { guardX, guardBilibili, guardKeywords } = this.settings.focusLocal
    const videoSocialEnabled = guardX || guardBilibili
    const active = running(this.docs.focus, this.clock())
    this.focusGuard.update({
      guardEnabled,
      peaceUntil,
      peaceCost,
      balance: rewardBalance(this.docs.rewards),
      inBreak: active?.kind === 'break',
      targets: {
        x: videoSocialEnabled,
        bilibili: videoSocialEnabled,
        keywords: [...guardKeywords],
      },
    })
  }

  private updateSedentary() {
    if (!this.sedentary) return
    const focusActive = Boolean(
      running(this.docs.focus, this.clock())?.kind === 'focus' || this.settings.focusTracker.runningStartedAt !== null,
    )
    this.sedentary.update({
      enabled: this.settings.sedentary.enabled,
      intervalMinutes: this.settings.sedentary.intervalMinutes,
      focusActive,
    })
  }

  sedentaryAction(action: 'startRest' | 'finishRest' | 'snooze' | 'markActive') {
    if (!this.sedentary) return
    this.sedentary[action]()
  }

  private state(): Snapshot {
    return { docs: this.docs, settings: this.settings, focusSync: this.focusConnected(),
      today: this.today, quickAdd: this.quickAdd, focusHudHidden: this.focusHudHidden, revision: this.revision, canUndo: Boolean(this.undo), dueAlerts: this.dueAlerts,
      sedentaryStatus: this.sedentaryStatus,
    }
  }

  snapshot(): Snapshot { return structuredClone(this.state()) }

  onWorkMode?: (work: boolean) => void
  private updatePrivacy(settings: Settings) {
    this.ctx.cloud?.setHistoryDetailHidden?.(['todo', 'habits', 'articles'], settings.tasksFolded || !!settings.lifeOnly)
    this.ctx.cloud?.setHistoryDetailHidden?.(['meals', 'diet', 'symptoms', 'focus'], settings.tasksFolded)
  }

  focusConnected() { return !!this.ctx.cloud?.active('focus') }

  get lifeOnly() { return !this.settings.tasksFolded && !!this.settings.lifeOnly }
  get workOnly() { return this.settings.tasksFolded }
  private hidden() { return this.workOnly || this.lifeOnly ? hiddenIds(this.docs.todos, this.lifeOnly) : undefined }

  view() { return visibleState(this.state(), this.hidden(), this.undo?.todoId) }

  private publish() {
    this.revision++
    if (!this.ready || this.stopping) return
    const hidden = this.hidden()
    this.ctx.emit('state', visibleState(this.state(), hidden, this.undo?.todoId))
    if (this.workOnly) this.reflectionPrompt?.hide()
    if (hidden && this.ctx.dismissNotifications) {
      this.ctx.dismissNotifications(new Set([
        ...(this.workOnly ? ['reflection', 'focus-round'] : []),
        ...Array.from(hidden.todos, id => 'todo:' + id),
        ...Array.from(hidden.habits, id => 'habit:' + id),
      ]))
    }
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

  async receiveFocusReviews() {
    if (!this.ready || this.stopping || this.workOnly || !this.settings.focusLocal.ai) return
    await this.change(async (draft, settings, now) => {
      if (settings.tasksFolded || !settings.focusLocal.ai) return
      await importFocusReviews(this.ctx.dataDir, draft.focus, now)
    }).catch(() => console.warn('无法导入专注复盘，将在下次启动时重试'))
  }

  private async mergeExternalDiskChanges() {
    if (!this.ready || this.stopping) return
    await this.locked(async () => {
      const now = this.clock()
      const changes: Partial<Documents> = {}
      const mergeKey = async <K extends DocumentKey>(key: K) => {
        const external = await this.storage.readExternal(key)
        if (!external) return
        const merged = merge(key, this.docs[key], external, now)
        if (!isDeepStrictEqual(this.docs[key], merged)) {
          changes[key] = merged
        } else {
          this.storage.markSynced(key, this.docs[key])
        }
      }
      for (const key of documentKeys) await mergeKey(key)
      if (!Object.keys(changes).length) return
      const draft = { ...this.docs, ...changes }
      if (changes.rewards) {
        draft.focus = structuredClone(draft.focus)
        reconcileRewardEntitlements(draft, now)
      }
      await this.write(draft, this.settings, 'preferences', now)
      this.publish()
      if (this.ctx.cloud?.active('todo') || this.ctx.cloud?.active('habits')) this.ctx.cloud.edited()
    }).catch(() => { /* ignore transient external read errors */ })
  }

  private async write(draft: Documents, settings: Settings, origin: ChangeOrigin, now: number) {
    const changes: Partial<Documents & { settings: Settings }> = {}
    const writeDocument = async <K extends DocumentKey>(key: K) => {
      const external = origin === 'local' ? await this.storage.readExternal(key).catch(() => undefined) : undefined
      const previous = this.docs[key]
      let next = draft[key]
      if (external) {
        next = merge(key, next, external, now)
      }
      if (isDeepStrictEqual(previous, next)) return
      const value = origin === 'local' ? merge(key, next, next, now) : next
      if (origin !== 'local' || !isDeepStrictEqual(previous, value)) changes[key] = value
    }
    for (const key of documentKeys) await writeDocument(key)
    const journals = changes.journals ?? this.docs.journals
    if (settings.reflectionSnoozeDate && (!effectiveReflectionReminderTime(journals) ||
        isDailyReflectionCompleted(journals, settings.reflectionSnoozeDate))) {
      settings = { ...settings, reflectionSnoozeDate: null, reflectionSnoozeUntil: null }
    }
    if (!isDeepStrictEqual(this.settings, settings)) changes.settings = settings
    if (!Object.keys(changes).length) return false
    await this.storage.commit(changes)
    const wasComplete = isDailyReflectionCompleted(this.docs.journals, dayKey(now, this.zone))
    const { settings: savedSettings, ...documents } = changes
    this.docs = { ...this.docs, ...documents }
    const scheduleSettingsChanged = savedSettings !== undefined && (
      !isDeepStrictEqual(this.settings.habitRemindedOn, savedSettings.habitRemindedOn) ||
      this.settings.reflectionRemindedOn !== savedSettings.reflectionRemindedOn ||
      this.settings.reflectionSnoozeDate !== savedSettings.reflectionSnoozeDate ||
      this.settings.reflectionSnoozeUntil !== savedSettings.reflectionSnoozeUntil
    )
    if (savedSettings) {
      if (savedSettings.tasksFolded !== this.settings.tasksFolded || savedSettings.lifeOnly !== this.settings.lifeOnly) {
        this.updatePrivacy(savedSettings)
        this.onWorkMode?.(savedSettings.tasksFolded)
      }
      this.settings = savedSettings
    }
    if (savedSettings || changes.focus) {
      this.updateFocusHud()
      this.scheduleFocus()
      this.updateSedentary()
    }
    if (savedSettings || changes.focus || changes.rewards) {
      this.updateFocusGuard()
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
      this.dueAlerts = { ...this.dueAlerts, todos: nextTodos, habits: nextHabits }
      this.reconcileReflection(today, !wasComplete)
    }
    if (documents.todos || documents.journals || scheduleSettingsChanged || savedSettings?.startFiveSessions !== undefined ||
        (changes.focus && this.zone !== DEFAULT_ZONE)) this.scheduleReminder()
    const changedDocs = documentKeys.some(key => key !== 'focus' && changes[key] !== undefined)
    const cloud = this.ctx.cloud
    if (origin === 'local' && changedDocs && cloud && (cloud.active('todo') || cloud.active('habits'))) cloud.edited()
    if (origin === 'cloud' && changes.focus && changes.rewards && cloud?.active('todo')) cloud.edited()
    if (origin === 'local' && changes.focus && cloud?.active('focus')) cloud.edited('focus')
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
      for (const e of draft.todos.completions) if (!e.revokedAt && action.after.get(e.todoId)?.updatedAt === e.revision) e.revokedAt = now
      revoke(draft.rewards, row => action.ledger.has(row.id), now)
      await this.write(draft, this.settings, 'local', now)
      this.undo = undefined
      this.publish()
    })
  }

  async configure(patch: Partial<Settings>) {
    await this.locked(async () => {
      const now = this.clock()
      const nextPatch: Partial<Settings> = { ...patch }
      if (patch.lifeOnly === true) nextPatch.tasksFolded = false
      else if (patch.tasksFolded !== undefined) nextPatch.lifeOnly = false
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
        const explicitClearFromDefault = normalized === null && this.docs.journals.reflectionReminderUpdatedAt === 0
        if (normalized !== previousTime || explicitClearFromDefault) {
          reflectionReminderChanged = true
          draftDocs = {
            ...this.docs,
            journals: {
              ...this.docs.journals,
              reflectionReminderTime: normalized,
              reflectionReminderUpdatedAt: monotonicTs(now, this.docs.journals.reflectionReminderUpdatedAt),
            },
          }
          nextPatch.reflectionSnoozeDate = null
          nextPatch.reflectionSnoozeUntil = null
        }
      }
      if (Object.hasOwn(nextPatch, 'sedentary')) {
        const incoming = nextPatch.sedentary && typeof nextPatch.sedentary === 'object' ? nextPatch.sedentary : {}
        nextPatch.sedentary = { ...this.settings.sedentary, ...incoming }
      }
      const settings = settingsDecoder({ ...this.settings, ...nextPatch })
      await this.write(draftDocs, settings, reflectionReminderChanged ? 'local' : 'preferences', now)
      this.publish()
    })
    if (!this.workOnly) await this.receiveFocusReviews()
    return structuredClone(this.view())
  }

  private retractReflection(date: string) {
    if (this.deliveredReflection === date) this.deliveredReflection = undefined
    if (this.dueAlerts.reflection?.date === date) this.dueAlerts = { ...this.dueAlerts, reflection: null }
    this.reflectionPrompt?.hide()
    this.ctx.dismissNotifications?.(new Set(['reflection', 'reflection:' + date]))
  }

  private reconcileReflection(today: string, checkCompletion: boolean) {
    const last = this.deliveredReflection ?? this.dueAlerts.reflection?.date
    if (last && last !== today) this.retractReflection(last)
    const active = this.dueAlerts.reflection
    const time = effectiveReflectionReminderTime(this.docs.journals)
    const status = reflectionStatus(this.docs.journals, today)
    if (!time || status.complete || this.settings.reflectionSnoozeDate === today || this.settings.reflectionRemindedOn !== today) {
      if (active || this.deliveredReflection || (checkCompletion && status.complete)) this.retractReflection(today)
    } else if (this.workOnly && this.deliveredReflection) {
      this.retractReflection(today)
    } else if (active) {
      this.dueAlerts = { ...this.dueAlerts, reflection: { ...active, time, pendingCount: status.pendingCount, totalCount: status.totalCount } }
    }
  }

  async snoozeReflection(minutes = 30) {
    if (!Number.isSafeInteger(minutes) || minutes < 5 || minutes > 180) throw new Error('延后时长无效')
    await this.locked(async () => {
      const now = this.clock()
      const today = dayKey(now, this.zone)
      const until = now + minutes * 60_000
      const sameDay = dayKey(until, this.zone) === today
      const completed = isDailyReflectionCompleted(this.docs.journals, today)
      const nextSettings = settingsDecoder({
        ...this.settings,
        reflectionRemindedOn: today,
        reflectionSnoozeDate: sameDay && !completed ? today : null,
        reflectionSnoozeUntil: sameDay && !completed ? until : null,
      })
      await this.write(this.docs, nextSettings, 'preferences', now)
      if (this.dueAlerts.reflection) this.retractReflection(today)
      this.publish()
    })
  }

  dismissAlert(kind: 'todo' | 'habit' | 'reflection', id?: string) {
    if (kind === 'reflection') {
      if (!this.dueAlerts.reflection) return
      this.retractReflection(this.dueAlerts.reflection.date)
      this.publish()
      return
    }
    const key = kind === 'todo' ? 'todos' : 'habits'
    if (!id || !this.dueAlerts[key].some(alert => alert.id === id)) return
    this.dueAlerts = { ...this.dueAlerts, [key]: this.dueAlerts[key].filter(alert => alert.id !== id) }
    this.publish()
  }

  openCloud() { this.ctx.cloud?.open() }

  private get managed() { return this.ctx.cloud?.owns('todo') || this.ctx.cloud?.owns('habits') }

  async onMealCreated(meal: Meal) {
    if (!this.ready || this.stopping) return
    await this.change((draft, settings, now) => {
      awardMealLogged(draft, settings, meal, now)
    }).catch(error => console.warn('Meal points:', errorMessage(error)))
  }

  async onMealDeleted(mealId: string) {
    if (!this.ready || this.stopping) return
    await this.change((draft, settings, now) => {
      revokeMealPoints(draft, settings, mealId, now)
    }).catch(error => console.warn('Meal points revoke:', errorMessage(error)))
  }

  async onMealsSynced(records: Meal[]) {
    if (!this.ready || this.stopping) return
    await this.change((draft, settings, now) => {
      reconcileDeletedMeals(draft, settings, records, now)
    }).catch(error => console.warn('Meal points sync:', errorMessage(error)))
  }

  async settleFitnessIfNeeded() {
    if (!this.ready || this.stopping) return
    await this.change((draft, settings, now) => {
      settleFitnessWeeks(draft, settings, now, this.zone)
    }).catch(error => console.warn('Fitness weekly settle:', errorMessage(error)))
  }

  hostActivity(activity: HostActivity) {
    if (!this.ready || this.stopping) return
    if (activity === 'suspend') {
      this.suspended = true
      clearTimeout(this.focusTimer)
      clearTimeout(this.reminderTimer)
      return
    }
    if (activity === 'resume') { this.suspended = false; void this.focusTick(); this.updateFocusGuard(); this.updateSedentary(); void this.settleFitnessIfNeeded() }
    if (this.suspended || this.reminderSync) return
    const run = this.managed ? this.ctx.cloud?.sync() : undefined
    if (!run) {
      this.scheduleReminder()
      return
    }
    this.reminderSync = run
    clearTimeout(this.reminderTimer)
    void run.catch(() => console.warn('Todo sync did not complete')).finally(() => {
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
    let wake = date === this.today ? nextReminderWakeAt(this.docs, this.settings, now, date, this.zone) : now
    // Count-up rounds have no expiry timer. Use the daily wake for their completed
    // segments even when the computer's midnight differs from the points ledger.
    if (this.zone !== DEFAULT_ZONE && running(this.docs.focus, now)?.minutes === null) {
      const midnight = wallToEpoch(addDays(this.rewardDay, 1), '00:00', DEFAULT_ZONE)
      wake = this.rewardDay !== dayKey(now, DEFAULT_ZONE) ? now : Math.min(wake, midnight ?? Infinity)
    }
    const startFiveWake = this.settings.startFiveSessions
      ?.filter(session => session.status === 'running' && session.endsAt > now)
      .map(session => session.endsAt)
      .sort((a, b) => a - b)[0]
    if (startFiveWake !== undefined) wake = Math.min(wake, startFiveWake)
    this.reminderTimer = setTimeout(() => {
      void this.reminderTick().catch(error => console.warn('Todo reminder:', errorMessage(error)))
    }, Math.max(minimumDelay, wake - now))
  }

  async reminderTick() {
    if (this.remindersPaused() || this.reminderBusy) return
    this.reminderBusy = true
    let retryDelay: number | undefined
    let weeklyReportToNotify: ReturnType<typeof weeklyReport> | undefined
    try {
      const due = await this.locked(async () => {
        if (this.remindersPaused()) return
        const now = this.clock(), date = dayKey(now, this.zone)
        const due = dueReminders(this.docs, this.settings, now, date, this.zone)
        let changed = false
        const draftDocs = { ...this.docs, todos: advanceReminders(this.docs.todos, due.todos, now), rewards: structuredClone(this.docs.rewards) }
        const draftSettings = structuredClone(this.settings)
        const startFiveChanged = settleExpiredStartFive(draftDocs, draftSettings, now, this.zone)
        const rollover = date !== this.settings.focusTracker.dayKey
        const rewardDay = dayKey(now, DEFAULT_ZONE)
        const settle = rollover || (rewardDay !== this.rewardDay && running(this.docs.focus, now)?.minutes === null)
        const staleSnooze = this.settings.reflectionSnoozeDate !== null && this.settings.reflectionSnoozeDate !== date
        const wall = wallParts(now, this.zone)
        const sundayAtReport = new Date(date + 'T00:00:00Z').getUTCDay() === 0 && wall.time >= '22:00'
        const reportWeek = addDays(date, -6)
        const reportCandidate = sundayAtReport && this.settings.weeklyReportNotifiedOn !== reportWeek
          ? weeklyReport(draftDocs, reportWeek, this.zone) : undefined
        // Sunday 22:00 is an explicit weekly-report schedule. Send the report
        // even for an empty week so the user gets a stable check-in and a
        // meaningful zero baseline for the following week.
        const report = reportCandidate
        if (report) {
          weeklyReportToNotify = report
          draftSettings.weeklyReportNotifiedOn = reportWeek
        }
        if (startFiveChanged || report || settle || staleSnooze || due.todos.length || due.habits.length || due.reflection) {
          const docs = draftDocs
          const settings = draftSettings
          if (staleSnooze) {
            settings.reflectionSnoozeDate = null
            settings.reflectionSnoozeUntil = null
          }
          if (settle) {
            docs.rewards = structuredClone(docs.rewards)
            if (rollover) {
              settings.focusTracker = structuredClone(settings.focusTracker)
              rolloverFocus(docs.rewards, settings.focusTracker, now, this.zone)
              settleFitnessWeeks(docs, settings, now, this.zone)
            }
            settings.focusLocal = structuredClone(settings.focusLocal)
            settleRounds(docs, settings, now)
          }
          if (due.habits.length) settings.habitRemindedOn = { ...settings.habitRemindedOn,
            ...Object.fromEntries(due.habits.map(habit => [habit.id, date])) }
          if (due.reflection) {
            settings.reflectionRemindedOn = date
            settings.reflectionSnoozeDate = null
            settings.reflectionSnoozeUntil = null
          }
          changed = await this.write(docs, settings, 'local', now)
        }
        this.rewardDay = rewardDay
        // A disk change merged during the scheduler commit may already have completed today.
        if (due.reflection && (isDailyReflectionCompleted(this.docs.journals, date) ||
            !effectiveReflectionReminderTime(this.docs.journals))) due.reflection = null
        if (due.todos.length || due.habits.length || due.reflection) this.dueAlerts = enqueueDueAlerts(this.dueAlerts, due, now)
        if (date !== this.today) {
          this.reconcileReflection(date, false)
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
      if (weeklyReportToNotify && this.ready && !this.stopping) {
        const row = weeklyReportToNotify.current
        const delta = weeklyReportToNotify.delta
        const signed = (value: number) => value > 0 ? '+' + value : String(value)
        const body = [
          `专注 ${row.focusMinutes} 分钟 / ${row.focusCount} 次（${signed(delta.focusMinutes)} 分钟）`,
          `反思 ${row.reflectionCount} 次（${signed(delta.reflectionCount)}）`,
          `运动 ${row.exerciseMinutes} 分钟（${signed(delta.exerciseMinutes)}） · 久坐恢复 ${row.sedentaryRecovery} 次（${signed(delta.sedentaryRecovery)}）`,
          `拖延启动 ${row.startFiveCount} 次（${signed(delta.startFiveCount)}） · 正式专注 ${row.formalFocusCount} 次（${signed(delta.formalFocusCount)}）`,
          `手机解锁 ${row.phoneUnlocks} 次（${signed(delta.phoneUnlocks)}） · 电脑 X/哔哩 ${row.computerOpens} 次 / ${row.computerMinutes} 分钟（${signed(delta.computerOpens)} 次 / ${signed(delta.computerMinutes)} 分钟）`,
          `跨端合计 ${row.crossDeviceMinutes} 分钟（${signed(delta.crossDeviceMinutes)}）`,
        ].join(' · ')
        this.notify('本周效率周报', body, { domain: 'reflections' }, 'weekly-report:' + weeklyReportToNotify.weekStart)
      }
      if (due && this.ready && !this.stopping) {
        const hidden = this.hidden()
        for (const task of due.todos) if (!hidden?.todos.has(task.id)) this.notify('待办提醒', task.text, { domain: 'tasks' }, 'todo:' + task.id)
        for (const habit of due.habits) if (!hidden?.habits.has(habit.id)) this.notify('习惯提醒', habit.name, { domain: 'tasks', range: 'today' }, 'habit:' + habit.id)
        if (due.reflection && !this.workOnly) {
          const body = due.reflection.totalCount > 0 && due.reflection.pendingCount > 0
            ? `还有 ${due.reflection.pendingCount} 个反思主题待记录，点击直接进入今日反思`
            : '花几分钟完成今天的反思吧，点击直接进入今日表单'
          const alert = this.dueAlerts.reflection
          if (!alert || alert.date !== due.reflection.date) return
          this.deliveredReflection = alert.date
          const current = () => !this.stopping && this.ready && !this.workOnly &&
            this.deliveredReflection === alert.date && this.dueAlerts.reflection?.firedAt === alert.firedAt &&
            dayKey(this.clock(), this.zone) === alert.date
          let fallbackShown = false
          const onFailed = () => {
            if (fallbackShown || !current()) return
            fallbackShown = true
            this.reflectionPrompt?.show(alert)
          }
          try {
            this.ctx.notify({
              key: 'reflection:' + alert.date, title: '今晚反思提醒', body, silent: false, onFailed,
              onClick: () => {
                if (!current() || fallbackShown) return
                this.ctx.window.focusPlugin(this.ctx.pluginId)
                this.ctx.emit('navigate', { domain: 'reflections' })
              },
            })
          } catch { onFailed() }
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

  private notify(title: string, body: string, target: { domain: 'tasks' | 'reflections'; range?: 'today' }, key?: string) {
    this.ctx.notify({
      key,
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
    return structuredClone(this.view())
  }

}
