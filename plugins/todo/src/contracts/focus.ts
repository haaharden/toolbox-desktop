import type { FocusData, FocusSession, PhoneDay } from '../model'
import { addDays, dayKey, dayMs, localZone, wallParts, wallToEpoch } from '../dates'

export const hardLimit = 720 * 60_000
export const sessionOrder = (a: FocusSession, b: FocusSession) =>
  a.startedAt - b.startedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
export const lastRound = (data: FocusData) => data.sessions.reduce<FocusSession | undefined>(
  (l, r) => !l || sessionOrder(l, r) < 0 ? r : l, undefined)
// A count-up round has only a phone deadline. Never persist Infinity or arm a timer for it.
export const timerDeadline = (s: FocusSession) => s.minutes === null ? Infinity : s.endsAt

export function running(data: FocusData, now: number) {
  const s = lastRound(data)
  return s && s.startedAt <= now && s.endedAt === null && timerDeadline(s) > now ? s : undefined
}

export function phoneStatus(data: FocusData, now: number, connected: boolean) {
  const s = running(data, now), ack = data.ack
  if (!s || (s.kind === 'focus' && !s.restrict)) return '未开启'
  const fresh = connected && ack && ack.sessionId === s.id && ack.opId === s.opId && ack.at >= s.updatedAt &&
    ack.at <= now && now - ack.at <= 90_000
  if (s.kind === 'focus') {
    if (fresh && ack.status === 'released') return '本轮已解除'
    if (now >= s.endsAt) return '本轮保护已到期'
  }
  if (!connected) return '离线或未确认'
  if (fresh && ack.status === 'permission') return '缺权限'
  if (fresh && ack.status === 'disabled') return '未开启'
  if (fresh && s.kind === 'focus' && ack.status === 'applied') return '已生效'
  if (fresh && s.kind === 'break' && ack.status === 'released') return '已暂停'
  return now - s.updatedAt < 15_000 ? '同步中' : '离线或未确认'
}

// Never fall back to a superseded round after a newer one ends.
export function intervals(data: FocusData, now: number) {
  const all = [...data.sessions].sort(sessionOrder)
  return all.flatMap((s,i) => {
    const end = Math.min(timerDeadline(s), s.endedAt ?? Infinity, all[i+1]?.startedAt ?? Infinity, now)
    return s.kind === 'focus' && end > s.startedAt ? [{ s, end }] : []
  })
}

export type FocusDay = { ms: number; count: number; hours: number[] }
export function focusDays(data: FocusData, now: number, zone = localZone, range?: { from: string; to: string }) {
  const days = new Map<string, FocusDay>()
  // Keep live renders proportional to the requested window, even after a long absence.
  // One extra UTC day on either side covers all local offsets, including DST.
  const start = range ? Date.parse(range.from) - dayMs : 0
  const through = range ? Math.min(now, Date.parse(range.to) + 2 * dayMs) : now
  if (!Number.isFinite(through)) return days
  for (const {s, end} of intervals(data, through)) {
    for (let at = Math.max(s.startedAt, start); at < end;) {
      const {date, time} = wallParts(at, zone)
      const row = days.get(date) ?? { ms: 0, count: 0, hours: Array<number>(24).fill(0) }
      if (at === s.startedAt) row.count++
      const hour = Number(time.slice(0, 2))
      // Re-evaluate the wall clock at each boundary, including folds and gaps.
      const stop = Math.min(end, Math.floor(at / 60_000) * 60_000 + (60 - Number(time.slice(-2))) * 60_000)
      row.ms += stop - at
      row.hours[hour] = row.hours[hour]! + stop - at
      if (!range || (date >= range.from && date <= range.to)) days.set(date, row)
      at = stop
    }
  }
  return days
}

export function completeDay(day: PhoneDay, now: number) {
  const end = wallToEpoch(addDays(day.day, 1), '00:00', day.zone)
  return day.complete && end !== null && now >= end && day.updatedAt >= end
}

export const ENTERTAINMENT_DAILY_QUOTA_MS = 30 * 60_000

export interface EntertainmentQuota {
  dayKey: string
  active: boolean
  totalMs: number
  usedMs: number
  bonusMs: number
  remainingMs: number
}

export function entertainmentQuotaState(
  settings: FocusData['settings'],
  now: number,
  day: string,
): EntertainmentQuota {
  const sameDay = settings.entertainmentDay === day
  const usedBase = sameDay ? Math.max(0, settings.entertainmentUsedMs ?? 0) : 0
  const bonusMs = sameDay ? Math.max(0, settings.entertainmentBonusMs ?? 0) : 0
  const startedAt = sameDay ? Math.max(0, settings.entertainmentStartedAt ?? 0) : 0
  const totalMs = ENTERTAINMENT_DAILY_QUOTA_MS + bonusMs
  if (settings.peaceUntil > now) {
    const remainingMs = settings.peaceUntil - now
    const totalDisplayMs = Math.max(totalMs, usedBase + remainingMs)
    const usedMs = Math.max(usedBase, totalDisplayMs - remainingMs)
    return { dayKey: day, active: true, totalMs: totalDisplayMs, usedMs, bonusMs, remainingMs }
  }
  if (startedAt > 0) {
    return { dayKey: day, active: false, totalMs, usedMs: totalMs, bonusMs, remainingMs: 0 }
  }
  const legacyPaused = Math.max(0, settings.peacePausedRemainingMs ?? 0)
  if (legacyPaused > 0) {
    const totalDisplayMs = Math.max(totalMs, usedBase + legacyPaused)
    return { dayKey: day, active: false, totalMs: totalDisplayMs, usedMs: usedBase, bonusMs, remainingMs: legacyPaused }
  }
  const usedMs = Math.min(totalMs, usedBase)
  return { dayKey: day, active: false, totalMs, usedMs, bonusMs, remainingMs: Math.max(0, totalMs - usedMs) }
}

export function baseline(data: FocusData, now: number, before = dayKey(now)) {
  const days = data.days.filter(d => d.day < before && completeDay(d, now) && d.unlocks !== null && d.funSec !== null)
    .sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0)
    .slice(-7)
  if (days.length < 7) return { count: days.length }
  return { count: 7, unlocks: Math.round(days.reduce((n,d) => n + d.unlocks!,0) / 7),
    funMin: Math.round(days.reduce((n,d) => n + d.funSec!,0) / 420) }
}
