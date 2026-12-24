import { reminder, validZone } from './model'
import type { Reminder, Todo } from './model'

export const localZone = validZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
export const dayMs = 86_400_000
const minuteMs = 60_000
const formatters = new Map<string, Intl.DateTimeFormat>()

export function wallParts(epoch: number, timeZone: string) {
  const zone = validZone(timeZone)
  let format = formatters.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    if (formatters.size >= 128) formatters.clear()
    formatters.set(zone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(epoch).map(({ type, value }) => [type, value]))
  return { date: [parts.year, parts.month, parts.day].join('-'), time: [parts.hour, parts.minute].join(':') }
}

export const dayKey = (epoch: number, zone = localZone) => wallParts(epoch, zone).date
const dayEpoch = (date: string) => Date.parse(date + 'T00:00:00Z')
const isoDay = (epoch: number) => new Date(epoch).toISOString().slice(0, 10)
export const isDateKey = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(dayEpoch(date)) && isoDay(dayEpoch(date)) === date
export const isClockTime = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
export const addDays = (date: string, delta: number) => isoDay(dayEpoch(date) + delta * dayMs)
export function isoWeekKey(date: string): string {
  const [y = 2026, m = 1, d = 1] = date.split('-').map(Number)
  const utc = new Date(Date.UTC(y, m - 1, d))
  const dayNum = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil((((utc.getTime() - yearStart.getTime()) / dayMs) + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}
export function isoWeekStart(weekKey: string): string | null {
  const match = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(weekKey)
  if (!match) return null
  const year = Number(match[1])
  const week = Number(match[2])
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const jan4Day = jan4.getUTCDay() || 7
  const monday = new Date(jan4.getTime() + (week - 1) * 7 * dayMs - (jan4Day - 1) * dayMs)
  const key = isoDay(monday.getTime())
  return isoWeekKey(key) === weekKey ? key : null
}
const weekday = (date: string) => new Date(dayEpoch(date)).getUTCDay()
const weekdayOffset = (date: string) => (weekday(date) + 6) % 7
const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1

export function wallToEpoch(date: string, time: string, zone: string) {
  const target = Date.parse(date + 'T' + time + ':00Z')
  if (!Number.isFinite(target)) return null
  // Resolve both offsets near the wall time. A fold picks the earlier instant, a gap shifts forward.
  const clockAt = (epoch: number) => {
    const wall = wallParts(epoch, zone)
    return Date.parse(wall.date + 'T' + wall.time + ':00Z')
  }
  const candidates = [...new Set([-1, 0, 1].map(days => {
    const probe = target + days * dayMs
    return target - (clockAt(probe) - probe)
  }))].sort((a, b) => a - b)
  return candidates.find(ms => clockAt(ms) === target) ?? candidates.find(ms => clockAt(ms) > target) ?? null
}

export function nextOccurrence(value: Reminder, after: number): number | null {
  const { date, time, timeZone: zone, repeat } = value
  const { kind } = repeat
  const interval = Math.max(1, repeat.interval)
  const anchored = dayEpoch(date)
  if (!Number.isFinite(anchored) || wallToEpoch(date, time, zone) === null) return null
  const afterDay = dayKey(after, zone)
  const start = date > afterDay ? date : afterDay
  const occurs = (candidate: string) => {
    const epoch = wallToEpoch(candidate, time, zone)
    return epoch !== null && epoch > after ? epoch : null
  }
  if (kind === 'none') return occurs(date)
  if (kind === 'daily') {
    const step = Math.floor((dayEpoch(start) - anchored) / dayMs / interval) * interval
    return occurs(addDays(date, step)) ?? (step + interval < 2_900_000 ? occurs(addDays(date, step + interval)) : null)
  }
  if (kind === 'weekly') {
    const anchorWeek = addDays(date, -weekdayOffset(date))
    const week = Math.floor((dayEpoch(start) - dayEpoch(anchorWeek)) / (7 * dayMs))
    const step = Math.floor(week / interval) * interval
    const days = (repeat.weekdays.length ? [...new Set(repeat.weekdays)] : [weekday(date)])
      .map(day => (day + 6) % 7).sort((a, b) => a - b)
    for (const cycle of [step, step + interval]) {
      if (cycle * 7 > 2_900_000) break
      for (const day of days) {
        const candidate = addDays(anchorWeek, cycle * 7 + day)
        if (candidate < date) continue
        const next = occurs(candidate)
        if (next !== null) return next
      }
    }
    return null
  }
  const anchorMonth = monthIndex(date)
  const period = kind === 'yearly' ? interval * 12 : interval
  const step = Math.floor((monthIndex(start) - anchorMonth) / period) * period
  for (const cycle of [step, step + period]) {
    const month = (anchorMonth + cycle) % 12 + 1
    const year = Math.floor((anchorMonth + cycle) / 12)
    if (year > 9999) return null
    const daysInMonth = new Date(Date.UTC(year + 400, month, 0)).getUTCDate()
    const day = Math.min(Number(date.slice(8)), daysInMonth)
    const candidate = [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-')
    const next = occurs(candidate)
    if (next !== null) return next
  }
  return null
}

export function reminderDisplay(value: Reminder) {
  return value.lastFiredAt ?? value.nextAt ?? wallToEpoch(value.date, value.time, value.timeZone)
}

// A planned day controls placement even when notification delivery falls on another day.
export function scheduledTodoDay(value: Todo, zone = localZone): string | null {
  if (value.planScope === 'day' && value.planTarget && isDateKey(value.planTarget)) return value.planTarget
  const at = value.reminder && reminderDisplay(value.reminder)
  return at === null ? null : dayKey(at, zone)
}

export function isCarryoverTodo(value: Todo, today: string, zone = localZone) {
  if (value.done || value.deletedAt !== null || isRadarTodo(value, today)) return false
  // An independently rescheduled reminder takes precedence over a stale planned day.
  const epoch = value.reminder && reminderDisplay(value.reminder)
  if (epoch !== null) return dayKey(epoch, zone) < today
  if (value.planScope === 'day') return value.planTarget !== null && value.planTarget < today
  return value.planScope === null && dayKey(value.createdAt, zone) < today
}

export function isRadarTodo(task: Todo, today: string): boolean {
  if (task.done || task.deletedAt !== null) return false
  if (task.bucket === 'radar') return true
  if (task.bucket === 'active') return false
  const target = (task.planScope === 'day' ? task.planTarget : null) || task.reminder?.date
  return Boolean(target && isDateKey(target) && target > addDays(today, 14))
}

export function matchesDay(value: Todo, target: string, zone = localZone) {
  if (value.reminder) {
    const epoch = reminderDisplay(value.reminder)
    return epoch !== null && dayKey(epoch, zone) === target
  }
  return value.planScope === 'day' ? value.planTarget === target : value.planScope === null && dayKey(value.createdAt, zone) === target
}

export function isToday(value: Todo, today: string, zone = localZone, now = Date.now()) {
  if (value.done || value.deletedAt !== null) return false
  if (value.planScope === 'day' && value.planTarget === today) return true
  if (isCarryoverTodo(value, today, zone) || matchesDay(value, today, zone)) return true
  const reminder = value.reminder
  return reminder ? reminder.lastFiredAt !== null || reminder.nextAt === null || reminder.nextAt <= now
    : value.planScope === null && value.pinned
}

export function onLocalDay(value: Reminder, today: string, now: number, zone: string): Reminder | null {
  const repeating = value.repeat.kind !== 'none'
  const anchor = wallToEpoch(value.date, value.time, value.timeZone)
  const next = value.nextAt ?? anchor
  if (!repeating && (value.lastFiredAt !== null || (next !== null && next <= now))) return null
  if (value.lastFiredAt === null && next !== null && next > now && dayKey(next, zone) === today) return value
  const candidate = wallToEpoch(today, value.time, value.timeZone)
  if (candidate === null) return value
  const shift = Math.round((dayEpoch(today) - dayEpoch(dayKey(candidate, zone))) / dayMs)
  let date = addDays(today, shift)
  let scheduled = wallToEpoch(date, value.time, value.timeZone)
  if (scheduled !== null && dayKey(scheduled, zone) !== today) {
    const localStart = wallToEpoch(today, '00:00', zone)
    const nextStart = wallToEpoch(addDays(today, 1), '00:00', zone)
    if (localStart !== null && nextStart !== null) {
      scheduled = scheduled < localStart ? localStart : Math.min(scheduled, nextStart - minuteMs)
      date = dayKey(scheduled, value.timeZone)
    }
  }
  if (repeating) return { ...value, nextAt: scheduled, lastFiredAt: null }
  return { ...value, date, nextAt: scheduled !== null && scheduled > now ? scheduled : null, lastFiredAt: null }
}

export function defaultTodoReminder(now = Date.now(), daysAhead = 0) {
  const upcoming = wallParts(now + 30 * minuteMs, localZone)
  return daysAhead ? { ...upcoming, date: addDays(dayKey(now), daysAhead) } : upcoming
}

export function defaultPlanReminder(zone: string, now: number): Reminder {
  const timeZone = validZone(zone)
  const minimum = Math.ceil((now + 30 * minuteMs) / minuteMs) * minuteMs
  const nextAt = Math.max(minimum, wallToEpoch(dayKey(now, timeZone), '19:00', timeZone) ?? minimum)
  return reminder({ ...wallParts(nextAt, timeZone), timeZone, nextAt })
}
