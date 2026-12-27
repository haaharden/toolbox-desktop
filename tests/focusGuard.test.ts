import { describe, expect, it, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { scratch } from './support'
import { TodoService } from '../plugins/todo/src/main/service'
import { extractBrowserPageTitle, matchGuardWindow } from '../apps/host/src/main/guardLogic'
import type { ActiveWindowInfo, GuardTargetConfig } from '../apps/host/src/main/guardLogic'
import { Win32WindowProbe } from '../apps/host/src/main/winWindowProbe'
import { documents, focusDocument, focusSettings, settingsDecoder, todo } from '../plugins/todo/src/model'
import { lastRound } from '../plugins/todo/src/contracts/focus'
import { merge } from '../plugins/todo/src/main/merge'
import { focusScope, roundCommand, settleEntertainmentSettings } from '../plugins/todo/src/main/focusRounds'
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

describe('retired entertainment timers', () => {
  const minute = 60_000
  const now = Date.parse('2026-12-18T02:00:00Z')
  const legacy = {
    guardEnabled: true,
    entertainmentDay: '2026-12-18',
    entertainmentUsedMs: 25 * minute,
    entertainmentBankMs: 20 * minute,
    entertainmentStartedAt: now,
    peaceUntil: now + 25 * minute,
    updatedAt: now,
  }

  it('rejects stale UI commands without charging or starting a timer', () => {
    const docs = {
      focus: focusDocument({}),
      todos: documents.todos({}),
      rewards: documents.rewards({}),
      journals: documents.journals({}),
      thoughts: documents.thoughts({}),
    }
    const local = settingsDecoder({})
    awardPoints(docs.rewards, 100, '测试加分', null, '2026-12-18', now)
    for (const action of ['enterEntertainment', 'redeemPeace', 'resumePeace']) {
      expect(() => roundCommand(docs, local, now, { action, minutes: 10, enter: true })).toThrow('已停用')
    }
    expect(() => roundCommand(docs, local, now, { action: 'settings', settings: { peaceUntil: now + minute }, ai: false })).toThrow()
    expect(rewardBalance(docs.rewards)).toBe(100)
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.rewards.ledger).toHaveLength(1)
  })

  it('keeps Dot review consent local and does not alter a focus round or its goals', () => {
    const docs = {
      focus: focusDocument({}),
      todos: documents.todos({}),
      rewards: documents.rewards({}),
      journals: documents.journals({}),
      thoughts: documents.thoughts({}),
    }
    const local = settingsDecoder({})
    roundCommand(docs, local, now, { action: 'begin', minutes: 25, restrict: false })
    const before = structuredClone(docs)
    roundCommand(docs, local, now + minute, { action: 'reviewConsent', ai: true })
    expect(local.focusLocal.ai).toBe(true)
    expect(docs).toEqual(before)
    roundCommand(docs, local, now + 2 * minute, { action: 'reviewConsent', ai: false })
    expect(local.focusLocal.ai).toBe(false)
    local.tasksFolded = true
    expect(() => roundCommand(docs, local, now + 3 * minute, { action: 'reviewConsent', ai: true })).toThrow()
    expect(local.focusLocal.ai).toBe(false)
  })

  it('settles a legacy active timer once using remaining daily time before touching the bank', () => {
    const settings = focusSettings(legacy)
    const cutoff = now + 10 * minute
    const done = settleEntertainmentSettings(settings, cutoff)
    expect(done).toMatchObject({
      guardEnabled: true, peaceUntil: 0, peaceEndedAt: cutoff, updatedAt: cutoff,
      entertainmentUsedMs: 30 * minute, entertainmentBankMs: 15 * minute,
    })
    expect(done.entertainmentStartedAt).toBeUndefined()
    expect(settleEntertainmentSettings(done, now + 86_400_000)).toBe(done)
    expect(settleEntertainmentSettings(settings, now + 60 * minute).entertainmentBankMs).toBe(0)
  })

  it('splits old sessions at midnight and preserves unused bank on pause or missing start', () => {
    const late = Date.parse('2026-12-18T15:50:00Z')
    const done = settleEntertainmentSettings(focusSettings({
      ...legacy, entertainmentStartedAt: late, peaceUntil: late + 25 * minute,
    }), late + 12 * minute)
    expect(done).toMatchObject({
      entertainmentDay: '2026-12-19', entertainmentUsedMs: 2 * minute, entertainmentBankMs: 15 * minute,
    })
    const paused = settleEntertainmentSettings(focusSettings({
      ...legacy, peaceUntil: 0, entertainmentStartedAt: undefined, peacePausedRemainingMs: 10 * minute,
    }), now)
    expect(paused.entertainmentBankMs).toBe(25 * minute)
    expect(paused.peacePausedRemainingMs).toBeUndefined()
    expect(settleEntertainmentSettings(paused, now + minute)).toBe(paused)
    const noStart = settleEntertainmentSettings(focusSettings({ ...legacy, entertainmentStartedAt: undefined }), now + 20 * minute)
    expect(noStart.entertainmentBankMs).toBe(20 * minute)
    expect(noStart.updatedAt).toBeGreaterThan(legacy.updatedAt)
  })

  it('remembers an immediate dismissal across restart and resume, without muting the next round', async () => {
    const guard = vi.fn()
    let mute!: (id: string) => Promise<void>
    const ctx = {
      dataDir: await scratch(),
      window: {
        attachFocusGuard: (remember: typeof mute) => {
          mute = remember
          return { update: guard, dispose: vi.fn() }
        },
      },
      registerHotkey: vi.fn(), emit: vi.fn(), notify: vi.fn(),
    } as unknown as PluginHostContext
    const first = new TodoService(ctx, () => now)
    await first.start()
    try {
      await first.rpc.focusRound({ action: 'guard', guardEnabled: true })
      await first.rpc.focusRound({ action: 'begin', minutes: 25, restrict: false })
      const active = lastRound(first.focusSnapshot())!
      expect(guard).toHaveBeenLastCalledWith(expect.objectContaining({ focusId: active.id }))
      await mute(active.id)
      expect(guard).toHaveBeenLastCalledWith(null)
    } finally { await first.stop() }
    guard.mockClear()
    let clock = now + minute
    const second = new TodoService(ctx, () => clock)
    await second.start()
    try {
      second.hostActivity('suspend')
      second.hostActivity('resume')
      const active = lastRound(second.focusSnapshot())!
      await second.rpc.focusRound({ action: 'extend', id: active.id, opId: active.opId, minutes: 5 })
      expect(guard.mock.calls.every(([state]) => state === null)).toBe(true)
      clock += 30 * minute
      await second.focusTick()
      await second.rpc.focusRound({ action: 'begin', minutes: 25, restrict: false })
      expect(guard).toHaveBeenLastCalledWith(expect.objectContaining({ focusId: lastRound(second.focusSnapshot())!.id }))
    } finally { await second.stop() }
  })

  it('keeps guard and HUD idle across restart, sync, resume and breaks, protecting only opted-in focus', async () => {
    const guard = vi.fn(), hud = vi.fn()
    let clock = now
    const ctx = {
      dataDir: await scratch(),
      window: {
        attachFocusGuard: () => ({ update: guard, dispose: vi.fn() }),
        attachFocusHud: () => ({ update: hud, dispose: vi.fn() }),
      },
      registerHotkey: vi.fn(), emit: vi.fn(), notify: vi.fn(),
    } as unknown as PluginHostContext
    const old = new TodoService(ctx, () => clock)
    await old.start()
    try {
      await old.change(docs => { docs.focus = focusDocument({ settings: legacy }) })
    } finally { await old.stop() }
    clock += 10 * minute
    const service = new TodoService(ctx, () => clock)
    await service.start()
    try {
      expect(service.focusSnapshot().settings).toMatchObject({ peaceUntil: 0, entertainmentBankMs: 15 * minute })
      service.hostActivity('suspend')
      service.hostActivity('resume')
      await service.focusTick()
      const adapter = focusScope(service)
      const before = service.focusSnapshot()
      const check = vi.fn()
      const remote = focusDocument({ settings: { ...legacy, updatedAt: clock + 1 } })
      const result = await adapter.reconcile(before, [remote], false, { check, names: () => [], read: vi.fn(), put: vi.fn() })
      await adapter.apply(before, result, check)
      const saved = service.focusSnapshot().settings
      expect(saved).toMatchObject({ peaceUntil: 0, entertainmentBankMs: 15 * minute })
      await service.rpc.focusRound({ action: 'break' })
      expect(guard.mock.calls.every(([state]) => state === null)).toBe(true)
      expect(hud.mock.calls.every(([state]) => state === null)).toBe(true)
      clock += 5 * minute
      await service.focusTick()
      await service.rpc.focusRound({ action: 'begin', minutes: 60, restrict: false })
      const active = lastRound(service.focusSnapshot())!
      expect(guard).toHaveBeenLastCalledWith(expect.objectContaining({ focusId: active.id, focusEndsAt: active.endsAt }))
      expect(hud).toHaveBeenLastCalledWith({ startedAt: clock, todaySeconds: 0 })
      await service.rpc.focusRound({ action: 'guard', guardEnabled: false })
      expect(guard).toHaveBeenLastCalledWith(null)
      await service.rpc.focusRound({ action: 'guard', guardEnabled: true })
      clock += 60 * minute
      await service.focusTick()
      expect(guard).toHaveBeenLastCalledWith(null)
      expect(hud).toHaveBeenLastCalledWith(null)
      expect(service.focusSnapshot().sessions).toHaveLength(2)
      expect(service.focusSnapshot().settings.entertainmentBankMs).toBe(saved.entertainmentBankMs)
    } finally { await service.stop() }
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

describe.runIf(process.platform === 'win32' && process.env.TOOLBOX_SKIP_NATIVE_PROBE !== '1')('Win32WindowProbe real Windows read-only integration', () => {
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
