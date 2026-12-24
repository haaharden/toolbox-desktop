import { randomUUID } from 'node:crypto'
import { hiddenIds, personalPlans } from '../contracts/visibility'
import { planColumn } from '../contracts/planMoves'
import { addDays, dayKey, defaultPlanReminder, isoWeekKey, nextOccurrence, onLocalDay, scheduledTodoDay } from '../dates'
import { effectiveHabitSection, live, plan, planDone, todo } from '../model'
import type { Documents, Habit, Plan, Todo } from '../model'
import { award, revokeSource, revokeTodo } from './rewards'
import { effectiveTs, monotonicTs, todoEffectiveTs } from './timestamps'

export function active<T extends { id: string; deletedAt: number | null }>(items: T[], id: string) {
  const item = items.find(value => value.id === id && live(value))
  if (!item) throw new Error('记录不存在或已删除')
  return item
}

export function toggleTodo(docs: Documents, id: string, now: number, zone: string, permanent = false) {
  const values = docs.todos.todos.filter(live)
  const task = active(values, id)
  const day = dayKey(now, zone)
  const stamps = new Map<Todo, number>()
  const markTodo = (value: Todo, done: boolean) => {
    // Completing the last subtask can reset it in the same transaction if its parent repeats.
    const updatedAt = stamps.get(value) ?? monotonicTs(now, todoEffectiveTs(value))
    if (!value.done && !stamps.has(value) && (done || value.id === id || value.reminder?.nextAt !== null && !!value.reminder)) {
      docs.todos.completions.push({id:value.id+':'+updatedAt,todoId:value.id,text:value.text,time:now,zone,revision:updatedAt,revokedAt:null})
    }
    stamps.set(value, updatedAt)
    Object.assign(value, { done, doneAt: done ? updatedAt : null, updatedAt })
  }
  const complete = (value: Todo) => {
    if (!value.done) award(docs.rewards, 'todo', value, day, now)
    markTodo(value, true)
  }
  const reopen = (value: Todo) => {
    const event = docs.todos.completions.filter(e=>e.todoId===value.id && e.revokedAt===null).sort((a,b)=>b.revision-a.revision)[0]
    if (event) event.revokedAt=now
    revokeTodo(docs.rewards, value.id, now)
    markTodo(value, false)
  }
  const finish = (value: Todo, stop: boolean) => {
    const children = values.filter(child => child.parentId === value.id)
    const reminder = value.reminder
    const pivot = Math.max(now, reminder?.lastFiredAt ?? reminder?.nextAt ?? 0)
    const next = !stop && reminder && reminder.repeat.kind !== 'none' ? nextOccurrence(reminder, pivot) : null
    if (next !== null && reminder) {
      award(docs.rewards, 'todo', value, day, now)
      const { planScope, planTarget } = value
      if (planScope === 'day' || planScope === null) {
        value.planScope = 'day'
        value.planTarget = dayKey(next, zone)
      }
      value.reminder = { ...reminder, nextAt: next, lastFiredAt: null }
      markTodo(value, false)
      for (const child of children) {
        if (child.reminder) continue
        if (!child.done) award(docs.rewards, 'todo', child, day, now)
        markTodo(child, false)
        if (child.planScope === planScope && child.planTarget === planTarget) {
          child.planScope = value.planScope
          child.planTarget = value.planTarget
        }
      }
    } else {
      if (stop && reminder && reminder.repeat.kind !== 'none') {
        value.reminder = { ...reminder, nextAt: null, repeat: { ...reminder.repeat, kind: 'none' } }
      }
      complete(value)
      for (const child of children) if (!child.done) complete(child)
    }
  }

  const parent = values.find(value => value.id === task.parentId)
  if (task.done && !permanent) {
    reopen(task)
    if (parent?.done) reopen(parent)
    return task
  }
  finish(task, permanent)
  if (task.done && parent && !parent.done && values.every(value => value.parentId !== parent.id || value.done)) finish(parent, false)
  return task
}

export function setPlanDone(docs: Documents, id: string, done: boolean, now: number, zone: string, savedAt?: number) {
  const personal = personalPlans(docs.todos.plans)
  const values = docs.todos.plans.filter(row => live(row) && personal.has(row.id) === personal.has(id))
  const item = active(values, id)
  const stage = !item.stage || item.stage === 'now' ? 'now' : 'later'
  const column = planColumn(docs.todos.plans, stage, personal.has(id) ? 'personal' : 'company')
  const parents = new Map(column.map(row => [row.id, row.parentId]))
  const parentOf = (row: Plan) => parents.has(row.id) ? parents.get(row.id) : row.parentId
  const day = dayKey(now, zone)
  const markPlan = (value: Plan, done: boolean) => {
    const updatedAt = value === item && savedAt !== undefined ? savedAt : monotonicTs(now, effectiveTs(value))
    Object.assign(value, { done, doneAt: done ? updatedAt : null, status: done ? 'completed' : 'active', updatedAt })
  }
  const complete = (value: Plan) => {
    if (!planDone(value)) award(docs.rewards, 'plan', value, day, now)
    markPlan(value, true)
  }
  const reopen = (value: Plan) => {
    revokeSource(docs.rewards, 'plan', value.id, day, now)
    markPlan(value, false)
  }
  const byId = new Map(values.map(value => [value.id, value]))
  const completeTree = (root: Plan) => {
    complete(root)
    for (const child of values) if (parentOf(child) === root.id && !planDone(child)) completeTree(child)
  }
  if (done) {
    completeTree(item)
    let ancestor = byId.get(parentOf(item) ?? '')
    while (ancestor && !planDone(ancestor) && values.every(value => parentOf(value) !== ancestor!.id || planDone(value))) {
      complete(ancestor)
      ancestor = byId.get(parentOf(ancestor) ?? '')
    }
  } else {
    reopen(item)
    let ancestor = byId.get(parentOf(item) ?? '')
    while (ancestor && planDone(ancestor)) {
      reopen(ancestor)
      ancestor = byId.get(parentOf(ancestor) ?? '')
    }
  }
  return item
}

export function sendPlanToTodayTodo(data: Documents['todos'], id: string, now: number, zone: string, reminderZone: string) {
  const item = active(data.plans, id)
  const today = dayKey(now, zone)
  const reminder = defaultPlanReminder(reminderZone, now)
  const title = item.title.trim()
  if (!title) throw new Error('规划标题为空')
  // Matching titles must not move a regular task into a private branch or reveal a hidden match.
  const hidden = hiddenIds(data)
  const personal = hidden.plans.has(id)
  const existing = data.todos.find(value => {
    if (!live(value) || value.done || hidden.todos.has(value.id) !== personal || value.text.trim().toLowerCase() !== title.toLowerCase()) return false
    const scheduled = scheduledTodoDay(value, zone)
    return scheduled !== null && scheduled <= today
  })
  if (existing) {
    if (existing.planId === null) {
      existing.planId = item.id
      existing.updatedAt = monotonicTs(now, todoEffectiveTs(existing))
    }
    const reminderSummary = existing.reminder?.time ? `提醒 ${existing.reminder.time}` : ''
    return { task: existing, reused: true, alreadyExists: true, reminderSummary }
  }
  const ordered = data.todos
    .filter(value => live(value) && !value.done && value.parentId === null && value.sortOrder !== undefined)
    .map(value => value.sortOrder!)
  const task = todo({
    id: randomUUID(), text: title, createdAt: now, planScope: 'day', planTarget: today, planId: item.id, reminder,
    ...(ordered.length ? { sortOrder: Math.min(...ordered) - 1 } : {}),
  })
  data.todos.unshift(task)
  const reminderSummary = task.reminder?.time ? `提醒 ${task.reminder.time}` : ''
  return { task, reused: false, alreadyExists: false, reminderSummary }
}

const restoredLaterPlanTitles = new Set(['勃勃的项目', 'lx 的课程', 'RB'])
export function ensureNamedPlansLater(docs: Documents, now: number) {
  let changed = 0
  for (const item of docs.todos.plans) {
    if (!live(item) || !restoredLaterPlanTitles.has(item.title.trim()) || planDone(item)) continue
    const root = item.parentId !== null || item.planGroup !== 'personal'
    if (item.stage === 'later' && !root) continue
    const updatedAt = monotonicTs(now, effectiveTs(item))
    item.stage = 'later'
    item.parentId = null
    item.planGroup = 'personal'
    item.updatedAt = updatedAt
    item.movedAt = updatedAt
    item.laterPlacement = {
      ...(item.laterPlacement ?? { parentId: null, sortOrder: item.sortOrder ?? null, active: true, updatedAt }),
      parentId: null,
      sortOrder: item.laterPlacement?.sortOrder ?? item.sortOrder ?? null,
      active: true,
      updatedAt,
    }
    changed++
  }
  return changed
}

export function postpone(data: Documents['todos'], ids: string[], now: number, zone: string) {
  const selected = new Set(ids)
  const today = dayKey(now, zone)
  for (const value of data.todos) {
    if (!selected.has(value.id) || !live(value) || value.done) continue
    value.planScope = 'day'
    value.planTarget = today
    value.updatedAt = monotonicTs(now, todoEffectiveTs(value))
    if (value.reminder) {
      value.reminder = onLocalDay(value.reminder, today, now, zone)
      if (!value.reminder) value.strongAlert = false
    }
  }
}

export function checkHabit(docs: Documents, id: string, day: string, now: number) {
  const value = active(docs.todos.habits, id)
  const stamp = monotonicTs(now, Math.max(effectiveTs(value), value.checkUpdatedAt[day] ?? 0))
  if (value.completedDates.includes(day)) {
    value.completedDates = value.completedDates.filter(key => key !== day)
    revokeSource(docs.rewards, 'habit', id, day, now)
  } else {
    value.completedDates = [...value.completedDates, day].sort()
    award(docs.rewards, 'habit', value, day, now)
  }
  value.checkUpdatedAt[day] = stamp
}

export function migrateLegacy(data: Documents['todos'], destination: 'plan' | 'backlog', now: number) {
  const legacy = data.todos.filter(value => live(value) && (value.planScope === 'week' || value.planScope === 'month'))
  if (destination === 'backlog') {
    for (const item of legacy) Object.assign(item, { planScope: 'backlog', planTarget: null,
      updatedAt: monotonicTs(now, todoEffectiveTs(item)) })
    return legacy.length
  }
  const ids = new Map(legacy.map(value => [value.id, randomUUID()]))
  for (const item of legacy) {
    const monthly = item.planScope === 'month' && item.planTarget !== null
    const weekly = item.planScope === 'week' && item.planTarget !== null
    const monday = weekly ? weekStart(item.planTarget!) : null
    data.plans.push(plan({ id: ids.get(item.id), title: item.text, createdAt: item.createdAt, updatedAt: now,
      parentId: (item.parentId && ids.get(item.parentId)) || null, done: item.done, doneAt: item.doneAt,
      rewardPoints: item.rewardPoints, status: item.done ? 'completed' : 'active', pinned: item.pinned, horizonType: monthly ? 'month' : monday ? 'custom' : 'open',
      periodKey: monthly ? item.planTarget : monday }))
    item.updatedAt = item.deletedAt = monotonicTs(now, todoEffectiveTs(item))
  }
  return legacy.length
}

function weekStart(key: string) {
  const match = /^(\d{4})-W(\d{2})$/.exec(key)
  if (!match) return null
  const jan4 = new Date(key.slice(0, 4) + '-01-04T00:00:00Z')
  const monday = new Date(jan4.getTime() + (7 * (Number(match[2]) - 1) - (jan4.getUTCDay() + 6) % 7) * 86_400_000)
  return monday.toISOString().slice(0, 10)
}

export function isMonthDayDue(monthDays: readonly number[], date: string) {
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return false
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const targets = monthDays.length > 0 ? monthDays : [1]
  return targets.some(day => day === d || (d === lastDay && (day === -1 || day > lastDay)))
}

export function habitMonthlyCompleted(value: Habit, date: string) {
  const prefix = date.slice(0, 7)
  return value.completedDates.some(day => day.slice(0, 7) === prefix)
}

export function habitDue(value: Habit, weekday: number) {
  return !value.archived && live(value) && (value.frequencyKind !== 'weekdays' || value.weekdays.length === 0 || value.weekdays.includes(weekday))
}

export function habitWeeklyCompleted(value: Habit, date: string) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  const weekStart = addDays(date, -((weekday + 6) % 7))
  const weekEnd = addDays(weekStart, 7)
  return new Set(value.completedDates.filter(day => day >= weekStart && day < weekEnd)).size
}

export function habitDueOn(value: Habit, date: string) {
  if (value.archived || !live(value)) return false
  if (value.scopeKey) {
    if (/^\d{4}-W\d{2}$/.test(value.scopeKey)) {
      if (isoWeekKey(date) !== value.scopeKey || habitWeeklyCompleted(value, date) > 0) return false
    } else if (/^\d{4}-\d{2}$/.test(value.scopeKey)) {
      if (date.slice(0, 7) !== value.scopeKey || habitMonthlyCompleted(value, date)) return false
    }
  }
  const sec = effectiveHabitSection(value)
  if (sec === 'week' && habitWeeklyCompleted(value, date) > 0) return false
  if (value.frequencyKind === 'monthly') return isMonthDayDue(value.monthDays, date) && !habitMonthlyCompleted(value, date)
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  if (!habitDue(value, weekday)) return false
  if (value.frequencyKind === 'weeklyCount') return habitWeeklyCompleted(value, date) < Math.max(1, value.weeklyTarget)
  return true
}
