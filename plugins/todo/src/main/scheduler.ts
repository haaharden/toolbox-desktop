import { nextOccurrence, wallToEpoch } from '../dates'
import { live } from '../model'
import type { Documents, Habit, Settings, Todo } from '../model'
import { habitDue } from './state'

type TodoData = Documents['todos']

function todoReminderDue(value: Todo, now: number) {
  const at = value.reminder?.nextAt
  return at != null && at <= now && live(value) && !value.done
}

export class ReminderScheduler {
  private date = ''
  private readonly habitTimes = new Map<string, number | null>()

  constructor(private readonly zone: string) {}

  private habitReminderDue(date: string, now: number, settings: Settings) {
    if (date !== this.date) {
      this.date = date
      this.habitTimes.clear()
    }
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
    return (habit: Habit) => {
      const time = habit.reminderTime
      if (!time || !habitDue(habit, weekday) || settings.habitRemindedOn[habit.id] === date || habit.completedDates.includes(date)) return false
      let at = this.habitTimes.get(time)
      if (at === undefined) {
        at = wallToEpoch(date, time, this.zone)
        this.habitTimes.set(time, at)
      }
      return at !== null && at <= now && now - at <= 5 * 60_000
    }
  }

  hasDue(data: TodoData, settings: Settings, now: number, date: string) {
    return data.todos.some(todo => todoReminderDue(todo, now)) || data.habits.some(this.habitReminderDue(date, now, settings))
  }

  collect(data: TodoData, settings: Settings, now: number, date: string) {
    return { todos: data.todos.filter(todo => todoReminderDue(todo, now)), habits: data.habits.filter(this.habitReminderDue(date, now, settings)) }
  }
}

export function advanceReminders(data: TodoData, due: Todo[], now: number): TodoData {
  if (!due.length) return data
  const reminders = new Set(due)
  const todos = data.todos.map(todo => {
    const reminder = todo.reminder
    if (!reminder || !reminders.has(todo)) return todo
    return { ...todo, updatedAt: now, reminder: { ...reminder, lastFiredAt: now,
      nextAt: reminder.repeat.kind === 'none' ? null : nextOccurrence(reminder, now) } }
  })
  return { ...data, todos }
}
