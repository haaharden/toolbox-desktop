import { describe, expect, it } from 'vitest'
import {
  cooldownForStreak,
  extractBrowserPageTitle,
  GUARD_PASS_MS,
  GuardStateMachine,
  matchGuardWindow,
} from '../apps/host/src/main/guardLogic'
import type { ActiveWindowInfo, GuardTargetConfig } from '../apps/host/src/main/guardLogic'
import { Win32WindowProbe } from '../apps/host/src/main/winWindowProbe'
import { documents, focusDocument, focusSettings, settingsDecoder, todo } from '../plugins/todo/src/model'
import { merge } from '../plugins/todo/src/main/merge'
import { PEACE_MINUTE_OPTIONS, roundCommand } from '../plugins/todo/src/main/focusRounds'
import { awardPoints, rewardBalance } from '../plugins/todo/src/main/rewards'
import { allTaskSectionLabel, groupAllPendingTasks } from '../plugins/todo/src/domain/taskSchedule'
import { ranges } from '../plugins/todo/src/ui/tasks'

const defaultTargets: GuardTargetConfig = { x: true, bilibili: true, keywords: [] }

function makeWin(processName: string, title: string, hwnd = '1001', minimized = false): ActiveWindowInfo {
  return { hwnd, processName, title, minimized }
}

describe('focus contract v1 guard & peace settings', () => {
  it('applies defaults, validates bounds, ignores/tolerates unknown fields, and merges via LWW', () => {
    const empty = focusDocument({})
    expect(empty.settings).toEqual({
      updatedAt: 0,
      enabled: true,
      cap: 60,
      unlockGoal: null,
      funGoalMin: null,
      bedtimeGoal: false,
      guardEnabled: false,
      peaceUntil: 0,
      peaceCost: 40,
    })

    // Backward compat: legacy settings without guard fields
    const legacy = focusDocument({
      version: 1,
      sessions: [],
      settings: { updatedAt: 100, enabled: true, cap: 50, unlockGoal: null, funGoalMin: null, bedtimeGoal: false },
    })
    expect(legacy.settings.guardEnabled).toBe(false)
    expect(legacy.settings.peaceUntil).toBe(0)
    expect(legacy.settings.peaceCost).toBe(40)

    // Validation bounds
    expect(() => focusSettings({ peaceCost: 0 })).toThrow()
    expect(() => focusSettings({ peaceCost: 1001 })).toThrow()
    expect(() => focusSettings({ peaceCost: -10 })).toThrow()
    expect(() => focusSettings({ peaceCost: 12.5 })).toThrow()
    expect(() => focusSettings({ peaceUntil: -1 })).toThrow()
    expect(() => focusSettings({ guardEnabled: 'yes' })).toThrow()
    expect(focusSettings({ peaceCost: 1 }).peaceCost).toBe(1)
    expect(focusSettings({ peaceCost: 1000 }).peaceCost).toBe(1000)

    // Forward compat: unknown fields at top-level and nested objects must not fail decoding
    const withUnknown = {
      version: 1,
      futureTop: 'v2',
      sessions: [],
      settings: {
        updatedAt: 500,
        guardEnabled: true,
        peaceUntil: 1_797_470_000_000,
        peaceCost: 50,
        futureSetting: { nested: [1, 2] },
      },
    }
    const decodedPassThrough = focusDocument(withUnknown)
    expect(decodedPassThrough.settings.guardEnabled).toBe(true)
    expect(decodedPassThrough.settings.peaceCost).toBe(50)
    const decodedKnown = focusDocument(withUnknown, 'focus', true)
    expect(decodedKnown.futureTop).toBeUndefined()
    expect(decodedKnown.settings.futureSetting).toBeUndefined()
    expect(decodedKnown.settings.guardEnabled).toBe(true)

    // LWW merge of guard settings
    const a = focusDocument({ settings: { updatedAt: 200, guardEnabled: true, peaceUntil: 5000, peaceCost: 30 } })
    const b = focusDocument({ settings: { updatedAt: 300, guardEnabled: false, peaceUntil: 9000, peaceCost: 60 } })
    const ab = merge('focus', a, b, 1000)
    const ba = merge('focus', b, a, 1000)
    expect(ab).toEqual(ba)
    expect(ab.settings).toMatchObject({ updatedAt: 300, guardEnabled: false, peaceUntil: 9000, peaceCost: 60 })
  })
})

describe('pure top-level window title matcher', () => {
  it('matches X across Chrome, Edge (zero-width space & multi-page), Ego, Firefox, and unread badges', () => {
    const cases: Array<[string, string]> = [
      ['chrome', 'Home / X - Google Chrome'],
      ['chrome.exe', '主页 / X - Google Chrome'],
      ['chrome', '(3) Home / X - Google Chrome'],
      ['chrome', '(99+) Notifications / X - Google Chrome'],
      ['chrome', 'someone (@user) / X - Google Chrome'],
      ['chrome', 'X - Google Chrome'],
      ['chrome', 'Elon Musk on X: "hello world" - Google Chrome'],
      ['msedge', 'Home / X - 个人 - Microsoft\u200b Edge'],
      ['msedge', 'Home / X 和另外 5 个页面 - 个人 - Microsoft\u200b Edge'],
      ['msedge', 'Home / X and 3 more pages - Work - Microsoft Edge'],
      ['msedge', 'X - 个人 - Microsoft\u200b Edge'],
      ['msedge', '(12) 主页 / X 和另外 2 个页面 - Microsoft\u200b Edge'],
      ['ego', 'Notifications / X - Ego Browser'],
      ['ego', 'X 上的 Alexandr Wang：“Superintelligence is Arriving” / X - ego'],
      ['ego-browser', 'Home / X - Ego'],
      ['ego-lite', 'Home / X - ego-lite'],
      ['chromium', 'Home / X - Chromium'],
      ['zen', 'Home / X — Zen Browser'],
      ['firefox', 'Home / X — Mozilla Firefox'],
      ['brave', 'someone (@user) / X - Brave'],
    ]
    for (const [proc, title] of cases) {
      const hit = matchGuardWindow(makeWin(proc, title), defaultTargets)
      expect(hit, `${proc}: ${title}`).toMatchObject({ targetId: 'x', label: 'X', kind: 'browser' })
    }
    expect(
      matchGuardWindow(
        makeWin('ego', 'X 上的 Alexandr Wang：“Superintelligence is Arriving” / X - ego'),
        defaultTargets,
      ),
    ).toMatchObject({
      targetId: 'x',
      label: 'X',
      kind: 'browser',
      title: 'X 上的 Alexandr Wang：“Superintelligence is Arriving” / X',
    })
  })

  it('matches bilibili across browsers and desktop client', () => {
    const browserCases: Array<[string, string]> = [
      ['chrome', '某视频标题_哔哩哔哩_bilibili - Google Chrome'],
      ['chrome', '哔哩哔哩 (゜-゜)つロ 干杯~-bilibili - Google Chrome'],
      ['chrome', 'Some Video - bilibili - Google Chrome'],
      ['msedge', '动态-哔哩哔哩 - 个人 - Microsoft\u200b Edge'],
      ['msedge', '科技视频 - bilibili 和另外 4 个页面 - 个人 - Microsoft\u200b Edge'],
      ['msedge', 'Some Video - bilibili - Microsoft\u200b Edge'],
      ['firefox', '动态-哔哩哔哩 — Mozilla Firefox'],
      ['ego-browser', '热门视频_哔哩哔哩_bilibili - Ego Browser'],
    ]
    for (const [proc, title] of browserCases) {
      const hit = matchGuardWindow(makeWin(proc, title), defaultTargets)
      expect(hit, `${proc}: ${title}`).toMatchObject({ targetId: 'bilibili', label: 'bilibili', kind: 'browser' })
    }

    expect(matchGuardWindow(makeWin('bilibili', '哔哩哔哩'), defaultTargets))
      .toMatchObject({ targetId: 'bilibili', label: 'bilibili', kind: 'app' })
    expect(matchGuardWindow(makeWin('哔哩哔哩.exe', '哔哩哔哩'), defaultTargets))
      .toMatchObject({ targetId: 'bilibili', label: 'bilibili', kind: 'app' })
    expect(matchGuardWindow(makeWin('bilibili', '哔哩哔哩', '1001', true), defaultTargets)).toBeNull()
  })

  it('has zero false positives on excluded dev/system processes and unrelated browser pages', () => {
    const excluded = [
      'ToolboxNext', 'electron', 'Code', 'Cursor', 'orca', 'WindowsTerminal',
      'pwsh', 'powershell', 'cmd', 'devenv', 'idea64', 'explorer',
    ]
    for (const proc of excluded) {
      expect(matchGuardWindow(makeWin(proc, 'Home / X - 哔哩哔哩_bilibili'), defaultTargets), proc).toBeNull()
    }

    const benignBrowser = [
      'GitHub - user/toolbox - Google Chrome',
      'X - Design System Docs - Google Chrome',
      'React / Xcode Guide - Google Chrome',
      'New Tab - Microsoft\u200b Edge',
      '本地文档 - 个人 - Microsoft\u200b Edge',
    ]
    for (const title of benignBrowser) {
      expect(matchGuardWindow(makeWin('chrome', title), defaultTargets), title).toBeNull()
    }
  })

  it('respects per-target toggles and custom title keywords', () => {
    expect(matchGuardWindow(makeWin('chrome', 'Home / X - Google Chrome'), { x: false, bilibili: true, keywords: [] })).toBeNull()
    expect(matchGuardWindow(makeWin('bilibili', '哔哩哔哩'), { x: true, bilibili: false, keywords: [] })).toBeNull()
    expect(extractBrowserPageTitle('Music - YouTube - 个人 - Microsoft\u200b Edge', ['YouTube'])).toBe('Music - YouTube')
    expect(matchGuardWindow(makeWin('msedge', 'Music - YouTube - 个人 - Microsoft\u200b Edge'), { x: true, bilibili: true, keywords: ['YouTube'] }))
      .toMatchObject({ targetId: 'kw:youtube', label: 'YouTube', kind: 'browser' })
  })
})

describe('GuardStateMachine 1-minute pass, cooldown escalation, and peace mode', () => {
  it('enforces cooldown escalation, 1-minute pass, recheck, stop reset, and peace DND', () => {
    const machine = new GuardStateMachine()
    const matchX = matchGuardWindow(makeWin('chrome', 'Home / X - Google Chrome'), defaultTargets)!
    let now = 1_797_470_000_000
    const ctx = (overrides: Partial<{ now: number; dayKey: string; guardEnabled: boolean; peaceUntil: number; inBreak: boolean }> = {}) => ({
      now,
      dayKey: '2026-12-18',
      guardEnabled: true,
      peaceUntil: 0,
      inBreak: false,
      ...overrides,
    })

    // First hit: 3s cooldown
    const first = machine.evaluate(matchX, ctx())
    expect(first.action).toBe('show')
    if (first.action === 'show') {
      expect(first.prompt).toMatchObject({ reason: 'initial', cooldownSeconds: 8, todayCount: 1, continueStreak: 0 })
    }
    expect(() => machine.chooseContinue(now + 1000)).toThrow()

    // Continue after 8s -> 2-minute pass
    now += 8_000
    const pass1 = machine.chooseContinue(now)
    expect(pass1).toEqual({ passUntil: now + GUARD_PASS_MS, continueStreak: 1 })
    expect(machine.evaluate(matchX, ctx({ now: now + GUARD_PASS_MS - 1 })).action).toBe('none')

    // At 2 minutes -> recheck with 8s cooldown
    now += GUARD_PASS_MS
    const second = machine.evaluate(matchX, ctx())
    expect(second.action).toBe('show')
    if (second.action === 'show') {
      expect(second.prompt).toMatchObject({ reason: 'recheck', cooldownSeconds: 8, todayCount: 2, continueStreak: 1 })
    }
    now += 8_000
    expect(machine.chooseContinue(now)).toEqual({ passUntil: now + GUARD_PASS_MS, continueStreak: 2 })

    // Third time -> 10s cooldown
    now += GUARD_PASS_MS
    const third = machine.evaluate(matchX, ctx())
    expect(third.action).toBe('show')
    if (third.action === 'show') {
      expect(third.prompt).toMatchObject({ reason: 'recheck', cooldownSeconds: 8, todayCount: 3, continueStreak: 2 })
    }
    expect(cooldownForStreak(5)).toBe(8)

    // Clicking stop resets pass and streak, keeps todayCount
    const stopped = machine.chooseStop()
    expect(stopped?.targetId).toBe('x')
    now += 2_000
    const afterStop = machine.evaluate(matchX, ctx())
    expect(afterStop.action).toBe('show')
    if (afterStop.action === 'show') {
      expect(afterStop.prompt).toMatchObject({ reason: 'initial', cooldownSeconds: 8, todayCount: 4, continueStreak: 0 })
    }

    // Peace time closes open prompt and silences guard
    expect(machine.evaluate(matchX, ctx({ peaceUntil: now + 60_000 })).action).toBe('close')
    expect(machine.evaluate(matchX, ctx({ peaceUntil: now + 60_000 })).action).toBe('none')

    // Early end of peace resumes immediately
    const resumed = machine.evaluate(matchX, ctx({ peaceUntil: 0 }))
    expect(resumed.action).toBe('show')

    // Break round also silences guard
    expect(machine.evaluate(matchX, ctx({ inBreak: true })).action).toBe('close')
    expect(machine.evaluate(matchX, ctx({ inBreak: true })).action).toBe('none')
  })

  it('shares one pass, streak, and reminder count when switching between X and bilibili', () => {
    const machine = new GuardStateMachine()
    const x = matchGuardWindow(makeWin('chrome', 'Home / X - Google Chrome'), defaultTargets)!
    const bilibili = matchGuardWindow(makeWin('bilibili', '哔哩哔哩'), defaultTargets)!
    let now = 1_797_470_000_000
    const ctx = (overrides: Partial<{ now: number; dayKey: string }> = {}) => ({
      now,
      dayKey: '2026-12-18',
      guardEnabled: true,
      peaceUntil: 0,
      inBreak: false,
      ...overrides,
    })

    expect(machine.evaluate(x, ctx()).action).toBe('show')
    now += 8_000
    expect(machine.chooseContinue(now)?.passUntil).toBe(now + GUARD_PASS_MS)

    // Switching target during the shared pass must not create a second prompt.
    expect(machine.evaluate(bilibili, ctx({ now: now + GUARD_PASS_MS - 1 })).action).toBe('none')
    now += GUARD_PASS_MS
    const switched = machine.evaluate(bilibili, ctx())
    expect(switched).toMatchObject({ action: 'show', prompt: { targetId: 'bilibili', reason: 'recheck', todayCount: 2, continueStreak: 1 } })
  })
})

describe('peace redemption and early end ledger accounting', () => {
  it('supports arbitrary minutes >= 10, editable exchange rate, legacy default, and ends without refund', () => {
    const docs = {
      focus: focusDocument({}),
      todos: documents.todos({}),
      rewards: documents.rewards({}),
      journals: documents.journals({}),
      thoughts: documents.thoughts({}),
    }
    const local = settingsDecoder({})
    const now = 1_797_470_000_000

    // Insufficient balance and < 10 minutes rejected
    expect(PEACE_MINUTE_OPTIONS).toEqual([10, 20, 30, 60])
    expect(() => roundCommand(docs, local, now, { action: 'redeemPeace', minutes: 10 }, 'Asia/Shanghai')).toThrow('积分不足')
    expect(() => roundCommand(docs, local, now, { action: 'redeemPeace', minutes: 9 }, 'Asia/Shanghai')).toThrow('10 至 1440')
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.rewards.ledger).toHaveLength(0)

    // Earn 100 points
    awardPoints(docs.rewards, 100, '测试加分', null, '2026-12-18', now)
    expect(rewardBalance(docs.rewards)).toBe(100)

    // Redeem 15 min without enter -> stored in permanent bank without forcing entry
    const bankOnly = roundCommand(docs, local, now + 500, { action: 'redeemPeace', minutes: 15 }, 'Asia/Shanghai')
    expect(bankOnly).toMatchObject({ peaceUntil: 0, balance: 85, bankMs: 15 * 60_000, dailyRemainingMs: 30 * 60_000 })
    expect(docs.focus.settings.entertainmentBankMs).toBe(15 * 60_000)

    // Redeem 10 min with enter: true -> enters entertainment mode with 30m free + 25m bank = 55m
    const r1 = roundCommand(docs, local, now + 1000, { action: 'redeemPeace', minutes: 10, enter: true }, 'Asia/Shanghai')
    expect(r1).toMatchObject({ peaceUntil: now + 1000 + 55 * 60_000, balance: 75, bankMs: 25 * 60_000 })
    expect(docs.focus.settings.peaceUntil).toBe(now + 1000 + 55 * 60_000)
    expect(docs.focus.settings.entertainmentBankMs).toBe(25 * 60_000)
    const redeemRow = docs.rewards.ledger.find(row => row.kind === 'redeem' && row.pointsDelta === -10)
    expect(redeemRow).toMatchObject({
      kind: 'redeem',
      pointsDelta: -10,
      title: '安心玩 10 分钟',
      detail: '全局防沉迷免打扰 10 分钟',
      ruleId: null,
      rewardItemId: null,
    })
    expect(redeemRow?.sourceKey).toMatch(/^peace-play:/)

    // Consecutive redemption while active extends peaceUntil by +20m (55 + 20 = 75m)
    const r2 = roundCommand(docs, local, now + 5000, { action: 'redeemPeace', minutes: 20 }, 'Asia/Shanghai')
    expect(r2).toMatchObject({ peaceUntil: now + 1000 + 75 * 60_000, balance: 55, bankMs: 45 * 60_000 })

    // Omitted minutes keeps the legacy 30-minute action (75 + 30 = 105m).
    const r3 = roundCommand(docs, local, now + 6000, { action: 'redeemPeace' }, 'Asia/Shanghai')
    expect(r3).toMatchObject({ peaceUntil: now + 1000 + 105 * 60_000, balance: 25, bankMs: 75 * 60_000 })

    // Custom exchange rate: 10 min = 15 pts -> 10 min costs 15 pts, 11 min costs 17 pts
    roundCommand(docs, local, now + 6500, { action: 'guard', entertainmentUnitMinutes: 10, entertainmentPricePoints: 15 }, 'Asia/Shanghai')
    expect(docs.focus.settings.entertainmentUnitMinutes).toBe(10)
    expect(docs.focus.settings.entertainmentPricePoints).toBe(15)
    const r4 = roundCommand(docs, local, now + 7000, { action: 'redeemPeace', minutes: 10 }, 'Asia/Shanghai')
    expect(r4).toMatchObject({ balance: 10 })
    expect(() => roundCommand(docs, local, now + 7500, { action: 'redeemPeace', minutes: 10 }, 'Asia/Shanghai')).toThrow('积分不足')

    // Exiting entertainment mode preserves unused quota, increments updatedAt, no refund
    const prevUpdatedAt = docs.focus.settings.updatedAt
    roundCommand(docs, local, now + 8000, { action: 'endPeace' }, 'Asia/Shanghai')
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.focus.settings.updatedAt).toBeGreaterThan(prevUpdatedAt)
    expect(docs.focus.settings.entertainmentUsedMs).toBe(7000)
    expect(docs.focus.settings.entertainmentBankMs).toBe(85 * 60_000)
    expect(rewardBalance(docs.rewards)).toBe(10)
  })

  it('consumes daily free quota first, persists redeemed bank across midnight, splits running sessions, and settles expiry', () => {
    const docs = {
      focus: focusDocument({}),
      todos: documents.todos({}),
      rewards: documents.rewards({}),
      journals: documents.journals({}),
      thoughts: documents.thoughts({}),
    }
    const local = settingsDecoder({})
    const day1 = Date.parse('2026-12-18T02:00:00Z') // 10:00 Asia/Shanghai
    awardPoints(docs.rewards, 100, '测试加分', null, '2026-12-18', day1)

    // Enter with free 30-min quota
    const entered = roundCommand(docs, local, day1, { action: 'enterEntertainment' }, 'Asia/Shanghai')
    expect(entered).toEqual({
      peaceUntil: day1 + 30 * 60_000,
      remainingMs: 30 * 60_000,
      totalMs: 30 * 60_000,
    })

    // Exit after 5 min -> 25 min preserved
    const exited = roundCommand(docs, local, day1 + 5 * 60_000, { action: 'exitEntertainment' }, 'Asia/Shanghai')
    expect(exited).toEqual({
      peaceUntil: 0,
      remainingMs: 25 * 60_000,
      totalMs: 30 * 60_000,
    })
    expect(docs.focus.settings.peaceEndedAt).toBe(day1 + 5 * 60_000)

    // Redeem +20 min into bank (stays inactive), then re-enter -> 25m free + 20m bank = 45m
    const reenteredAt = day1 + 15 * 60_000
    roundCommand(docs, local, day1 + 10 * 60_000, { action: 'redeemPeace', minutes: 20 }, 'Asia/Shanghai')
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.focus.settings.entertainmentBankMs).toBe(20 * 60_000)
    const reentered = roundCommand(docs, local, reenteredAt, { action: 'enterEntertainment' }, 'Asia/Shanghai')
    expect(reentered).toEqual({
      peaceUntil: reenteredAt + 45 * 60_000,
      remainingMs: 45 * 60_000,
      totalMs: 50 * 60_000,
    })

    // Use 30 min (consumes remaining 25m daily free FIRST, then 5m of bank -> 15m bank left!)
    roundCommand(docs, local, reenteredAt + 30 * 60_000, { action: 'exitEntertainment' }, 'Asia/Shanghai')
    expect(docs.focus.settings.entertainmentUsedMs).toBe(30 * 60_000)
    expect(docs.focus.settings.entertainmentBankMs).toBe(15 * 60_000)

    // Next day: daily free quota resets to fresh 30m, unused daily expired, AND 15m bank persisted!
    const day2 = Date.parse('2026-12-19T02:00:00Z')
    const day2Enter = roundCommand(docs, local, day2, { action: 'enterEntertainment' }, 'Asia/Shanghai')
    expect(day2Enter).toEqual({
      peaceUntil: day2 + 45 * 60_000,
      remainingMs: 45 * 60_000,
      totalMs: 45 * 60_000,
    })

    // Let session expire naturally -> explicit settlement writes peaceUntil=0, used=30m, bank=0, updatedAt bumped!
    const afterExpiry = day2 + 46 * 60_000
    const prevStamp = docs.focus.settings.updatedAt
    roundCommand(docs, local, afterExpiry, { action: 'enterEntertainment' }, 'Asia/Shanghai')
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.focus.settings.entertainmentUsedMs).toBe(30 * 60_000)
    expect(docs.focus.settings.entertainmentBankMs).toBe(0)
    expect(docs.focus.settings.entertainmentStartedAt).toBeUndefined()
    expect(docs.focus.settings.updatedAt).toBeGreaterThan(prevStamp)

    // Midnight rollover split while running: 23:50 with 5m free + 20m bank -> exit at 00:02 -> 2m day3 free used, 15m bank left!
    const lateDocs = {
      focus: focusDocument({
        settings: {
          updatedAt: 100,
          entertainmentDay: '2026-12-18',
          entertainmentUsedMs: 25 * 60_000,
          entertainmentBankMs: 20 * 60_000,
          entertainmentStartedAt: Date.parse('2026-12-18T15:50:00Z'), // 23:50 Asia/Shanghai
          peaceUntil: Date.parse('2026-12-18T16:15:00Z'), // 00:15 Asia/Shanghai
        },
      }),
      todos: documents.todos({}),
      rewards: documents.rewards({}),
      journals: documents.journals({}),
      thoughts: documents.thoughts({}),
    }
    const splitExit = roundCommand(lateDocs, local, Date.parse('2026-12-18T16:02:00Z'), { action: 'exitEntertainment' }, 'Asia/Shanghai')
    expect(splitExit).toEqual({
      peaceUntil: 0,
      remainingMs: 43 * 60_000,
      totalMs: 45 * 60_000,
    })
    expect(lateDocs.focus.settings.entertainmentDay).toBe('2026-12-19')
    expect(lateDocs.focus.settings.entertainmentUsedMs).toBe(2 * 60_000)
    expect(lateDocs.focus.settings.entertainmentBankMs).toBe(15 * 60_000)
  })
})

describe('Todo 所有 (future) tab labeling and section grouping', () => {
  it('labels third tab as 所有 and groups all pending tasks chronologically including overdue and today', () => {
    expect(ranges).toEqual({ today: '今日', week: '周任务', future: '所有', habits: '习惯' })

    const today = '2026-12-18'
    expect(allTaskSectionLabel('2026-12-15', today)).toBe('往日')
    expect(allTaskSectionLabel('2026-12-18', today)).toBe('今天')
    expect(allTaskSectionLabel('2026-12-19', today)).toBe('明天')
    expect(allTaskSectionLabel('2026-12-23', today)).toBe('近七日')
    expect(allTaskSectionLabel('2026-12-30', today)).toBe('本月')
    expect(allTaskSectionLabel('2027-01-10', today)).toBe('更远 · 2027-01')
    expect(allTaskSectionLabel(null, today)).toBe('未定日期')

    const items = [
      todo({ id: 'undated', text: '无日期', planScope: 'backlog', planTarget: null, createdAt: 1 }),
      todo({ id: 'far', text: '明年初', planScope: 'day', planTarget: '2027-01-10', createdAt: 2 }),
      todo({ id: 'month', text: '月底', planScope: 'day', planTarget: '2026-12-30', createdAt: 3 }),
      todo({ id: 'week', text: '近七日项', planScope: 'day', planTarget: '2026-12-23', createdAt: 4 }),
      todo({ id: 'tomorrow', text: '明天项', planScope: 'day', planTarget: '2026-12-19', createdAt: 5 }),
      todo({ id: 'today', text: '今天项', planScope: 'day', planTarget: '2026-12-18', createdAt: 6 }),
      todo({ id: 'past', text: '往日项', planScope: 'day', planTarget: '2026-12-16', createdAt: 7 }),
    ]
    const sections = groupAllPendingTasks(items, today)
    expect([...sections.keys()]).toEqual(['往日', '今天', '明天', '近七日', '本月', '更远 · 2027-01', '未定日期'])
    expect(sections.get('今天')?.map(t => t.id)).toEqual(['today'])
    expect(sections.get('往日')?.map(t => t.id)).toEqual(['past'])
  })
})

async function waitProcessExit(pid: number, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') return true
      throw err
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return false
}

describe.runIf(process.platform === 'win32')('Win32WindowProbe real Windows read-only integration', () => {
  it('starts via -EncodedCommand, reuses resident PowerShell process, inspects read-only, and exits cleanly without orphans', async () => {
    const probe = new Win32WindowProbe()
    try {
      const t0 = Date.now()
      const first = await probe.getActiveWindow()
      const firstMs = Date.now() - t0
      const pid1 = probe.pid
      expect(pid1).toBeTypeOf('number')
      expect(pid1!).toBeGreaterThan(0)
      expect(firstMs).toBeLessThan(10_000)
      if (first !== null) {
        expect(first.hwnd).toMatch(/^-?\d+$/)
        expect(typeof first.processName).toBe('string')
        expect(typeof first.title).toBe('string')
        expect(typeof first.minimized).toBe('boolean')
      }

      // Second call reuses the exact same resident powershell.exe child and responds quickly.
      const t1 = Date.now()
      const second = await probe.getActiveWindow()
      const secondMs = Date.now() - t1
      expect(probe.pid).toBe(pid1)
      expect(secondMs).toBeLessThan(2_000)
      if (second !== null) {
        expect(second.hwnd).toMatch(/^-?\d+$/)
        expect(typeof second.processName).toBe('string')
        expect(typeof second.title).toBe('string')
        expect(typeof second.minimized).toBe('boolean')
      }

      // Read-only inspectWindow must return matching hwnd when a foreground window is present.
      const sample = second ?? first
      if (sample) {
        const inspected = await probe.inspectWindow(sample.hwnd)
        expect(probe.pid).toBe(pid1)
        expect(inspected).not.toBeNull()
        expect(inspected!.hwnd).toBe(sample.hwnd)
        expect(typeof inspected!.processName).toBe('string')
        expect(typeof inspected!.title).toBe('string')
        expect(typeof inspected!.minimized).toBe('boolean')
      }
      expect(await probe.inspectWindow('invalid-hwnd')).toBeNull()
      expect(probe.pid).toBe(pid1)

      // stopIdle terminates the child cleanly and allows a fresh restart on demand.
      probe.stopIdle()
      expect(probe.pid).toBeNull()
      expect(await waitProcessExit(pid1!)).toBe(true)

      await probe.getActiveWindow()
      const pid2 = probe.pid
      expect(pid2).toBeTypeOf('number')
      expect(pid2!).toBeGreaterThan(0)
      expect(pid2).not.toBe(pid1)

      // dispose terminates the child cleanly and prevents respawning.
      probe.dispose()
      expect(probe.pid).toBeNull()
      expect(await waitProcessExit(pid2!)).toBe(true)
      expect(await probe.getActiveWindow()).toBeNull()
      expect(probe.pid).toBeNull()
    } finally {
      probe.dispose()
    }
  }, 20_000)
})
