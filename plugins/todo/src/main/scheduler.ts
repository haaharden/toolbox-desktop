import { addDays, nextOccurrence, wallToEpoch } from '../dates'
import { live } from '../model'
import type { Documents, DueAlerts, Habit, Settings, Todo } from '../model'
import { habitDue } from './state'

type TodoData = Documents['todos']
const hour = 60 * 60_000

function todoReminderAt(todo: Todo) {
  return live(todo) && !todo.done ? todo.reminder?.nextAt : null
}

function habitReminderAt(date: string, zone: string, settings: Settings) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  const times = new Map<string, number | null>()
  return (habit: Habit) => {
    const time = habit.reminderTime
    if (!time || !habitDue(habit, weekday) || settings.habitRemindedOn[habit.id] === date || habit.completedDates.includes(date)) return null
    if (!times.has(time)) times.set(time, wallToEpoch(date, time, zone))
    return times.get(time)!
  }
}

export function dueReminders(data: TodoData, settings: Settings, now: number, date: string, zone: string) {
  const habitAt = habitReminderAt(date, zone, settings)
  return {
    todos: data.todos.filter(todo => { const at = todoReminderAt(todo); return at != null && at <= now }),
    habits: data.habits.filter(habit => { const at = habitAt(habit); return at !== null && at <= now }),
  }
}

export function enqueueDueAlerts(previous: DueAlerts, due: ReturnType<typeof dueReminders>, firedAt: number): DueAlerts {
  const replace = <T extends { id: string }>(queue: T[], rows: T[]) => {
    const ids = new Set(rows.map(row => row.id))
    return [...queue.filter(row => !ids.has(row.id)), ...rows]
  }
  return { todos: replace(previous.todos, due.todos.map(({ id, text, priority, strongAlert }) => ({ id, text, priority, strongAlert, firedAt }))),
    habits: replace(previous.habits, due.habits.map(({ id, name }) => ({ id, name, firedAt }))) }
}

export function nextReminderWakeAt(data: TodoData, settings: Settings, now: number, date: string, zone: string) {
  const midnight = wallToEpoch(addDays(date, 1), '00:00', zone)
  let next = Math.min(now + hour, midnight ?? Infinity)
  for (const todo of data.todos) {
    const at = todoReminderAt(todo)
    if (at != null) next = Math.min(next, at)
  }
  const habitAt = habitReminderAt(date, zone, settings)
  for (const habit of data.habits) {
    const at = habitAt(habit)
    if (at !== null) next = Math.min(next, at)
  }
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
