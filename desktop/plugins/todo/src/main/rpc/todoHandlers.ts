import { parseQuickCapture } from '../../capture'
import { todayThoughtProgress } from '../../contracts/dailyThought'
import { hiddenIds } from '../../contracts/visibility'
import { ideaTask } from '../../domain/thoughtHistory'
import { addDays, dayKey, isCarryoverTodo, isClockTime, nextOccurrence, wallParts, wallToEpoch } from '../../dates'
import { boolean, category, enumOf, habit, live, memo, plan, reminder, string, thought, thoughtIdea, todo } from '../../model'
import type { Documents, Extensions, Todo } from '../../model'
import { canonical } from '../merge'
import { saveDailyThought } from '../reflections'
import type { TodoPort } from '../servicePorts'
import { beginStartFive, finishStartFive, settleExpiredStartFive } from '../startFive'
import { active, checkHabit, migrateLegacy, postpone, toggleTodo } from '../state'
import { categoryEffectiveTs, memoEffectiveTs, monotonicTs, todoEffectiveTs } from '../timestamps'
import {
  args,
  changeThinking,
  checkRevision,
  dateKey,
  fields,
  id,
  isChild,
  nextLeadingOrder,
  normalizeText,
  remove,
  removeBranch,
  requireParent,
  required,
  save,
  stringArray,
} from './helpers'

const todoPatchFields = ['hideable', 'text', 'categoryId', 'planId', 'strongAlert', 'pinned', 'planScope', 'planTarget',
  'reminder', 'priority', 'energy', 'timeSlot', 'nextStep', 'focusOrder', 'bucket', 'rewardPoints']

function archiveMemo(docs: Documents, memoId: string, archived: boolean, now: number) {
  const row = active(docs.todos.memos, memoId)
  if (row.archived !== archived) {
    row.contentAt ??= row.updatedAt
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

function removeTodoBranch(items: Todo[], todoId: string, now: number) {
  removeBranch(items, todoId, now, todoEffectiveTs)
}

export function saveTask(service: Pick<TodoPort, 'zone' | 'lifeOnly'>, docs: Documents, p: Extensions, now: number) {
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
      const base = reminder({
        ...previous?.reminder,
        date: dateKey(r.date),
        time: string(r.time),
        timeZone: r.timeZone ?? service.zone,
        repeat: { ...previous?.reminder?.repeat, ...fields(repeat, ['kind', 'interval', 'weekdays']) },
      })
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

export function todoHandlers(service: TodoPort) {
  return {
    saveTodo: (value: unknown) => service.change((docs, _settings, now) => saveTask(service, docs, args(value), now)),
    thoughtIdeaToTodo: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value), topic = active(docs.thoughts.thoughts, string(p.thoughtId, '主题 ID'))
      const idea = active(topic.ideas, id(p))
      checkRevision(idea, p.expected)
      const link = ideaTask(topic.id, idea.id)
      const existing = docs.todos.todos.find(row => row.id === link.id)
      if (existing && live(existing)) return existing
      if (existing || link.external) throw new Error('关联待办已删除或尚未同步')
      const task = saveTask(service, docs, { text: idea.content, hideable: true }, now)
      task.id = link.id
      return task
    }),
    saveMemo: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value)
      const saved = save(docs.todos.memos, { ...fields(p, ['id']), content: required(p.content, '收集内容'), contentAt: null }, memo, now, memoEffectiveTs)
      const today = dayKey(now, service.zone)
      saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary, service.zone)
      return saved
    }),
    archiveMemo: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value)
      const archived = p.archived === undefined || boolean(p.archived)
      const row = archiveMemo(docs, id(p), archived, now)
      if (archived) {
        const today = dayKey(now, service.zone)
        saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary, service.zone)
      }
      return row
    }),
    deleteMemo: (value: unknown) => changeThinking(service, (docs, now) => remove(active(docs.todos.memos, id(args(value))), now, memoEffectiveTs)),
    triageMemo: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value), row = active(docs.todos.memos, id(p)), patch = args(p.payload)
      if (row.archived) throw new Error('收集项已归档')
      checkRevision(row, p.expected)
      const target = enumOf('todo', 'radar', 'plan', 'thought')(p.target)
      const today = dayKey(now, service.zone)
      const capture = parseQuickCapture(row.content, today)
      let result
      if (target === 'todo' || target === 'radar') {
        const date = patch.date ?? capture.date ?? today
        const time = patch.time ?? capture.time
        result = saveTask(service, docs, {
          text: capture.text || row.content,
          ...(capture.priority === undefined ? {} : { priority: capture.priority }),
          ...(capture.energy === undefined ? {} : { energy: capture.energy }),
          ...(patch.date !== undefined || capture.date ? { planScope: 'day', planTarget: date } : {}),
          ...(time !== undefined ? { reminder: { date, time } } : {}),
          ...fields(patch, [...todoPatchFields, 'parentId']),
          ...(target === 'radar' ? { bucket: 'radar' } : {}),
        }, now)
      } else if (target === 'plan') {
        if (typeof patch.parentId === 'string') requireParent(docs.todos.plans, patch.parentId, undefined, '规划', null)
        result = save(docs.todos.plans, {
          title: required(patch.title ?? row.content.split('\n')[0], '规划标题'),
          note: row.content,
          ...fields(patch, ['note', 'parentId', 'stage', 'weight', 'color', 'manualProgress', 'milestones', 'horizonType', 'periodKey', 'rewardPoints']),
        }, plan, now)
      } else {
        const topics = docs.thoughts.thoughts
        const source = row.id + ':' + row.updatedAt
        const topicId = 'topic:' + source
        if (patch.thoughtId !== undefined) {
          result = active(topics, string(patch.thoughtId, '主题 ID'))
        } else if (topics.some(t => t.id === topicId)) {
          result = active(topics, topicId)
        } else {
          result = thought({ id: topicId, title: required(patch.title ?? row.content.trim().split('\n')[0], '主题标题'),
            ...fields(patch, ['content', 'pinned']), createdAt: now })
          topics.unshift(result)
        }
        const ideaId = 'idea:' + source
        const previous = result.ideas.find(idea => idea.id === ideaId)
        if (previous && !live(previous)) throw new Error('该想法已删除，请先更新问题再转入')
        if (!previous) result.ideas.unshift(thoughtIdea({ id: ideaId, content: required(row.content, '想法'), createdAt: now }))
      }
      archiveMemo(docs, row.id, true, now)
      saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary, service.zone)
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
      const p = args(value), taskId = id(p), mode = enumOf('10m', '15m', '1h', 'tomorrow')(p.mode)
      const item = await service.change((docs, _settings, now) => {
        const task = active(docs.todos.todos, taskId)
        if (task.done) throw new Error('已完成的待办不能稍后提醒')
        const zone = task.reminder?.timeZone ?? service.zone
        const minutes = mode === '1h' ? 60 : mode === '10m' ? 10 : 15
        const later = mode === 'tomorrow' ? undefined : now + minutes * 60_000
        const wall = later === undefined
          ? { date: addDays(dayKey(now, zone), 1), time: task.reminder?.time ?? wallParts(now, zone).time }
          : wallParts(later, zone)
        const nextAt = later ?? wallToEpoch(wall.date, wall.time, zone)
        const previous = task.reminder
        task.reminder = previous && previous.repeat.kind !== 'none'
          ? { ...previous, nextAt, lastFiredAt: null }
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
          Object.assign(item, {
            planScope,
            planTarget,
            reminder: null,
            focusOrder: null,
            updatedAt: monotonicTs(now, todoEffectiveTs(item)),
          })
        }
      }
      settings.morningResetDate = today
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
      checkHabit(docs, id(p), dateKey(p.day ?? dayKey(now, service.zone)), now, service.zone)
    }),
  }
}
