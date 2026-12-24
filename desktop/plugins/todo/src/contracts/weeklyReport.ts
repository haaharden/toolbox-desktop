import { addDays, dayKey, isDateKey, localZone } from '../dates'
import { isDailyReflectionCompleted } from './dailyCheckins'
import { focusDays } from './focus'
import { isDistractionApp, isStartupFocusSessionId } from './focusApps'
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

function valuesFor(docs: Documents, from: string, to: string, zone: string, now: number): WeeklyReportValues {
  const result = empty()
  const inRange = (date: string) => date >= from && date <= to
  const days = focusDays(docs.focus, now, zone, { from, to })
  for (const row of days.values()) {
    result.focusMinutes += Math.floor(row.ms / 60_000)
    result.focusCount += row.count
  }
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (isDailyReflectionCompleted(docs.journals, date)) result.reflectionCount++
  }
  result.exerciseMinutes = docs.journals.dailyCheckins.filter(row => live(row) && inRange(row.dateKey))
    .reduce((sum, row) => sum + (row.aerobicMinutes ?? 0) + (row.anaerobicMinutes ?? 0), 0)
  const ledger = docs.rewards.ledger.filter(row => row.revokedAt === null && inRange(row.dayKey))
  result.sedentaryRecovery = ledger.filter(row => row.sourceKey?.startsWith('sedentary-rest:')).length
  result.startFiveCount = ledger.filter(row => row.sourceKey?.startsWith('focus-start-5m:')).length
  result.formalFocusCount = docs.focus.sessions.filter(row =>
    row.kind === 'focus' && isStartupFocusSessionId(row.id) && inRange(dayKey(row.startedAt, zone))).length
  for (const row of docs.focus.days) if (inRange(row.day)) {
    result.phoneUnlocks += row.unlocks ?? 0
    for (const app of row.apps) if (isDistractionApp(app.name)) {
      result.computerOpens += app.opens
      result.computerMinutes += Math.floor(app.seconds / 60)
    }
  }
  result.crossDeviceMinutes = result.focusMinutes + result.exerciseMinutes + result.computerMinutes
  return result
}

export function weeklyReport(docs: Documents, weekStart: string, zone = localZone, now = Date.now()): WeeklyReport | undefined {
  if (!isDateKey(weekStart)) return
  const weekEnd = addDays(weekStart, 6)
  const previousStart = addDays(weekStart, -7)
  const current = valuesFor(docs, weekStart, weekEnd, zone, now)
  const previous = valuesFor(docs, previousStart, addDays(weekStart, -1), zone, now)
  const delta = Object.fromEntries(Object.keys(current).map(key => [key,
    current[key as keyof WeeklyReportValues] - previous[key as keyof WeeklyReportValues]])) as unknown as WeeklyReportValues
  return { weekStart, weekEnd, current, previous, delta }
}
