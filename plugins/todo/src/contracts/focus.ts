import type { FocusData, FocusSession, PhoneDay } from '../model'
import { addDays, dayKey, localZone, wallParts, wallToEpoch } from '../dates'

export const hardLimit = 720 * 60_000
export const sessionOrder = (a: FocusSession, b: FocusSession) =>
  a.startedAt - b.startedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
export const lastRound = (data: FocusData) => data.sessions.reduce<FocusSession | undefined>(
  (l, r) => !l || sessionOrder(l, r) < 0 ? r : l, undefined)
export function running(data: FocusData, now: number) {
  const s = lastRound(data)
  return s && s.startedAt <= now && s.endedAt === null && s.endsAt > now ? s : undefined
}

export function phoneStatus(data: FocusData, now: number, connected: boolean) {
  const s = running(data, now), ack = data.ack
  if (!s) return '未开启'
  if (!connected) return '离线或未确认'
  const fresh = ack && ack.sessionId === s.id && ack.opId === s.opId && ack.at >= s.updatedAt &&
    ack.at <= now && now - ack.at <= 90_000
  if (s.kind === 'focus' && !s.restrict) return '未开启'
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
    const end = Math.min(s.endsAt, s.endedAt ?? Infinity, all[i+1]?.startedAt ?? Infinity, now)
    return s.kind === 'focus' && end > s.startedAt ? [{ s, end }] : []
  })
}

export type FocusDay = { ms: number; count: number; hours: number[] }
export function focusDays(data: FocusData, now: number, zone = localZone) {
  const days = new Map<string, FocusDay>()
  for (const {s, end} of intervals(data, now)) {
    for (let at = s.startedAt; at < end;) {
      const {date, time} = wallParts(at, zone)
      const row = days.get(date) ?? { ms: 0, count: 0, hours: Array<number>(24).fill(0) }
      if (at === s.startedAt) row.count++
      const hour = Number(time.slice(0, 2))
      // Re-evaluate the wall clock at each boundary, including folds and gaps.
      const stop = Math.min(end, Math.floor(at / 60_000) * 60_000 + (60 - Number(time.slice(-2))) * 60_000)
      row.ms += stop - at
      row.hours[hour] = row.hours[hour]! + stop - at
      days.set(date, row)
      at = stop
    }
  }
  return days
}

export function completeDay(day: PhoneDay, now: number) {
  const end = wallToEpoch(addDays(day.day, 1), '00:00', day.zone)
  return day.complete && end !== null && now >= end && day.updatedAt >= end
}

export function baseline(data: FocusData, now: number, before = dayKey(now)) {
  const days = data.days.filter(d => d.day < before && completeDay(d, now) && d.unlocks !== null && d.funSec !== null).slice(0, 7)
  if (days.length < 7) return { count: days.length }
  return { count: 7, unlocks: Math.round(days.reduce((n,d) => n + d.unlocks!,0) / 7),
    funMin: Math.round(days.reduce((n,d) => n + d.funSec!,0) / 420) }
}
