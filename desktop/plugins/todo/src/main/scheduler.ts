import { addDays, nextOccurrence, wallToEpoch } from '../dates'
import { effectiveReflectionReminderTime, isDailyReflectionCompleted } from '../contracts/dailyCheckins'
import { live } from '../model'
import type { Documents, DueAlerts, Habit, Settings, Todo } from '../model'
import { habitDueOn } from './state'

type TodoData = Documents['todos']
const hour = 60 * 60_000

function todoReminderAt(todo: Todo) {
  return live(todo) && !todo.done ? todo.reminder?.nextAt : null
}

function habitReminderAt(date: string, zone: string, settings: Settings) {
  const times = new Map<string, number | null>()
  return (habit: Habit) => {
    const time = habit.reminderTime
    if (!time || !habitDueOn(habit, date) || settings.habitRemindedOn[habit.id] === date || habit.completedDates.includes(date)) return null
    if (!times.has(time)) times.set(time, wallToEpoch(date, time, zone))
    return times.get(time)!
  }
}

export function reflectionStatus(journals: Documents['journals'], date: string) {
  const topics = journals.reflectionTopics.filter(topic => live(topic) && !topic.archived)
  const todayEntries = journals.entries.filter(row => live(row) && row.dateKey === date)
  const complete = isDailyReflectionCompleted(journals, date)
  if (topics.length > 0) {
    const filledIds = new Set(
      todayEntries.filter(row => row.topicId !== null && row.content.trim().length > 0).map(row => row.topicId)
    )
    const filledCount = topics.filter(topic => filledIds.has(topic.id)).length
    const pendingCount = complete ? 0 : topics.length - filledCount
    return { complete, pendingCount, totalCount: topics.length }
  }
  return { complete, pendingCount: 0, totalCount: 0 }
}

function reflectionReminderAt(journals: Documents['journals'], settings: Settings, date: string, zone: string) {
  const time = effectiveReflectionReminderTime(journals)
  if (!time) return null
  const status = reflectionStatus(journals, date)
  if (status.complete) return null
  if (settings.reflectionSnoozeDate === date && settings.reflectionSnoozeUntil !== null) {
    return { at: settings.reflectionSnoozeUntil, date, time, pendingCount: status.pendingCount, totalCount: status.totalCount }
  }
  if (settings.reflectionRemindedOn === date) return null
  const at = wallToEpoch(date, time, zone)
  return at === null ? null : { at, date, time, pendingCount: status.pendingCount, totalCount: status.totalCount }
}

export function dueReminders(docs: Documents, settings: Settings, now: number, date: string, zone: string) {
  const habitAt = habitReminderAt(date, zone, settings)
  const reflection = reflectionReminderAt(docs.journals, settings, date, zone)
  return {
    todos: docs.todos.todos.filter(todo => { const at = todoReminderAt(todo); return at != null && at <= now }),
    habits: docs.todos.habits.filter(habit => { const at = habitAt(habit); return at !== null && at <= now }),
    reflection: reflection !== null && reflection.at <= now
      ? { date: reflection.date, time: reflection.time, pendingCount: reflection.pendingCount, totalCount: reflection.totalCount }
      : null,
  }
}

export function enqueueDueAlerts(previous: DueAlerts, due: ReturnType<typeof dueReminders>, firedAt: number): DueAlerts {
  const replace = <T extends { id: string }>(queue: T[], rows: T[]) => {
    const ids = new Set(rows.map(row => row.id))
    return [...queue.filter(row => !ids.has(row.id)), ...rows]
  }
  return {
    todos: replace(previous.todos, due.todos.map(({ id, text, priority, strongAlert }) => ({ id, text, priority, strongAlert, firedAt }))),
    habits: replace(previous.habits, due.habits.map(({ id, name }) => ({ id, name, firedAt }))),
    reflection: due.reflection ? { ...due.reflection, firedAt } : previous.reflection,
  }
}

export function nextReminderWakeAt(docs: Documents, settings: Settings, now: number, date: string, zone: string) {
  const midnight = wallToEpoch(addDays(date, 1), '00:00', zone)
  let next = Math.min(now + hour, midnight ?? Infinity)
  for (const todo of docs.todos.todos) {
    const at = todoReminderAt(todo)
    if (at != null) next = Math.min(next, at)
  }
  const habitAt = habitReminderAt(date, zone, settings)
  for (const habit of docs.todos.habits) {
    const at = habitAt(habit)
    if (at !== null) next = Math.min(next, at)
  }
  const reflection = reflectionReminderAt(docs.journals, settings, date, zone)
  if (reflection !== null) next = Math.min(next, reflection.at)
  return Math.max(next, now)
}

export function advanceReminders(data: TodoData, due: Todo[], now: number): TodoData {
  if (!due.length) return data
  const triggers = new Map(due.map(todo => [todo.id, todoReminderAt(todo)]))
  const todos = data.todos.map(todo => {
    const reminder = todo.reminder
    const triggerAt = todoReminderAt(todo)
    if (!reminder || triggerAt == null || triggerAt > now || triggers.get(todo.id) !== triggerAt) return todo
    // nextAt may be a snooze. The recurrence rule still uses the original date and wall time.
    return { ...todo, reminder: { ...reminder, lastFiredAt: triggerAt,
      nextAt: reminder.repeat.kind === 'none' ? null : nextOccurrence(reminder, now) } }
  })
  return { ...data, todos }
}
