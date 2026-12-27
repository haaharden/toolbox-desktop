import { randomUUID } from 'node:crypto'
import type { CloudAdapter } from '@toolbox/sdk'
import { entertainmentQuotaState, hardLimit, lastRound, running, timerDeadline } from '../contracts/focus'
import { dayKey } from '../dates'
import { boolean, DEFAULT_ZONE, focusDocument, focusSettings, integer, record, string } from '../model'
import type { Documents, FocusData, FocusSession, Settings } from '../model'
import { canonical, merge } from './merge'
import type { FocusScopePort } from './servicePorts'
import { stopFocus } from './focus'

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
  const active = running(docs.focus, now)
  if (active && local.focusTracker.runningStartedAt !== null) {
    stopFocus(local.focusTracker, Math.min(now, active.startedAt))
  }
  if (local.taskFocus && local.taskFocus.id !== active?.id) delete local.taskFocus
  if (ended) local.focusLocal.lastResult = { id: ended.id, at: ended.endedAt!, points: 0 }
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
      // The privacy view hides this switch. Never start a restriction from a
      // preference the user cannot inspect, including queued palette actions.
      const restrict = !rest && !local.tasksFolded && boolean(p.restrict)
      const startedAt = Math.max(now, (lastRound(data)?.startedAt ?? -1) + 1)
      if (startedAt > now + 1) throw Error('请检查设备时钟')
      data.sessions.push({ id: randomUUID(), kind: rest ? 'break' : 'focus', startedAt, minutes,
        endsAt: startedAt + (minutes === null ? hardLimit : minutes * 60_000), restrict, revision: 1, opId: randomUUID(), updatedAt: startedAt, endedAt: null })
      if (!rest) {
        prefs.lastMinutes = minutes
        if (!local.tasksFolded) prefs.restrict = restrict
      }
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
