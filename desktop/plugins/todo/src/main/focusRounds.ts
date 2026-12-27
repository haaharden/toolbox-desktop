import { randomUUID } from 'node:crypto'
import type { CloudAdapter } from '@toolbox/sdk'
import { baseline, completeDay, entertainmentQuotaState, focusDays, hardLimit, lastRound, running, timerDeadline } from '../contracts/focus'
import { dayKey, wallToEpoch } from '../dates'
import { boolean, DEFAULT_ZONE, focusDocument, focusSettings, integer, ledgerEntry, record, string } from '../model'
import type { Documents, FocusData, FocusSession, Settings } from '../model'
import { canonical, merge, mergeLedger } from './merge'
import type { FocusScopePort } from './servicePorts'
import { stopFocus } from './focus'

const slots = (minutes: number) => {
  const items: [string,number,string][] = []
  for (let i = 1; i <= Math.floor(minutes / 25); i++) items.push(['m' + i, 3, '累计专注 25 分钟'])
  if (minutes >= 120) items.push(['h2', 5, '专注满 2 小时'])
  if (minutes >= 240) items.push(['h4', 10, '专注满 4 小时'])
  return items
}

// Keep source IDs outside the rolling ledger. Revocation and trimming cannot re-arm an award.
export function settleRounds(docs: Documents, local: Settings, now: number) {
  const { focus, rewards } = docs
  const since = rewards.pointsRules?.autoSince
  if (!since || since > now) return 0
  const firstDay = dayKey(since, DEFAULT_ZONE)
  const { enabled, cap, unlockGoal, funGoalMin, bedtimeGoal } = focus.settings
  const paid = new Set(local.focusLocal.paid)
  const totals = new Map<string,number>()
  const slotValue = (id: string) => /:m\d+$/.test(id) ? 3 : id.endsWith(':h4') ? 10 : 5
  for (const item of rewards.ledger) if (item.sourceKey?.startsWith('focus-v1:')) paid.add(item.sourceKey)
  for (const id of paid) {
    const day = id.split(':')[1]!
    totals.set(day, (totals.get(day) ?? 0) + slotValue(id))
  }
  const credits = []
  // Count only elapsed segments of completed or superseded sessions, including a missed expiry on startup.
  const active = running(focus, now)
  const today = dayKey(now, DEFAULT_ZONE)
  const boundary = wallToEpoch(today, '00:00', DEFAULT_ZONE) ?? now
  const through = active ? Math.max(active.startedAt, boundary) : now
  const days = focusDays(focus, through, DEFAULT_ZONE, { from: firstDay, to: today })
  // Preserve Android's daily slot IDs without awarding thresholds crossed before opt-in.
  const previous = days.has(firstDay)
    ? focusDays(focus, Math.min(since, through), DEFAULT_ZONE, { from: firstDay, to: firstDay }).get(firstDay)?.ms ?? 0 : 0
  const priorSlots = new Set(slots(Math.floor(previous / 60_000)).map(([key]) => key))
  const goals = focus.days.filter(d => completeDay(d, now) && d.day < today)
  const complete = new Map(goals.map(d => [d.day, d]))
  for (const day of new Set([...days.keys(), ...complete.keys()])) {
    if (day < firstDay) continue
    const entries = slots(Math.floor((days.get(day)?.ms ?? 0) / 60_000))
    const d = complete.get(day)
    if (d && goals.filter(prev => prev.day < d.day).length >= 7) {
      if (unlockGoal !== null && d.unlocks !== null && d.unlocks <= unlockGoal) entries.push(['unlock', 5, '解锁目标'])
      if (funGoalMin !== null && d.funSec !== null && d.funSec <= funGoalMin * 60) entries.push(['fun', 5, '娱乐目标'])
      if (bedtimeGoal && d.bedtimeMet === true) entries.push(['bedtime', 5, '睡前保护目标'])
    }
    let total = totals.get(day) ?? 0
    for (const [slot, pointsDelta, title] of entries) {
      const id = 'focus-v1:' + day + ':' + slot
      if (paid.has(id) || (day === firstDay && priorSlots.has(slot))) continue
      if (!enabled || total + pointsDelta > cap) continue
      credits.push(ledgerEntry({ id, sourceKey: id, dayKey: day, kind: 'earn', pointsDelta, title, createdAt: now }))
      paid.add(id)
      total += pointsDelta
    }
  }
  if (credits.length) rewards.ledger = mergeLedger(rewards.ledger, credits)
  local.focusLocal.paid = [...paid].sort()
  return credits.reduce((n,r) => n + r.pointsDelta, 0)
}

function revise(s: FocusSession, now: number) {
  s.opId = randomUUID()
  s.updatedAt = Math.max(now, s.updatedAt)
  s.revision++
}

export function closeExpired(data: FocusData, now: number) {
  const s = lastRound(data)
  if (s && s.endedAt === null && now >= timerDeadline(s)) {
    s.endedAt = s.endsAt
    revise(s, s.endsAt)
    return s
  }
}

export function accountFocus(docs: Documents, local: Settings, now: number, finished?: FocusSession) {
  const ended = finished ?? closeExpired(docs.focus, now)
  if (running(docs.focus, now) && local.focusTracker.runningStartedAt !== null) {
    stopFocus(local.focusTracker, Math.min(now, running(docs.focus, now)!.startedAt), docs.rewards)
  }
  settleRounds(docs, local, now)
  if (ended) {
    // A phone can already have posted the same slots. Count actual, still active
    // ledger entries crossed by this session only, excluding goal catch-ups.
    const before = focusDays(docs.focus, Math.min(now, ended.startedAt), DEFAULT_ZONE)
    const after = focusDays(docs.focus, Math.min(now, ended.endedAt!), DEFAULT_ZONE)
    const keys = new Set<string>()
    for (const [day,row] of after) {
      const prior = before.get(day)?.ms ?? 0
      if (row.ms <= prior) continue
      const existing = new Set(slots(Math.floor(prior / 60_000)).map(([k]) => k))
      for (const [slot] of slots(Math.floor(row.ms / 60_000))) {
        if (!existing.has(slot)) keys.add('focus-v1:' + day + ':' + slot)
      }
    }
    const points = docs.rewards.ledger.reduce((sum,r) =>
      sum + (r.revokedAt === null && r.sourceKey && keys.has(r.sourceKey) ? r.pointsDelta : 0),0)
    local.focusLocal.lastResult = { id: ended.id, at: ended.endedAt!, points }
  }
}

// Migrate a legacy timer once, including the portion already consumed before upgrade.
// Subsequent launches and sync passes must leave both the bank and LWW stamp untouched.
export function settleEntertainmentSettings(settings: FocusData['settings'], now: number): FocusData['settings'] {
  const started = (settings.entertainmentStartedAt ?? 0) > 0
  if (!started && !settings.peaceUntil && !settings.peacePausedRemainingMs && !settings.entertainmentBonusMs) return settings
  const day = dayKey(now, DEFAULT_ZONE)
  const quota = entertainmentQuotaState(settings, now, day)
  // Very old timers had only a deadline. Never discard a separately stored bank in that case.
  const bank = started ? quota.bankMs : Math.max(settings.entertainmentBankMs ?? 0, quota.bankMs)
  const next = { ...settings }
  delete next.entertainmentStartedAt
  delete next.entertainmentBonusMs
  delete next.peacePausedRemainingMs
  return focusSettings({
    ...next,
    peaceUntil: 0,
    peaceEndedAt: Math.max(now, settings.peaceEndedAt ?? 0),
    entertainmentDay: day,
    entertainmentUsedMs: quota.dailyUsedMs,
    entertainmentBankMs: bank,
    updatedAt: Math.max(now, settings.updatedAt + 1),
  }, '设置')
}

function normalizeGuardKeywords(raw: unknown) {
  if (!Array.isArray(raw)) throw Error('自定义关键词格式无效')
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const trimmed = string(item, '关键词').trim().slice(0, 60)
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
    if (out.length >= 20) break
  }
  return out
}

export function roundCommand(docs: Documents, local: Settings, now: number, raw: unknown, _legacyZone?: string) {
  const p = record(raw), data = docs.focus, prefs = local.focusLocal
  data.settings = settleEntertainmentSettings(data.settings, now)
  if (p.action === 'reviewConsent') {
    if (local.tasksFolded) throw Error('当前视图不可用')
    prefs.ai = boolean(p.ai)
    return
  }
  if (p.action === 'redeemPeace' || p.action === 'enterEntertainment' || p.action === 'resumePeace') {
    throw Error('已停用娱乐计时，无需兑换')
  }
  // The one-time migration above already released any old timer.
  if (p.action === 'exitEntertainment' || p.action === 'pausePeace' || p.action === 'endPeace') return

  const active = running(data, now)
  const expired = closeExpired(data, now)
  let finished = expired
  switch (p.action) {
    case 'settings': {
      if (local.tasksFolded) throw Error('当前视图不可用')
      const patch = record(p.settings)
      if (Object.keys(patch).some(key => !['enabled', 'cap', 'unlockGoal', 'funGoalMin', 'bedtimeGoal'].includes(key))) throw Error('无效的专注设置')
      const next = focusSettings({ ...data.settings, ...patch, updatedAt: Math.max(now, data.settings.updatedAt + 1) }, '设置')
      const changedGoal = next.unlockGoal !== data.settings.unlockGoal || next.funGoalMin !== data.settings.funGoalMin ||
        next.bedtimeGoal !== data.settings.bedtimeGoal
      if (changedGoal && (next.unlockGoal !== null || next.funGoalMin !== null || next.bedtimeGoal) && baseline(data, now).count < 7)
        throw Error('需要先观察 7 个完整日')
      data.settings = next
      prefs.ai = boolean(p.ai)
      break
    }
    case 'guard': {
      if (local.tasksFolded) throw Error('当前视图不可用')
      if (Object.hasOwn(p, 'guardEnabled')) {
        const guardEnabled = boolean(p.guardEnabled, '专注提醒')
        if (guardEnabled !== data.settings.guardEnabled) {
          delete local.mutedFocusId
          data.settings = focusSettings({ ...data.settings, guardEnabled, updatedAt: Math.max(now, data.settings.updatedAt + 1) })
        }
      }
      if (Object.hasOwn(p, 'guardX')) prefs.guardX = boolean(p.guardX, 'X 开关')
      if (Object.hasOwn(p, 'guardBilibili')) prefs.guardBilibili = boolean(p.guardBilibili, 'bilibili 开关')
      if (Object.hasOwn(p, 'guardKeywords')) prefs.guardKeywords = normalizeGuardKeywords(p.guardKeywords)
      break
    }
    case 'begin':
    case 'break': {
      if (active || local.focusTracker.runningStartedAt !== null) throw Error('请先结束当前计时')
      const rest = p.action === 'break'
      const minutes = rest ? 5 : p.minutes === null ? null : integer(p.minutes)
      if (minutes !== null && (minutes < 1 || minutes > 720)) throw Error('请输入 1 至 720 的整数分钟')
      const restrict = !rest && boolean(p.restrict)
      const startedAt = Math.max(now, (lastRound(data)?.startedAt ?? -1) + 1)
      if (startedAt > now + 1) throw Error('请检查设备时钟')
      data.sessions.push({ id: randomUUID(), kind: rest ? 'break' : 'focus', startedAt, minutes,
        endsAt: startedAt + (minutes === null ? hardLimit : minutes * 60_000), restrict, revision: 1, opId: randomUUID(), updatedAt: startedAt, endedAt: null })
      if (!rest) Object.assign(prefs, { lastMinutes: minutes, restrict })
      prefs.lastResult = null
      break
    }
    case 'extend':
    case 'end': {
      if (!active || active.id !== p.id || active.opId !== p.opId) {
        if (expired || p.action === 'end') break
        throw Error('本轮已更新或结束')
      }
      if (p.action === 'extend') {
        const extra = integer(p.minutes)
        if (!active.minutes || active.kind === 'break' || ![5,15,30].includes(extra) ||
            active.endsAt + extra * 60_000 > active.startedAt + hardLimit) throw Error('无法延长本轮')
        active.endsAt += extra * 60_000
      } else {
        active.endedAt = now
        finished = active
      }
      revise(active, now)
      break
    }
    case 'dismiss': prefs.lastResult = null; break
    default: throw Error('无效的专注操作')
  }
  accountFocus(docs, local, now, finished)
}

function decodeRemote(raw: unknown) {
  const input = record(raw)
  if (input.version !== 1 || !Array.isArray(input.sessions)) throw Error('专注数据格式无效')
  return focusDocument(input)
}
export function focusScope(service: FocusScopePort): CloudAdapter {
  return {
    id: 'focus', title: '专注与数字健康',
    snapshot: async () => service.focusSnapshot(),
    describe: raw => decodeRemote(raw).sessions.length + ' 轮计时',
    async reconcile(local, heads, _first, files, restore) {
      files.check()
      const now = service.clock()
      const data = decodeRemote(restore ?? local)
      closeExpired(data, now)
      // An explicit backup restore must never restart an old restriction.
      if (restore) {
        const s = running(data, now)
        if (s) { s.endedAt = now; revise(s, s.endedAt) }
      } else for (const head of heads) Object.assign(data, merge('focus', data, decodeRemote(head), now))
      closeExpired(data, now)
      data.settings = settleEntertainmentSettings(data.settings, now)
      return data
    },
    async apply(before, result, check) {
      check()
      if (canonical(before) === canonical(result) && canonical(before) === canonical(service.focusSnapshot())) return before
      return service.change((docs, local, now) => {
        check()
        if (canonical(docs.focus) !== canonical(before)) throw Error('编辑期间有新改动')
        const prior = lastRound(docs.focus)
        docs.focus = decodeRemote(result)
        docs.focus.settings = settleEntertainmentSettings(docs.focus.settings, now)
        const after = lastRound(docs.focus)
        accountFocus(docs, local, now, prior?.endedAt === null && after?.id === prior.id && after.endedAt !== null ? after : undefined)
        return docs.focus
      }, false, 'cloud')
    },
  }
}
