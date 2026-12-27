import { addDays, dayKey, isDateKey, wallToEpoch } from '../dates'
import type { Documents, Settings } from '../model'
import { awardPoints, canAutoScore } from './rewards'

type Tracker = Settings['focusTracker']

function accumulate(tracker: Tracker, end: number, since?: number) {
  const start = tracker.runningStartedAt
  if (start === null) return
  const seconds = Math.max(0, Math.round((end - start) / 1000))
  tracker.todaySeconds += seconds
  tracker.monthSeconds += seconds
  // Keep the complete session in statistics, but only settle time in the active opt-in period.
  if (since && since < end) {
    const previous = tracker.scoring?.since === since ? tracker.scoring.seconds : 0
    tracker.scoring = { since, seconds: previous + Math.max(0, Math.round((end - Math.max(start, since)) / 1000)) }
  }
}

export function stopFocus(tracker: Tracker, now: number, data: Documents['rewards']) {
  accumulate(tracker, now, data.pointsRules?.autoSince)
  tracker.runningStartedAt = null
  delete tracker.sessionStartedAt
}

export function rolloverFocus(data: Documents['rewards'], tracker: Tracker, now: number, zone: string) {
  // Daily accounting advances at midnight. Keep the original session clock for the HUD.
  if (tracker.runningStartedAt !== null) tracker.sessionStartedAt ??= tracker.runningStartedAt
  const today = dayKey(now, zone)
  const setDay = (date: string) => {
    tracker.dayKey = date
    tracker.todaySeconds = 0
    tracker.scoring = undefined
    const month = date.slice(0, 7)
    if (tracker.monthKey !== month) {
      tracker.monthKey = month
      tracker.monthSeconds = 0
    }
  }
  if (!isDateKey(tracker.dayKey) || tracker.dayKey > today) {
    setDay(today)
    if (tracker.runningStartedAt !== null) tracker.runningStartedAt = now
  }
  while (tracker.dayKey < today) {
    const previous = tracker.dayKey
    const next = tracker.runningStartedAt === null ? today : addDays(previous, 1)
    if (tracker.runningStartedAt !== null) {
      const midnight = wallToEpoch(next, '00:00', zone) ?? now
      accumulate(tracker, midnight, data.pointsRules?.autoSince)
      tracker.runningStartedAt = Math.max(midnight, tracker.runningStartedAt)
    }
    if (canAutoScore(data, now, previous, zone) && !tracker.settledDays.includes(previous) && tracker.pointsPerMinute > 0) {
      const minutes = tracker.scoring && tracker.scoring.since === data.pointsRules?.autoSince
        ? Math.floor(tracker.scoring.seconds / 60) : 0
      const rate = tracker.pointsPerMinute
      const source = 'focus-daily:' + previous
      // A revoked settlement stays revoked, including after a profile restore.
      if (!data.ledger.some(row => row.sourceKey === source)) {
        awardPoints(data, Math.min(Number.MAX_SAFE_INTEGER, minutes * rate), '每日专注兑换', source, previous, now,
          minutes + ' 分钟 × ' + rate + ' 分/分钟')
      }
      tracker.settledDays = [...tracker.settledDays, previous].slice(-90)
    }
    setDay(next)
  }
  if (tracker.monthKey !== today.slice(0, 7)) {
    tracker.monthKey = today.slice(0, 7)
    tracker.monthSeconds = 0
  }
}
