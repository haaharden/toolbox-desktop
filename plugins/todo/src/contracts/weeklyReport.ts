import { addDays, dayKey, isDateKey, localZone } from '../dates'
import { isDailyReflectionCompleted } from './dailyCheckins'
import { live } from '../model'
import type { Documents } from '../model'

export interface WeeklyReportValues {
  focusMinutes: number
  focusCount: number
  reflectionCount: number
  exerciseMinutes: number
  sedentaryRecovery: number
  startFiveCount: number
  formalFocusCount: number
  phoneUnlocks: number
  computerOpens: number
  computerMinutes: number
  crossDeviceMinutes: number
}

export interface WeeklyReport {
  weekStart: string
  weekEnd: string
  current: WeeklyReportValues
  previous: WeeklyReportValues
  delta: WeeklyReportValues
}

const empty = (): WeeklyReportValues => ({ focusMinutes: 0, focusCount: 0, reflectionCount: 0, exerciseMinutes: 0,
  sedentaryRecovery: 0, startFiveCount: 0, formalFocusCount: 0, phoneUnlocks: 0, computerOpens: 0, computerMinutes: 0, crossDeviceMinutes: 0 })

function valuesFor(docs: Documents, from: string, to: string, zone: string): WeeklyReportValues {
  const result = empty()
  const inRange = (date: string) => date >= from && date <= to
  for (const session of docs.focus.sessions) {
    if (session.kind !== 'focus' || !inRange(dayKey(session.startedAt, zone))) continue
    const end = Math.min(session.endedAt ?? session.endsAt, session.startedAt + (session.minutes ?? 0) * 60_000)
    result.focusMinutes += Math.max(0, Math.round((end - session.startedAt) / 60_000))
    result.focusCount++
  }
  // A reflection is one completed daily check-in. Counting journal rows
  // over-counts a day when several topics are answered and misses the
  // explicit completion state used by the evening form.
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (isDailyReflectionCompleted(docs.journals, date)) result.reflectionCount++
  }
  result.exerciseMinutes = docs.journals.dailyCheckins.filter(row => live(row) && inRange(row.dateKey))
    .reduce((sum, row) => sum + (row.aerobicMinutes ?? 0) + (row.anaerobicMinutes ?? 0), 0)
  const ledger = docs.rewards.ledger.filter(row => row.revokedAt === null && inRange(row.dayKey))
  result.sedentaryRecovery = ledger.filter(row => row.sourceKey?.startsWith('sedentary-rest:')).length
  result.startFiveCount = ledger.filter(row => row.sourceKey?.startsWith('focus-start-5m:')).length
  result.formalFocusCount = docs.focus.sessions.filter(row => row.kind === 'focus' && row.minutes === 5 && inRange(dayKey(row.startedAt, 'UTC'))).length
  for (const row of docs.focus.days) if (inRange(row.day)) {
    result.phoneUnlocks += row.unlocks ?? 0
    for (const app of row.apps) if (/x|twitter|哔哩|bili/i.test(app.name)) {
      result.computerOpens += app.opens
      result.computerMinutes += Math.round(app.seconds / 60)
    }
  }
  result.crossDeviceMinutes = result.focusMinutes + result.exerciseMinutes + result.computerMinutes
  return result
}

export function weeklyReport(docs: Documents, weekStart: string, zone = localZone): WeeklyReport | undefined {
  if (!isDateKey(weekStart)) return
  const weekEnd = addDays(weekStart, 6)
  const previousStart = addDays(weekStart, -7)
  const current = valuesFor(docs, weekStart, weekEnd, zone)
  const previous = valuesFor(docs, previousStart, addDays(weekStart, -1), zone)
  const delta = Object.fromEntries(Object.keys(current).map(key => [key,
    current[key as keyof WeeklyReportValues] - previous[key as keyof WeeklyReportValues]])) as unknown as WeeklyReportValues
  return { weekStart, weekEnd, current, previous, delta }
}
