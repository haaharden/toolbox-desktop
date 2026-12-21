import { randomUUID } from 'node:crypto'
import type { DesktopPluginMain } from '@toolbox/sdk'
import { hiddenIds, personalPlans } from '../contracts/visibility'
import { movePlan, planColumn, planContentTime, promotePlanChildren, undoPlanMove, type PlanMoveUndo } from '../contracts/planMoves'
import { parseQuickCapture } from '../capture'
import { addDays, dayKey, isCarryoverTodo, isClockTime, isDateKey, isoWeekKey, nextOccurrence, wallParts, wallToEpoch } from '../dates'
import { boolean, category, effectiveFitnessGoal, effectiveMealReward, enumOf, exerciseTypes, fitnessGoal, focusSettings, habit, integer, journal, live, mealReward, memo, normalizeExerciseTiers, plan, planDone, pointsRules, record, reflectionTopic, reminder, rewardItem, rewardRule, stageFocus, string, thought, todo } from '../model'
import type { Decoder, Documents, Extensions, Settings, Todo } from '../model'
import { canonical } from './merge'
import { awardDailyExercisePoints, awardPointRule, awardPoints, catalogRewardSourceKey, customRewardSourceKey, ensurePointsRules, manualEarn, pointSourceKey, redeem, redeemCustom, rememberRevokedPointSource, rewardDurationMinutes, revoke, settleFitnessWeeks, upsertRewardCatalog } from './rewards'
import { roundCommand } from './focusRounds'
import { running } from '../contracts/focus'
import { DAILY_THOUGHT_DEFAULT_TITLE, dailyThoughtAnswers, todayThoughtProgress } from '../contracts/dailyThought'
import { rolloverFocus, stopFocus } from './focus'
import { saveDailyCheckin, saveDailyThought, saveReflection, settleDailyReflectionPoints } from './reflections'
import type { DailyCheckinPatch } from './reflections'
import { active, checkHabit, migrateLegacy, postpone, sendPlanToTodayTodo, setPlanDone, toggleTodo } from './state'
import type { TodoService } from './service'
import { beginStartFive, finishStartFive, settleExpiredStartFive } from './startFive'
import { categoryEffectiveTs, effectiveTs, memoEffectiveTs, monotonicTs, todoEffectiveTs } from './timestamps'

const normalizeText = (value: string) => value.replace(/\r\n?/g, '\n')
const fields = (value: Extensions, keys: string[]) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]))
const id = (value: Extensions) => string(value.id, 'ID')
const optional = (value: unknown, label?: string) => value === undefined || value === null ? value : normalizeText(string(value, label))
const required = (value: unknown, label: string) => {
  const text = normalizeText(string(value, label)).trim()
  if (!text) throw new Error('请填写' + label)
  return text
}
const dateKey = (value: unknown) => {
  const key = string(value, '日期')
  if (!isDateKey(key)) throw new Error('日期无效')
  return key
}
const args = (value: unknown) => record(value ?? {})

const stringArray = (value: unknown) => Array.isArray(value) ? value.map(item => string(item)) : []

function save<T extends Extensions & SoftDeletable>(values: T[], value: Extensions, decode: Decoder<T>, now: number, effective: (item: T) => number = effectiveTs) {
  const existing = typeof value.id === 'string' ? active(values, value.id) : undefined
  const timestamps = decode === category ? {} : { createdAt: existing?.createdAt ?? now }
  const updatedAt = existing ? monotonicTs(now, effective(existing)) : now
  const item = decode({ ...existing, ...value, ...timestamps, id: existing?.id ?? randomUUID(), updatedAt })
  if (existing) values[values.indexOf(existing)] = item
  else values.unshift(item)
  return item
}

type SoftDeletable = { id: string; deletedAt: number | null; updatedAt: number }
type TreeItem = SoftDeletable & { parentId: string | null }
const isChild = (child: TreeItem, parent: TreeItem) => child.parentId === parent.id && live(child)

function remove<T extends SoftDeletable>(item: T, now: number, effective: (item: T) => number = effectiveTs) {
  item.updatedAt = item.deletedAt = monotonicTs(now, effective(item))
}

function removeBranch<T extends TreeItem>(items: T[], id: string, now: number, effective: (item: T) => number = effectiveTs) {
  const root = active(items, id)
  const queue: TreeItem[] = [root]
  const seen = new Set<string>([root.id])
  while (queue.length) {
    const node = queue.shift()!
    remove(node as T, now, effective)
    for (const child of items) {
      if (isChild(child, node) && !seen.has(child.id)) {
        seen.add(child.id)
        queue.push(child)
      }
    }
  }
}

function removeTodoBranch(items: Todo[], todoId: string, now: number) {
  removeBranch(items, todoId, now, todoEffectiveTs)
}

function requireParent<T extends TreeItem>(items: T[], parentId: string, previous: T | undefined, label: string, maxDepth: number | null = 2) {
  const byId = new Map(items.filter(live).map(item => [item.id, item]))
  const parent = byId.get(parentId)
  if (!parent) throw new Error('找不到父级' + label)
  // Compute parent depth (root = 1) and check cycles against previous
  let parentDepth = 0
  let cursor: TreeItem | undefined = parent
  const visited = new Set<string>()
  while (cursor) {
    if (previous && cursor.id === previous.id) throw new Error('不能把' + label + '挂到自己或子项下面')
    if (visited.has(cursor.id)) break
    visited.add(cursor.id)
    parentDepth++
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
  }
  if (maxDepth !== null) {
    // Compute subtree height of previous (leaf = 1)
    const subtreeHeight = (nodeId: string, guard = new Set<string>()): number => {
      if (guard.has(nodeId)) return 1
      guard.add(nodeId)
      let best = 1
      for (const item of byId.values()) {
        if (item.parentId === nodeId) best = Math.max(best, 1 + subtreeHeight(item.id, guard))
      }
      return best
    }
    const height = previous ? subtreeHeight(previous.id) : 1
    if (parentDepth + height > maxDepth) {
      throw new Error(label + (maxDepth === 2 ? '最多支持两层' : maxDepth === 3 ? '最多支持三层' : `最多支持${maxDepth}层`))
    }
  }
  return parent
}

const todoPatchFields = ['hideable', 'text', 'categoryId', 'planId', 'strongAlert', 'pinned', 'planScope', 'planTarget',
  'reminder', 'priority', 'energy', 'timeSlot', 'nextStep', 'focusOrder', 'bucket', 'rewardPoints']

function archiveMemo(docs: Documents, id: string, archived: boolean, now: number) {
  const row = active(docs.todos.memos, id)
  if (row.archived !== archived) {
    row.updatedAt = monotonicTs(now, memoEffectiveTs(row))
    row.archivedAt = archived ? row.updatedAt : null
    row.archived = archived
  }
  return row
}

function placeFocus(items: Todo[], item: Todo, slot: Todo['focusOrder'], now: number, zone: string) {
  if (item.done && slot !== null) throw new Error('已完成的待办不能加入今日重点')
  const occupied = new Set<Todo['focusOrder']>(slot === null ? [] : [slot])
  for (const other of items) {
    if (other === item || !live(other) || other.done || other.focusOrder === null) continue
    if (occupied.has(other.focusOrder)) {
      other.focusOrder = null
      other.updatedAt = monotonicTs(now, todoEffectiveTs(other))
    } else occupied.add(other.focusOrder)
  }
  const schedule = slot !== null && (!item.planScope || !item.planTarget)
  if (item.focusOrder !== slot || schedule) item.updatedAt = monotonicTs(now, todoEffectiveTs(item))
  item.focusOrder = slot
  if (schedule) Object.assign(item, { planScope: 'day', planTarget: dayKey(now, zone) })
  return item
}

function nextLeadingOrder(items: readonly { sortOrder?: number }[]) {
  const orders = items.map(item => item.sortOrder).filter((order): order is number => order !== undefined)
  return orders.length ? Math.min(...orders) - 1 : undefined
}

function saveTask(service: TodoService, docs: Documents, p: Extensions, now: number) {
  const data = docs.todos
  const previous = typeof p.id === 'string' ? active(data.todos, p.id) : undefined
  const patch = fields(p, ['id', 'parentId', ...todoPatchFields])
  if (!previous && service.lifeOnly && !Object.hasOwn(patch, 'hideable')) patch.hideable = true
  if (!previous || Object.hasOwn(patch, 'text')) patch.text = required(patch.text, '待办内容')
  if (Object.hasOwn(patch, 'nextStep')) patch.nextStep = normalizeText(string(patch.nextStep, '第一步'))
  const parentId = patch.parentId
  if (typeof parentId === 'string') {
    const parent = requireParent(data.todos, parentId, previous, '待办')
    if (!previous) {
      if (!Object.hasOwn(p, 'planId')) patch.planId = parent.planId
      if (!Object.hasOwn(p, 'planScope')) Object.assign(patch, { planScope: parent.planScope, planTarget: parent.planTarget })
    }
  }
  if (!previous && !Object.hasOwn(patch, 'planScope')) Object.assign(patch, { planScope: 'day', planTarget: dayKey(now, service.zone) })
  if (patch.planScope === 'backlog') patch.planTarget = null
  if (patch.planScope === 'day' && !Object.hasOwn(patch, 'planTarget')) {
    patch.planTarget = previous?.planScope === 'day' && previous.planTarget ? previous.planTarget : dayKey(now, service.zone)
  }
  if (patch.planScope === 'day' || !Object.hasOwn(patch, 'planScope') && previous?.planScope === 'day' && Object.hasOwn(patch, 'planTarget')) {
    dateKey(Object.hasOwn(patch, 'planTarget') ? patch.planTarget : previous?.planTarget)
  }
  if (Object.hasOwn(p, 'reminder')) {
    patch.reminder = null
    if (p.reminder !== null) {
      const r = args(p.reminder), repeat = args(r.repeat)
      const base = reminder({ ...previous?.reminder, date: dateKey(r.date), time: string(r.time), timeZone: r.timeZone ?? service.zone,
        repeat: { ...previous?.reminder?.repeat, ...fields(repeat, ['kind', 'interval', 'weekdays']) } })
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(base.time) || base.repeat.interval < 1) throw new Error('提醒时间或重复间隔无效')
      if (!previous?.reminder || ['date', 'time', 'timeZone'].some(key => base[key] !== previous.reminder?.[key])
        || JSON.stringify(base.repeat) !== JSON.stringify(previous.reminder.repeat)) {
        base.nextAt = nextOccurrence(base, now - 1)
        base.lastFiredAt = null
      }
      patch.reminder = base
    }
  }
  if (previous && Object.keys(patch).length === 1) return previous
  if (previous && Object.hasOwn(patch, 'reminder') && previous.sortOrder !== undefined
    && canonical(patch.reminder) !== canonical(previous.reminder)) {
    patch.sortOrder = undefined
  }
  if (!previous && !Object.hasOwn(patch, 'sortOrder') && !patch.reminder) {
    const targetParent = typeof patch.parentId === 'string' ? patch.parentId : null
    const leading = nextLeadingOrder(data.todos.filter(row => live(row) && !row.done && row.parentId === targetParent))
    if (leading !== undefined) patch.sortOrder = leading
  }
  const item = save(data.todos, patch, todo, now, todoEffectiveTs)
  if (Object.hasOwn(patch, 'focusOrder') && item.focusOrder !== null) placeFocus(data.todos, item, item.focusOrder, now, service.zone)
  return item
}

export function handlers(service: TodoService) {
  let lastMove: { token: string; undo: PlanMoveUndo; mode: string } | undefined
  const mode = () => service.workOnly ? 'company' : service.lifeOnly ? 'personal' : 'all'
  return {
    state: () => structuredClone(service.view()),
    openCloud: () => service.openCloud(),
    saveTodo: (value: unknown) => service.change((docs, _settings, now) => saveTask(service, docs, args(value), now)),
    saveMemo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const saved = save(docs.todos.memos, { ...fields(p, ['id']), content: required(p.content, '收集内容') }, memo, now, memoEffectiveTs)
      const today = dayKey(now, service.zone)
      saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary)
      return saved
    }),
    archiveMemo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const archived = p.archived === undefined || boolean(p.archived)
      const row = archiveMemo(docs, id(p), archived, now)
      if (archived) {
        const today = dayKey(now, service.zone)
        saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary)
      }
      return row
    }),
    deleteMemo: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.todos.memos, id(args(value))), now, memoEffectiveTs)),
    triageMemo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), row = active(docs.todos.memos, id(p)), patch = args(p.payload)
      if (row.archived) throw new Error('收集项已归档')
      const target = enumOf('todo', 'radar', 'plan', 'thought')(p.target)
      const capture = parseQuickCapture(row.content, dayKey(now, service.zone))
      let result
      if (target === 'todo' || target === 'radar') {
        const date = patch.date ?? capture.date ?? dayKey(now, service.zone)
        const time = patch.time ?? capture.time
        result = saveTask(service, docs, { text: capture.text || row.content,
          ...(capture.priority === undefined ? {} : { priority: capture.priority }),
          ...(capture.energy === undefined ? {} : { energy: capture.energy }),
          ...(patch.date !== undefined || capture.date ? { planScope: 'day', planTarget: date } : {}),
          ...(time !== undefined ? { reminder: { date, time } } : {}), ...fields(patch, [...todoPatchFields, 'parentId']),
          ...(target === 'radar' ? { bucket: 'radar' } : {}) }, now)
      } else if (target === 'plan') {
        if (typeof patch.parentId === 'string') requireParent(docs.todos.plans, patch.parentId, undefined, '规划', null)
        result = save(docs.todos.plans, { title: required(patch.title ?? row.content.split('\n')[0], '规划标题'),
          note: row.content, ...fields(patch, ['note', 'parentId', 'stage', 'weight', 'color', 'manualProgress', 'milestones', 'horizonType', 'periodKey', 'rewardPoints']) }, plan, now)
      } else {
        result = save(docs.thoughts.thoughts, { title: required(patch.title ?? row.content.split('\n')[0], '主题标题'),
          content: row.content, ...fields(patch, ['content', 'pinned']) }, thought, now)
      }
      archiveMemo(docs, row.id, true, now)
      return result
    }),
    quickPatchTodo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      return saveTask(service, docs, { ...fields(args(p.patch), todoPatchFields), id: id(p) }, now)
    }),
    setFocusSlot: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), items = docs.todos.todos, item = active(items, id(p))
      if (p.slot !== null && p.slot !== 1 && p.slot !== 2 && p.slot !== 3) throw new Error('今日重点位置无效')
      return placeFocus(items, item, p.slot, now, service.zone)
    }),
    snoozeTodo: async (value: unknown) => {
      const p = args(value), taskId = id(p), mode = enumOf('15m', '1h', 'tomorrow')(p.mode)
      const item = await service.change((docs, _settings, now) => {
        const task = active(docs.todos.todos, taskId)
        if (task.done) throw new Error('已完成的待办不能稍后提醒')
        const zone = task.reminder?.timeZone ?? service.zone
        const later = mode === 'tomorrow' ? undefined : now + (mode === '1h' ? 60 : 15) * 60_000
        const wall = later === undefined ? { date: addDays(dayKey(now, zone), 1), time: task.reminder?.time ?? wallParts(now, zone).time }
          : wallParts(later, zone)
        const nextAt = later ?? wallToEpoch(wall.date, wall.time, zone)
        const previous = task.reminder
        task.reminder = previous && previous.repeat.kind !== 'none' ? { ...previous, nextAt, lastFiredAt: null }
          : reminder({ ...previous, ...wall, timeZone: zone, nextAt, lastFiredAt: null })
        delete task.sortOrder
        task.updatedAt = monotonicTs(now, todoEffectiveTs(task))
        return task
      })
      service.dismissAlert('todo', taskId)
      return item
    },
    dismissAlert: (value: unknown) => {
      const p = args(value)
      const kind = enumOf('todo', 'habit', 'reflection')(p.kind)
      service.dismissAlert(kind, kind === 'reflection' ? undefined : id(p))
    },
    completeMorningReset: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      if (!Array.isArray(p.actions)) throw new Error('缺少晨间整理操作')
      const today = dayKey(now, service.zone)
      const decisions = p.actions.map(entry => {
        const row = args(entry)
        return { task: active(docs.todos.todos, id(row)), action: enumOf('today', 'backlog', 'drop')(row.action) }
      })
      for (const { task, action } of decisions) {
        if (task.done || !live(task)) continue
        if (action === 'drop') {
          removeTodoBranch(docs.todos.todos, task.id, now)
          continue
        }
        const children = docs.todos.todos.filter(child => isChild(child, task) && isCarryoverTodo(child, today, service.zone))
        const planScope = action === 'today' ? 'day' : 'backlog'
        const planTarget = action === 'today' ? today : null
        if (action === 'today') postpone(docs.todos, [task.id], now, service.zone)
        for (const item of action === 'today' ? children : [task, ...children]) {
          Object.assign(item, { planScope, planTarget, reminder: null, focusOrder: null,
            updatedAt: monotonicTs(now, todoEffectiveTs(item)) })
        }
      }
      settings.morningResetDate = today
    }),
    focusRound: (value: unknown) => service.change((docs, settings, now) => roundCommand(docs, settings, now, value, service.zone)),
    focusConnected: () => service.focusConnected(),
    showFocusHud: () => service.showFocusHud(),
    standaloneFocus: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value), tracker = settings.focusTracker
      rolloverFocus(docs.rewards, tracker, now, service.zone)
      switch (enumOf('start', 'stop', 'setRate')(p.action)) {
        case 'start':
          if (running(docs.focus, now)) throw Error('请先结束当前计时')
          tracker.runningStartedAt ??= now
          tracker.sessionStartedAt ??= tracker.runningStartedAt
          break
        case 'stop': stopFocus(tracker, now); break
        case 'setRate': {
          const rate = integer(p.pointsPerMinute, '每分钟积分')
          if (rate < 0) throw new Error('每分钟积分不能小于 0')
          tracker.pointsPerMinute = rate
        }
      }
      return tracker
    }),
    parseQuickCapture: (value: unknown) => {
      const p = args(value)
      return parseQuickCapture(string(p.raw), dateKey(p.today ?? dayKey(service.clock(), service.zone)))
    },
    toggleTodo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const task = active(docs.todos.todos, id(p))
      const terminal = p.permanent === true
      if (typeof p.done === 'boolean' && (task.done === p.done || !p.done && terminal)) return task
      return toggleTodo(docs, task.id, now, service.zone, terminal)
    }, item => item.id),
    startTodoFive: (value: unknown) => service.change((docs, settings, now) => {
      settleExpiredStartFive(docs, settings, now, service.zone)
      const task = active(docs.todos.todos, id(args(value)))
      return beginStartFive(settings, task, now)
    }),
    finishTodoFive: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      const outcome = enumOf('formal', 'end', 'failed', 'cancel')(p.outcome, '启动结果')
      const sessionId = string(p.sessionId, '启动记录 ID')
      return finishStartFive(docs, settings, sessionId, outcome, now, service.zone)
    }),
    undoTodo: (value?: unknown) => {
      const { todoId } = args(value)
      return service.undoTodo(todoId === undefined ? undefined : string(todoId, '待办 ID'))
    },
    deleteTodo: (value: unknown) => service.change((docs, settings, now) => {
      const root = active(docs.todos.todos, id(args(value)))
      if (settings.tasksFolded) {
        const hidden = hiddenIds(docs.todos)
        for (const child of docs.todos.todos) if (isChild(child, root) && hidden.todos.has(child.id)) {
          child.parentId = null
          child.updatedAt = monotonicTs(now, todoEffectiveTs(child))
        }
      }
      removeTodoBranch(docs.todos.todos, root.id, now)
    }),
    postpone: (value: unknown) => service.change((docs, _settings, now) => postpone(docs.todos, stringArray(args(value).ids), now, service.zone)),
    migrate: (value: unknown) => service.change((docs, _settings, now) => migrateLegacy(docs.todos, args(value).destination === 'plan' ? 'plan' : 'backlog', now)),
    saveCategory: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      return save(docs.todos.categories, { ...fields(p, ['id']), name: required(p.name, '分类名称') }, category, now, categoryEffectiveTs)
    }),
    fold: (value: unknown) => service.change((docs, settings) => {
      const p = args(value)
      const closed = boolean(p.closed)
      if (p.kind === 'category') active(docs.todos.categories, id(p)).collapsed = closed
      else if (p.kind === 'inbox') docs.todos.inboxCollapsed = closed
      else {
        const folded = new Set(settings.collapsedTasks)
        if (closed) folded.add(id(p)); else folded.delete(id(p))
        settings.collapsedTasks = [...folded]
      }
    }, false, 'preferences'),
    saveHabit: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      const existing = typeof p.id === 'string' ? active(docs.todos.habits, p.id) : undefined
      const patch = fields(p, ['id', 'name', 'frequencyKind', 'weekdays', 'monthDays', 'weeklyTarget', 'section', 'scopeKey', 'reminderTime', 'color', 'archived', 'planId', 'strongAlert', 'rewardPoints'])
      patch.name = required(p.name ?? existing?.name, '习惯名称')
      if (patch.strongAlert !== undefined) boolean(patch.strongAlert)
      if (patch.reminderTime === '') patch.reminderTime = null
      if (patch.reminderTime != null && !isClockTime(string(patch.reminderTime))) throw new Error('提醒时间无效')
      if (!existing && !Object.hasOwn(patch, 'sortOrder')) {
        const leading = nextLeadingOrder(docs.todos.habits.filter(row => live(row) && !row.archived))
        if (leading !== undefined) patch.sortOrder = leading
      }
      const item = save(docs.todos.habits, patch, habit, now)
      if (existing && Object.hasOwn(patch, 'reminderTime') && item.reminderTime !== existing.reminderTime && item.reminderTime !== null) {
        const today = dayKey(now, service.zone)
        const scheduledAt = wallToEpoch(today, item.reminderTime, service.zone)
        if (scheduledAt !== null && scheduledAt > now && settings.habitRemindedOn[item.id] === today) {
          delete settings.habitRemindedOn[item.id]
        }
      }
      return item
    }),
    checkHabit: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      checkHabit(docs, id(p), dateKey(p.day ?? dayKey(now, service.zone)), now)
    }),
    movePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const group = enumOf('company', 'personal')(p.group)
      if (mode() !== 'all' && mode() !== group) return null
      const period = enumOf('now', 'later')
      const undo = movePlan(docs.todos.plans, {
        id: id(p), from: period(p.from), to: period(p.to), group,
        keepPath: p.keepPath === undefined ? false : boolean(p.keepPath),
        parentId: p.parentId == null ? null : string(p.parentId),
        beforeId: p.beforeId == null ? null : string(p.beforeId),
      }, now)
      if (!undo) return null
      const token = randomUUID()
      lastMove = { token, undo, mode: mode() }
      return { token, count: undo.count }
    }),
    undoPlanMove: (value: unknown) => service.change((docs, _settings, now) => {
      if (!lastMove || lastMove.token !== args(value).token || lastMove.mode !== mode()) return false
      const { undo } = lastMove
      lastMove = undefined
      return undoPlanMove(docs.todos.plans, undo, now)
    }),
    savePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), data = docs.todos
      const previous = typeof p.id === 'string' ? active(data.plans, p.id) : undefined
      const patch = fields(p, ['id', 'planGroup', 'parentId', 'title', 'note', 'status', 'horizonType', 'periodKey', 'pinned', 'color', 'manualProgress', 'milestones', 'stage', 'weight', 'rewardPoints'])
      if (!previous && service.lifeOnly && !patch.planGroup) patch.planGroup = 'personal'
      patch.title = required(p.title ?? previous?.title, '规划标题')
      if (Object.hasOwn(patch, 'note')) patch.note = optional(patch.note, '备注')
      const parentId = Object.hasOwn(patch, 'parentId') ? patch.parentId : previous?.parentId
      if (typeof parentId === 'string') requireParent(data.plans, parentId, previous, '规划', null)
      if (previous && parentId !== previous.parentId && !patch.planGroup && personalPlans(data.plans).has(previous.id)) {
        patch.planGroup = 'personal'
      }
      const period = patch.periodKey
      if (period !== undefined && period !== null) {
        const horizon = patch.horizonType ?? previous?.horizonType ?? 'open'
        const key = string(period, '目标周期')
        const patterns = { month: /^\d{4}-(0[1-9]|1[0-2])$/, quarter: /^\d{4}-Q[1-4]$/, year: /^\d{4}$/ }
        if (horizon === 'open') patch.periodKey = null
        else if (horizon === 'custom') dateKey(key)
        else if (Object.hasOwn(patterns, String(horizon)) && !patterns[horizon as keyof typeof patterns].test(key)) throw new Error('目标周期格式无效')
      }
      const desired = patch.status
      if (desired === 'completed') patch.status = previous?.status ?? 'active'
      else if (previous && planDone(previous) && desired !== undefined) patch.status = previous.status
      if (!previous && !Object.hasOwn(patch, 'sortOrder')) {
        const targetParent = typeof parentId === 'string' ? parentId : null
        const group = patch.planGroup === 'personal' || targetParent && personalPlans(data.plans).has(targetParent) ? 'personal' : 'company'
        const period = patch.stage === 'later' || patch.stage === 'next' || p.themeStage === 'later' ? 'later' : 'now'
        const leading = nextLeadingOrder(planColumn(data.plans, period, group).filter(row => row.parentId === targetParent))
        if (leading !== undefined) patch.sortOrder = Math.max(-2147483648, leading)
        if (!patch.stage && p.themeStage === 'later') {
          const base = { parentId: targetParent, sortOrder: patch.sortOrder ?? null, updatedAt: now }
          patch.nowPlacement = { ...base, active: false }
          patch.laterPlacement = { ...base, active: true }
          patch.contentAt = now
        }
      }
      const item = save(data.plans, patch, plan, now)
      if (previous && (previous.stage !== item.stage || previous.parentId !== item.parentId)) {
        const contentChanged = Object.keys(patch).some(key =>
          key !== 'parentId' && key !== 'stage' && (key !== 'planGroup' || Object.hasOwn(p, key)) &&
          canonical(item[key]) !== canonical(previous[key]))
        item.contentAt = contentChanged ? item.updatedAt : planContentTime(previous)
        item.movedAt = item.updatedAt
      }
      if (desired === 'completed' && !planDone(item)) setPlanDone(docs, item.id, true, now, service.zone, item.updatedAt)
      else if (typeof desired === 'string' && desired !== 'completed' && planDone(item)) {
        setPlanDone(docs, item.id, false, now, service.zone, item.updatedAt)
        item.status = desired as typeof item.status
      }
      return item
    }),
    togglePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), item = active(docs.todos.plans, id(p))
      return setPlanDone(docs, item.id, typeof p.done === 'boolean' ? p.done : !planDone(item), now, service.zone)
    }),
    deletePlan: (value: unknown) => service.change((docs, settings, now) => {
      const plans = docs.todos.plans
      const root = active(plans, id(args(value)))
      if ((settings.tasksFolded || service.lifeOnly) && hiddenIds(docs.todos, service.lifeOnly).plans.has(root.id)) return
      if (args(value).preserveChildren === true) {
        promotePlanChildren(plans, root, now)
        remove(root, now)
        return
      }
      if (settings.tasksFolded) {
        // Hidden branches are absent from the renderer's normal reparenting pass.
        const personal = personalPlans(plans)
        for (const child of plans) if (isChild(child, root) && personal.has(child.id)) {
          child.parentId = root.parentId
          child.updatedAt = monotonicTs(now, effectiveTs(child))
        }
      }
      removeBranch(plans, root.id, now)
    }),
    reorder: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const kind = enumOf('todo', 'plan', 'habit', 'topic')(p.kind)
      const uniqueIds = [...new Set(stringArray(p.ids))]
      if (!uniqueIds.length) return []
      if (kind === 'topic') {
        const byId = new Map(docs.journals.reflectionTopics.filter(live).map(row => [row.id, row]))
        uniqueIds.forEach((itemId, index) => {
          const row = byId.get(itemId)
          if (!row || row.order === index) return
          row.order = index
          row.updatedAt = monotonicTs(now, effectiveTs(row))
        })
        return uniqueIds
      }
      if (kind === 'todo') {
        const byId = new Map(docs.todos.todos.filter(live).map(row => [row.id, row]))
        uniqueIds.forEach((itemId, index) => {
          const row = byId.get(itemId)
          if (!row || row.sortOrder === index) return
          row.sortOrder = index
          row.updatedAt = monotonicTs(now, todoEffectiveTs(row))
        })
        return uniqueIds
      }
      if (kind === 'plan') {
        const byId = new Map(docs.todos.plans.filter(live).map(row => [row.id, row]))
        uniqueIds.forEach((itemId, index) => {
          const row = byId.get(itemId)
          if (!row || row.sortOrder === index) return
          row.contentAt = planContentTime(row)
          row.sortOrder = index
          row.updatedAt = monotonicTs(now, effectiveTs(row))
          row.movedAt = row.updatedAt
        })
        return uniqueIds
      }
      const byId = new Map(docs.todos.habits.filter(live).map(row => [row.id, row]))
      uniqueIds.forEach((itemId, index) => {
        const row = byId.get(itemId)
        if (!row || row.sortOrder === index) return
        row.sortOrder = index
        row.updatedAt = monotonicTs(now, effectiveTs(row))
      })
      return uniqueIds
    }),
    sendPlan: (value: unknown) => service.change((docs, _settings, now) => sendPlanToTodayTodo(docs.todos, id(args(value)), now, service.zone, service.zone)),
    saveFocus: (value: unknown) => service.change((docs, settings, now) => {
      if (settings.tasksFolded) throw Error('此视图不可编辑')
      const previous = docs.todos.stageFocus
      const p = args(value)
      const patch = fields(p, ['guardrails'])
      if (Array.isArray(patch.guardrails)) {
        const incoming = patch.guardrails.map(line => normalizeText(string(line, '原则')))
        patch.guardrails = settings.lifeOnly
          ? [...previous.guardrails.filter(line => !line.startsWith('later:') && !line.startsWith('next:')),
            ...incoming.filter(line => line.startsWith('later:') || line.startsWith('next:'))]
          : incoming
      }
      docs.todos.stageFocus = stageFocus({ ...previous, ...patch, text: normalizeText(string(p.text)), updatedAt: monotonicTs(now, previous.updatedAt) })
    }),
    saveThought: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), existing = typeof p.id === 'string' ? active(docs.thoughts.thoughts, p.id) : undefined
      const patch = fields(p, ['id', 'content', 'pinned'])
      if (Object.hasOwn(patch, 'content')) patch.content = optional(patch.content, '正文')
      const saved = save(docs.thoughts.thoughts, { ...patch, title: required(p.title ?? existing?.title, '主题标题') }, thought, now)
      const today = dayKey(now, service.zone)
      saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary)
      return saved
    }),
    deleteThought: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.thoughts.thoughts, id(args(value))), now)),
    saveJournal: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), entries = docs.journals.entries
      const byId = typeof p.id === 'string' ? active(entries, p.id) : undefined
      const date = dateKey(p.dateKey ?? byId?.dateKey ?? dayKey(now, service.zone))
      const existing = byId ?? (p.upsertByDate === true ? entries.find(entry => live(entry) && entry.topicId === null && entry.dateKey === date) : undefined)
      const content = normalizeText(string(p.content ?? existing?.content ?? ''))
      const patch = fields(p, ['title', 'mood', 'energyLevel', 'tomorrowOneThing'])
      if (Object.hasOwn(patch, 'title')) patch.title = optional(patch.title, '标题')
      const saved = save(entries, { ...patch, id: existing?.id, content, dateKey: date }, value => {
        const entry = journal(value)
        if (!entry.content.trim() && !entry.title.trim() && !entry.mood && entry.energyLevel === null && !entry.tomorrowOneThing.trim()) {
          throw new Error('请填写至少一项日记内容')
        }
        return entry
      }, now)
      if (saved.tomorrowOneThing.trim()) awardPointRule(docs.rewards, 'tomorrowPlan', pointSourceKey.tomorrowPlan(date), date, now, '做出明天计划', saved.tomorrowOneThing)
      return saved
    }),
    deleteJournal: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.journals.entries, id(args(value))), now)),
    saveReflectionTopic: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), topics = docs.journals.reflectionTopics
      const previous = typeof p.id === 'string' ? active(topics, p.id) : undefined
      const patch = fields(p, ['id', 'prompt', 'points', 'order', 'archived'])
      if (Object.hasOwn(patch, 'prompt')) patch.prompt = normalizeText(string(patch.prompt, '提示'))
      if (!previous && patch.order === undefined) patch.order = Math.max(-1, ...topics.filter(live).map(topic => topic.order)) + 1
      return save(topics, { ...patch, name: required(p.name ?? previous?.name, '主题名称') }, reflectionTopic, now)
    }),
    deleteReflectionTopic: (value: unknown) => service.change((docs, _settings, now) =>
      remove(active(docs.journals.reflectionTopics, id(args(value))), now)),
    saveReflectionEntry: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), topic = active(docs.journals.reflectionTopics, string(p.topicId, '主题 ID'))
      return saveReflection(docs, topic, dateKey(p.dateKey), normalizeText(string(p.content, '正文')), now)
    }),
    markReflectionDone: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), topic = active(docs.journals.reflectionTopics, string(p.topicId, '主题 ID')), date = dateKey(p.dateKey)
      const existing = docs.journals.entries.find(row => live(row) && row.dateKey === date && row.topicId === topic.id)
      return existing?.content.trim() ? existing : saveReflection(docs, topic, date, '今日已复盘', now)
    }),
    saveDailyCheckin: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      const date = dateKey(p.dateKey ?? dayKey(now, service.zone))
      const patch: DailyCheckinPatch = {}
      if (Object.hasOwn(p, 'breathSeverity')) {
        if (p.breathSeverity === null) patch.breathSeverity = null
        else {
          const level = integer(p.breathSeverity, '口气严重程度')
          if (level < 0 || level > 4) throw new Error('口气严重程度需在 0 至 4 之间')
          patch.breathSeverity = level
        }
      }
      if (Object.hasOwn(p, 'aerobicMinutes')) {
        if (p.aerobicMinutes === null) patch.aerobicMinutes = null
        else {
          const mins = integer(p.aerobicMinutes, '有氧分钟')
          if (mins < 0 || mins > 1440) throw new Error('有氧分钟需在 0 至 1440 之间')
          patch.aerobicMinutes = mins
        }
      }
      if (Object.hasOwn(p, 'anaerobicMinutes')) {
        if (p.anaerobicMinutes === null) patch.anaerobicMinutes = null
        else {
          const mins = integer(p.anaerobicMinutes, '无氧分钟')
          if (mins < 0 || mins > 1440) throw new Error('无氧分钟需在 0 至 1440 之间')
          patch.anaerobicMinutes = mins
        }
      }
      if (Object.hasOwn(p, 'exerciseItems')) {
        patch.exerciseItems = normalizeText(string(p.exerciseItems, '运动项目')).trim()
      }
      if (Object.hasOwn(p, 'strengthDone')) {
        if (p.strengthDone === null) patch.strengthDone = null
        else patch.strengthDone = boolean(p.strengthDone, '力量训练')
      }
      if (p.complete === true) patch.complete = true
      if (Array.isArray(p.entries)) {
        for (const raw of p.entries) {
          const item = args(raw)
          const topic = active(docs.journals.reflectionTopics, string(item.topicId, '主题 ID'))
          saveReflection(docs, topic, date, normalizeText(string(item.content, '正文')), now)
        }
      }
      const saved = saveDailyCheckin(docs, date, patch, now)
      if (saved.completedAt !== null) {
        settleDailyReflectionPoints(docs, date, now)
      }
      const totalExerciseMinutes = (saved.aerobicMinutes ?? 0) + (saved.anaerobicMinutes ?? 0)
      const currentGoal = effectiveFitnessGoal(docs.rewards)
      if (!currentGoal.weeklyRewardEnabled && (totalExerciseMinutes > 0 || (saved.anaerobicMinutes ?? 0) > 0)) {
        awardDailyExercisePoints(docs.rewards, date, totalExerciseMinutes, saved.anaerobicMinutes ?? 0, currentGoal, now)
      }
      settleFitnessWeeks(docs, settings, now, service.zone)
      if (saved.completedAt !== null && date === dayKey(now, service.zone)) {
        settings.reflectionRemindedOn = date
        settings.reflectionSnoozeDate = null
        settings.reflectionSnoozeUntil = null
      }
      return saved
    }),
    saveDailyThought: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const date = p.dateKey === undefined ? dayKey(now, service.zone) : dateKey(p.dateKey)
      const answer = enumOf(...dailyThoughtAnswers)(p.answer ?? 'draft', '每日思考回答')
      const title = p.question === undefined
        ? (todayThoughtProgress(docs, date, service.zone).summary || DAILY_THOUGHT_DEFAULT_TITLE)
        : required(p.question, '思考内容')
      return saveDailyThought(docs, date, answer, now, title)
    }),
    snoozeReflection: (value?: unknown) => {
      const p = args(value)
      const minutes = p.minutes === undefined ? 30 : integer(p.minutes, '延后分钟')
      return service.snoozeReflection(minutes)
    },
    activeStopScrolling: (value?: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const day = p.dateKey === undefined ? dayKey(now, service.zone) : dateKey(p.dateKey)
      awardPointRule(docs.rewards, 'activeStopScrolling', pointSourceKey.activeStopScrolling(day), day, now, '主动结束刷屏')
    }),
    focusReturn: (value?: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const day = p.dateKey === undefined ? dayKey(now, service.zone) : dateKey(p.dateKey)
      awardPointRule(docs.rewards, 'focusReturn', pointSourceKey.focusReturn(day), day, now, '分心后回到任务')
    }),
    saveRule: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const patch = fields(p, ['id', 'name', 'points', 'triggerKind', 'enabled', 'dailyLimit', 'iconKey', 'todoScope',
        'categoryId', 'planId', 'keyword', 'habitId', 'planScope', 'usageMetric', 'maxUnlocks', 'maxScreenMinutes', 'tierGroup'])
      if (Object.hasOwn(patch, 'name')) patch.name = required(patch.name, '规则名称')
      if (Object.hasOwn(patch, 'keyword')) patch.keyword = optional(patch.keyword, '关键词')
      const rule = save(docs.rewards.rules, patch, rewardRule, now)
      required(rule.name, '规则名称')
      if (rule.points === 0) throw new Error('积分不能为 0')
      return rule
    }),
    savePointsRules: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const previous = ensurePointsRules(docs.rewards)
      const ruleKeys = ['reflection', 'dailyThought', 'sedentaryRecovery', 'activeStopScrolling', 'focusReturn', 'procrastinationStart5m', 'tomorrowPlan'] as const
      const next = pointsRules({
        ...Object.fromEntries(ruleKeys.map(key => [key,
          typeof p[key] === 'object' && p[key] !== null
            ? { ...(previous[key] as Record<string, unknown>), ...(p[key] as Record<string, unknown>) }
            : previous[key]])),
        updatedAt: monotonicTs(now, previous.updatedAt ?? 0),
      }, '积分规则')
      docs.rewards.pointsRules = next
      return next
    }),
    ensurePointsRules: () => service.change((docs) => ensurePointsRules(docs.rewards)),
    deleteRule: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.rewards.rules, id(args(value))), now)),
    saveReward: (value: unknown) => service.change((docs, _settings, now) => {
      upsertRewardCatalog(docs.rewards, now)
      const patch = fields(args(value), ['id', 'name', 'cost', 'note', 'iconKey', 'enabled', 'globalUnlock', 'durationMinutes', 'oneOff', 'content'])
      if (Object.hasOwn(patch, 'name')) patch.name = required(patch.name, '奖励名称')
      if (Object.hasOwn(patch, 'note')) patch.note = optional(patch.note, '备注')
      const reward = save(docs.rewards.rewards, patch, rewardItem, now)
      required(reward.name, '奖励名称')
      if (reward.cost <= 0) throw new Error('兑换积分必须大于 0')
      return reward
    }),
    ensureRewardCatalog: () => service.change((docs, _settings, now) => {
      upsertRewardCatalog(docs.rewards, now)
      return docs.rewards.rewards
    }),
    deleteReward: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.rewards.rewards, id(args(value))), now)),
    adjustPoints: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const points = integer(p.points, '分值')
      if (points === 0) throw new Error('积分不能为 0')
      return awardPoints(docs.rewards, points, required(p.title, '记分事由'), null, dayKey(now, service.zone), now)
    }),
    earn: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const sourceKey = p.sourceKey === undefined || p.sourceKey === null ? undefined : string(p.sourceKey, 'sourceKey')
      return manualEarn(docs.rewards, id(p), dayKey(now, service.zone), now, sourceKey)
    }),
    redeem: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const rewardId = id(p)
      const item = docs.rewards.rewards.find(row => row.id === rewardId && live(row))
      const redemptionId = p.redemptionId === undefined || p.redemptionId === null ? undefined : string(p.redemptionId, 'redemptionId')
      const sourceKey = catalogRewardSourceKey(rewardId, redemptionId?.trim() || String(now))
      const alreadyRedeemed = docs.rewards.ledger.some(row => row.revokedAt === null && row.sourceKey === sourceKey)
      const startedAt = Math.max(now, docs.focus.settings.peaceUntil)
      const result = redeem(docs.rewards, rewardId, dayKey(now, service.zone), now, { redemptionId, startedAt })
      if (item?.globalUnlock && item.durationMinutes > 0 && !alreadyRedeemed) {
        const duration = rewardDurationMinutes(item.durationMinutes, true)
        docs.focus.settings = focusSettings({
          ...docs.focus.settings,
          peaceUntil: Math.max(docs.focus.settings.peaceUntil, startedAt + duration * 60_000),
          updatedAt: Math.max(now, docs.focus.settings.updatedAt + 1),
        })
      }
      return result
    }),
    redeemCustom: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const content = required(p.content, '奖励内容')
      const cost = integer(p.cost, '消耗积分')
      const globalUnlock = p.globalUnlock === undefined ? false : boolean(p.globalUnlock, '全局解除')
      const durationMinutes = p.durationMinutes === undefined ? 0 : integer(p.durationMinutes, '时长')
      const day = dayKey(now, service.zone)
      const redemptionIdValue = p.redemptionId ?? p.idempotencyKey
      const redemptionId = redemptionIdValue === undefined || redemptionIdValue === null ? undefined : string(redemptionIdValue, 'redemptionId')
      const sourceKey = customRewardSourceKey(content, day)
      const alreadyRedeemed = docs.rewards.ledger.some(row => row.revokedAt === null &&
        (row.sourceKey === sourceKey || (row.sourceKey?.startsWith(`custom-reward:${day}:`) && row.title === content.trim())))
      const startedAt = Math.max(now, docs.focus.settings.peaceUntil)
      const result = redeemCustom(docs.rewards, content, cost, globalUnlock, durationMinutes, day, now, { redemptionId, startedAt })
      if (globalUnlock && durationMinutes > 0 && !alreadyRedeemed) {
        const duration = rewardDurationMinutes(durationMinutes, true)
        docs.focus.settings = focusSettings({
          ...docs.focus.settings,
          peaceUntil: Math.max(docs.focus.settings.peaceUntil, startedAt + duration * 60_000),
          updatedAt: Math.max(now, docs.focus.settings.updatedAt + 1),
        })
      }
      return result
    }),
    revoke: (value: unknown) => service.change((docs, settings, now) => {
      const targetId = id(args(value))
      rememberRevokedPointSource(settings, docs.rewards.ledger.find(row => row.id === targetId))
      revoke(docs.rewards, row => row.id === targetId, now)
    }),
    saveMealReward: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const prev = effectiveMealReward(docs.rewards)
      const enabled = Object.hasOwn(p, 'enabled') ? boolean(p.enabled, '记录饮食自动加分开关') : prev.enabled
      const rawPoints = Object.hasOwn(p, 'points') ? integer(p.points, '每次加分') : prev.points
      if (rawPoints < 0 || rawPoints > 1000) throw new Error('每次加分需为 0 至 1000 之间的整数')
      if (enabled && rawPoints < 1) throw new Error('开启自动加分时分值需至少为 1')
      if (docs.rewards.mealReward && enabled === prev.enabled && rawPoints === prev.points) return docs.rewards.mealReward
      const next = mealReward({ enabled, points: rawPoints, updatedAt: monotonicTs(now, prev.updatedAt) })
      docs.rewards.mealReward = next
      return next
    }),
    saveFitnessGoal: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      // Settle any finished historical weeks eligible under the prior goal before bumping version.
      settleFitnessWeeks(docs, settings, now, service.zone)
      const prev = effectiveFitnessGoal(docs.rewards)
      const exerciseType = Object.hasOwn(p, 'exerciseType')
        ? enumOf(...exerciseTypes)(p.exerciseType, '运动类型')
        : prev.exerciseType
      const weeklyAerobicMinutes = Object.hasOwn(p, 'weeklyAerobicMinutes')
        ? integer(p.weeklyAerobicMinutes, '每周有氧目标')
        : prev.weeklyAerobicMinutes
      const weeklyStrengthSessions = Object.hasOwn(p, 'weeklyStrengthSessions')
        ? integer(p.weeklyStrengthSessions, '每周力量目标')
        : prev.weeklyStrengthSessions
      const weeklyRewardEnabled = Object.hasOwn(p, 'weeklyRewardEnabled')
        ? boolean(p.weeklyRewardEnabled, '每周自动奖励开关')
        : prev.weeklyRewardEnabled
      const weeklyRewardPoints = Object.hasOwn(p, 'weeklyRewardPoints')
        ? integer(p.weeklyRewardPoints, '每周奖励分值')
        : prev.weeklyRewardPoints
      if (weeklyAerobicMinutes < 0 || weeklyAerobicMinutes > 10080) throw new Error('有氧目标需在 0 至 10080 分钟之间')
      if (weeklyStrengthSessions < 0 || weeklyStrengthSessions > 7) throw new Error('力量目标需在 0 至 7 次之间')
      if ((exerciseType === 'aerobic' || exerciseType === 'both') && weeklyAerobicMinutes < 1) {
        throw new Error('有氧目标需至少 1 分钟')
      }
      if ((exerciseType === 'strength' || exerciseType === 'both') && weeklyStrengthSessions < 1) {
        throw new Error('力量目标需至少 1 次')
      }
      if (weeklyRewardPoints < 0 || weeklyRewardPoints > 10000) throw new Error('每周奖励分值需在 0 至 10000 之间')
      if (weeklyRewardEnabled && weeklyRewardPoints < 1) throw new Error('开启每周奖励时分值需至少为 1')
      const rawAerobicIdeal = Object.hasOwn(p, 'weeklyAerobicIdealMinutes')
        ? integer(p.weeklyAerobicIdealMinutes, '有氧理想目标')
        : prev.weeklyAerobicIdealMinutes
      const rawStrengthIdeal = Object.hasOwn(p, 'weeklyStrengthIdealSessions')
        ? integer(p.weeklyStrengthIdealSessions, '力量理想目标')
        : prev.weeklyStrengthIdealSessions
      const weeklyAerobicIdealMinutes = Math.max(weeklyAerobicMinutes, Math.min(10080, rawAerobicIdeal))
      const weeklyStrengthIdealSessions = Math.max(weeklyStrengthSessions, Math.min(7, rawStrengthIdeal))
      const rawDailyTiers = Object.hasOwn(p, 'dailyTiers') ? p.dailyTiers : prev.dailyTiers
      let dailyTiers = prev.dailyTiers
      if (Object.hasOwn(p, 'dailyTiers')) {
        if (rawDailyTiers === null || rawDailyTiers === undefined) {
          dailyTiers = undefined
        } else if (Array.isArray(rawDailyTiers)) {
          const parsedTiers = rawDailyTiers.map((row, idx) => {
            const obj = args(row)
            const minutes = integer(obj.minutes, `梯度 #${idx + 1} 分钟`)
            const points = integer(obj.points, `梯度 #${idx + 1} 分值`)
            if (minutes < 1 || minutes > 1440) throw new Error('梯度分钟需在 1 至 1440 之间')
            if (points < 1 || points > 10000) throw new Error('梯度分值需在 1 至 10000 之间')
            return { minutes, points }
          })
          const normalized = normalizeExerciseTiers(parsedTiers)
          if (!normalized.length) throw new Error('至少保留一个运动梯度档位')
          dailyTiers = normalized
        } else {
          throw new Error('运动梯度格式无效')
        }
      }
      const dailyRateEnabled = Object.hasOwn(p, 'dailyRateEnabled') ? boolean(p.dailyRateEnabled, '每日运动开关') : prev.dailyRateEnabled
      const dailyUnitMinutes = Object.hasOwn(p, 'dailyUnitMinutes') ? integer(p.dailyUnitMinutes, '每日运动单位分钟') : prev.dailyUnitMinutes
      const dailyUnitPoints = Object.hasOwn(p, 'dailyUnitPoints') ? integer(p.dailyUnitPoints, '每日运动单位分值') : prev.dailyUnitPoints
      const anaerobicEnabled = Object.hasOwn(p, 'anaerobicEnabled') ? boolean(p.anaerobicEnabled, '无氧运动开关') : prev.anaerobicEnabled
      const anaerobicMinMinutes = Object.hasOwn(p, 'anaerobicMinMinutes') ? integer(p.anaerobicMinMinutes, '无氧运动门槛分钟') : prev.anaerobicMinMinutes
      const anaerobicPoints = Object.hasOwn(p, 'anaerobicPoints') ? integer(p.anaerobicPoints, '无氧运动分值') : prev.anaerobicPoints
      if (dailyUnitMinutes !== undefined && (dailyUnitMinutes < 1 || dailyUnitMinutes > 180)) throw new Error('每日运动分钟需在 1 至 180 之间')
      if (dailyUnitPoints !== undefined && (dailyUnitPoints < 0 || dailyUnitPoints > 1000)) throw new Error('每日运动分值需在 0 至 1000 之间')
      if (anaerobicMinMinutes !== undefined && (anaerobicMinMinutes < 1 || anaerobicMinMinutes > 300)) throw new Error('无氧门槛分钟需在 1 至 300 之间')
      if (anaerobicPoints !== undefined && (anaerobicPoints < 0 || anaerobicPoints > 1000)) throw new Error('无氧分值需在 0 至 1000 之间')
      const currentWeek = isoWeekKey(dayKey(now, service.zone))
      const rewardStartWeek = prev.rewardStartWeek ?? (weeklyRewardEnabled ? currentWeek : null)
      const changed = exerciseType !== prev.exerciseType
        || weeklyAerobicMinutes !== prev.weeklyAerobicMinutes
        || weeklyStrengthSessions !== prev.weeklyStrengthSessions
        || weeklyAerobicIdealMinutes !== prev.weeklyAerobicIdealMinutes
        || weeklyStrengthIdealSessions !== prev.weeklyStrengthIdealSessions
        || weeklyRewardEnabled !== prev.weeklyRewardEnabled
        || weeklyRewardPoints !== prev.weeklyRewardPoints
        || rewardStartWeek !== prev.rewardStartWeek
        || canonical(dailyTiers ?? null) !== canonical(prev.dailyTiers ?? null)
        || dailyRateEnabled !== prev.dailyRateEnabled
        || dailyUnitMinutes !== prev.dailyUnitMinutes
        || dailyUnitPoints !== prev.dailyUnitPoints
        || anaerobicEnabled !== prev.anaerobicEnabled
        || anaerobicMinMinutes !== prev.anaerobicMinMinutes
        || anaerobicPoints !== prev.anaerobicPoints
      if (docs.rewards.fitnessGoal && !changed) return docs.rewards.fitnessGoal
      const next = fitnessGoal({
        version: docs.rewards.fitnessGoal ? prev.version + 1 : 1,
        exerciseType,
        weeklyAerobicMinutes,
        weeklyStrengthSessions,
        weeklyAerobicIdealMinutes,
        weeklyStrengthIdealSessions,
        weeklyRewardEnabled,
        weeklyRewardPoints,
        rewardStartWeek,
        updatedAt: monotonicTs(now, prev.updatedAt),
        ...(dailyTiers ? { dailyTiers } : {}),
        ...(dailyRateEnabled !== undefined ? { dailyRateEnabled } : {}),
        ...(dailyUnitMinutes !== undefined ? { dailyUnitMinutes } : {}),
        ...(dailyUnitPoints !== undefined ? { dailyUnitPoints } : {}),
        ...(anaerobicEnabled !== undefined ? { anaerobicEnabled } : {}),
        ...(anaerobicMinMinutes !== undefined ? { anaerobicMinMinutes } : {}),
        ...(anaerobicPoints !== undefined ? { anaerobicPoints } : {}),
      })
      docs.rewards.fitnessGoal = next
      return next
    }),
    configure: (value: unknown) => {
      const p = args(value)
      return service.configure(fields(p, ['showDone', 'tasksFolded', 'lifeOnly', 'reflectionReminderTime']) as Partial<Settings>)
    },
    sync: () => service.syncNow(),
  } satisfies DesktopPluginMain['rpc']
}
