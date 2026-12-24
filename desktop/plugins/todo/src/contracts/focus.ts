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
export const ENTERTAINMENT_DEFAULT_UNIT_MINUTES = 10
export const ENTERTAINMENT_DEFAULT_PRICE_POINTS = 10
export const ENTERTAINMENT_MIN_MINUTES = 10
export const ENTERTAINMENT_MAX_MINUTES = 1440

export function entertainmentUnitMinutesOf(settings: Pick<FocusData['settings'], 'entertainmentUnitMinutes'>): number {
  const raw = settings.entertainmentUnitMinutes
  return typeof raw === 'number' && Number.isSafeInteger(raw) ? Math.max(1, Math.min(1440, raw)) : ENTERTAINMENT_DEFAULT_UNIT_MINUTES
}

export function entertainmentPricePointsOf(settings: Pick<FocusData['settings'], 'entertainmentPricePoints'>): number {
  const raw = settings.entertainmentPricePoints
  return typeof raw === 'number' && Number.isSafeInteger(raw) ? Math.max(1, Math.min(10000, raw)) : ENTERTAINMENT_DEFAULT_PRICE_POINTS
}

export function entertainmentRedeemCost(
  minutes: number,
  unitMinutes = ENTERTAINMENT_DEFAULT_UNIT_MINUTES,
  pricePoints = ENTERTAINMENT_DEFAULT_PRICE_POINTS,
): number {
  const safeUnit = Math.max(1, Math.min(1440, Math.floor(unitMinutes)))
  const safePrice = Math.max(1, Math.min(10000, Math.floor(pricePoints)))
  const safeMinutes = Math.max(1, Math.floor(minutes))
  return Math.floor((safeMinutes * safePrice + safeUnit - 1) / safeUnit)
}

export interface EntertainmentQuota {
  dayKey: string
  active: boolean
  totalMs: number
  usedMs: number
  dailyUsedMs: number
  dailyRemainingMs: number
  bankMs: number
  remainingMs: number
  unitMinutes: number
  pricePoints: number
}

function consumeEntertainment(
  rawDay: string | undefined,
  usedBase: number,
  bankBase: number,
  startAt: number,
  endAt: number,
  targetDay: string,
): { dailyUsedMs: number; bankMs: number } {
  let cursor = startAt
  let currentDay = dayKey(cursor, 'Asia/Shanghai')
  let used = rawDay === currentDay ? Math.min(ENTERTAINMENT_DAILY_QUOTA_MS, Math.max(0, usedBase)) : 0
  let bank = Math.max(0, bankBase)
  if (endAt > cursor) {
    while (cursor < endAt) {
      const nextMidnight = wallToEpoch(addDays(currentDay, 1), '00:00', 'Asia/Shanghai')
      const sliceEnd = nextMidnight !== null && nextMidnight > cursor && nextMidnight < endAt ? nextMidnight : endAt
      const slice = sliceEnd - cursor
      const freeLeft = Math.max(0, ENTERTAINMENT_DAILY_QUOTA_MS - used)
      const takeFree = Math.min(freeLeft, slice)
      used += takeFree
      const overflow = slice - takeFree
      if (overflow > 0) bank = Math.max(0, bank - overflow)
      cursor = sliceEnd
      if (cursor < endAt) {
        currentDay = dayKey(cursor, 'Asia/Shanghai')
        used = 0
      }
    }
  }
  return {
    dailyUsedMs: currentDay === targetDay ? Math.min(ENTERTAINMENT_DAILY_QUOTA_MS, used) : 0,
    bankMs: bank,
  }
}

export function entertainmentQuotaState(
  settings: FocusData['settings'],
  now: number,
  day: string,
): EntertainmentQuota {
  const unitMinutes = entertainmentUnitMinutesOf(settings)
  const pricePoints = entertainmentPricePointsOf(settings)
  const rawDay = settings.entertainmentDay
  const sameDay = rawDay === day
  const usedBase = sameDay ? Math.min(ENTERTAINMENT_DAILY_QUOTA_MS, Math.max(0, settings.entertainmentUsedMs ?? 0)) : 0
  const legacyBonus = sameDay ? Math.max(0, settings.entertainmentBonusMs ?? 0) : 0
  const bankBase = Math.max(0, settings.entertainmentBankMs ?? 0) + legacyBonus
  const startedAt = Math.max(0, settings.entertainmentStartedAt ?? 0)
  if (settings.peaceUntil > now) {
    const remainingMs = settings.peaceUntil - now
    if (startedAt > 0) {
      const settled = consumeEntertainment(rawDay, Math.max(0, settings.entertainmentUsedMs ?? 0), bankBase, startedAt, Math.min(now, settings.peaceUntil), day)
      const dailyRemainingMs = Math.max(0, ENTERTAINMENT_DAILY_QUOTA_MS - settled.dailyUsedMs)
      const totalMs = Math.max(ENTERTAINMENT_DAILY_QUOTA_MS + settled.bankMs, settled.dailyUsedMs + remainingMs)
      return {
        dayKey: day,
        active: true,
        totalMs,
        usedMs: settled.dailyUsedMs,
        dailyUsedMs: settled.dailyUsedMs,
        dailyRemainingMs,
        bankMs: settled.bankMs,
        remainingMs,
        unitMinutes,
        pricePoints,
      }
    }
    const freeLeftAtBase = Math.max(0, ENTERTAINMENT_DAILY_QUOTA_MS - usedBase)
    const dailyRemainingMs = Math.min(freeLeftAtBase, remainingMs)
    const dailyUsedMs = ENTERTAINMENT_DAILY_QUOTA_MS - dailyRemainingMs
    const bankMs = Math.max(0, remainingMs - dailyRemainingMs)
    const totalMs = Math.max(ENTERTAINMENT_DAILY_QUOTA_MS + Math.max(bankBase, bankMs), usedBase + remainingMs)
    return {
      dayKey: day,
      active: true,
      totalMs,
      usedMs: dailyUsedMs,
      dailyUsedMs,
      dailyRemainingMs,
      bankMs,
      remainingMs,
      unitMinutes,
      pricePoints,
    }
  }
  if (startedAt > 0) {
    const effectiveEnd = settings.peaceUntil > 0 ? Math.min(now, settings.peaceUntil) : startedAt
    const settled = consumeEntertainment(rawDay, Math.max(0, settings.entertainmentUsedMs ?? 0), bankBase, startedAt, effectiveEnd, day)
    const dailyRemainingMs = Math.max(0, ENTERTAINMENT_DAILY_QUOTA_MS - settled.dailyUsedMs)
    const totalMs = ENTERTAINMENT_DAILY_QUOTA_MS + settled.bankMs
    return {
      dayKey: day,
      active: false,
      totalMs,
      usedMs: settled.dailyUsedMs,
      dailyUsedMs: settled.dailyUsedMs,
      dailyRemainingMs,
      bankMs: settled.bankMs,
      remainingMs: dailyRemainingMs + settled.bankMs,
      unitMinutes,
      pricePoints,
    }
  }
  const legacyPaused = Math.max(0, settings.peacePausedRemainingMs ?? 0)
  if (legacyPaused > 0) {
    const dailyRemainingBase = Math.max(0, ENTERTAINMENT_DAILY_QUOTA_MS - usedBase)
    const dailyRemainingMs = Math.min(dailyRemainingBase, legacyPaused)
    const bankMs = bankBase + Math.max(0, legacyPaused - dailyRemainingMs)
    const dailyUsedMs = ENTERTAINMENT_DAILY_QUOTA_MS - dailyRemainingMs
    const totalMs = ENTERTAINMENT_DAILY_QUOTA_MS + bankMs
    return {
      dayKey: day,
      active: false,
      totalMs,
      usedMs: dailyUsedMs,
      dailyUsedMs,
      dailyRemainingMs,
      bankMs,
      remainingMs: dailyRemainingMs + bankMs,
      unitMinutes,
      pricePoints,
    }
  }
  const dailyRemainingMs = Math.max(0, ENTERTAINMENT_DAILY_QUOTA_MS - usedBase)
  const totalMs = ENTERTAINMENT_DAILY_QUOTA_MS + bankBase
  return {
    dayKey: day,
    active: false,
    totalMs,
    usedMs: usedBase,
    dailyUsedMs: usedBase,
    dailyRemainingMs,
    bankMs: bankBase,
    remainingMs: dailyRemainingMs + bankBase,
    unitMinutes,
    pricePoints,
  }
}

export function baseline(data: FocusData, now: number, before = dayKey(now)) {
  const days = data.days.filter(d => d.day < before && completeDay(d, now) && d.unlocks !== null && d.funSec !== null)
    .sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : 0)
    .slice(-7)
  if (days.length < 7) return { count: days.length }
  return { count: 7, unlocks: Math.round(days.reduce((n,d) => n + d.unlocks!,0) / 7),
    funMin: Math.round(days.reduce((n,d) => n + d.funSec!,0) / 420) }
}
