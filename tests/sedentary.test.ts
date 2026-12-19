import { describe, expect, it } from 'vitest'
import {
  clampSedentaryInterval,
  DEFAULT_SEDENTARY_INTERVAL_MIN,
  MAX_SEDENTARY_INTERVAL_MIN,
  MIN_SEDENTARY_INTERVAL_MIN,
  SEDENTARY_LONG_IDLE_SEC,
  SEDENTARY_MAX_FOCUS_DELAY_MS,
  SEDENTARY_REST_MS,
  SEDENTARY_SNOOZE_MS,
  SedentaryStateMachine,
} from '../apps/host/src/main/sedentaryLogic'

const MIN = 60_000
const T0 = Date.parse('2026-12-19T09:00:00Z')

describe('SedentaryStateMachine', () => {
  it('clamps interval minutes and stays disabled with no timer when turned off', () => {
    expect(clampSedentaryInterval(50)).toBe(50)
    expect(clampSedentaryInterval(3)).toBe(MIN_SEDENTARY_INTERVAL_MIN)
    expect(clampSedentaryInterval(999)).toBe(MAX_SEDENTARY_INTERVAL_MIN)
    expect(clampSedentaryInterval(Number.NaN)).toBe(DEFAULT_SEDENTARY_INTERVAL_MIN)

    const m = new SedentaryStateMachine()
    m.configure({ enabled: false, intervalMinutes: 50 }, T0)
    const snap = m.evaluate({ now: T0 + 120 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(snap.phase).toBe('disabled')
    expect(m.nextCheckDelayMs(T0 + 120 * MIN)).toBeNull()
  })

  it('tracks active sitting, ignores short idle, and prompts at configured interval', () => {
    const m = new SedentaryStateMachine()
    m.configure({ enabled: true, intervalMinutes: 50 }, T0)

    // Short idle (90s < 180s) must NOT interrupt or reset sitting timer.
    let s = m.evaluate({ now: T0 + 20 * MIN, systemIdleSec: 90, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('sitting')
    expect(s.sittingStartedAt).toBe(T0)
    expect(s.sittingSeconds).toBe(20 * 60)

    // Just before 50 min: still sitting.
    s = m.evaluate({ now: T0 + 50 * MIN - 1_000, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('sitting')

    // At 50 min: transitions to prompt.
    s = m.evaluate({ now: T0 + 50 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('prompt')
    expect(s.sittingSeconds).toBe(50 * 60)
  })

  it('resets cleanly after long idle, lock/unlock, suspend/resume, and sleep gap without catch-up popups', () => {
    const m = new SedentaryStateMachine({ sleepGapMs: 180_000 })
    m.configure({ enabled: true, intervalMinutes: 50 }, T0)

    // Advance 45 min in regular steps
    let t = T0
    for (let i = 1; i <= 45; i++) {
      t += MIN
      expect(m.evaluate({ now: t, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('sitting')
    }

    // Long idle (>= 180s) -> away, then return -> fresh sitting from 0, no popup!
    t += MIN
    expect(m.evaluate({ now: t, systemIdleSec: SEDENTARY_LONG_IDLE_SEC, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('away')
    t += MIN
    let s = m.evaluate({ now: t, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('sitting')
    expect(s.sittingStartedAt).toBe(t)
    expect(s.sittingSeconds).toBe(0)

    // Lock screen after 40 min, unlock 2 hours later -> fresh sitting, NO catch-up popup!
    for (let i = 1; i <= 40; i++) {
      t += MIN
      m.evaluate({ now: t, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    }
    m.onLock(t)
    expect(m.snapshot(t).phase).toBe('away')
    t += 120 * MIN
    m.onUnlock(t)
    s = m.evaluate({ now: t, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('sitting')
    expect(s.sittingStartedAt).toBe(t)

    // Suspend & resume after 3 hours -> fresh sitting, NO catch-up popup!
    m.onSuspend(t + MIN)
    expect(m.snapshot(t + MIN).phase).toBe('away')
    t += 180 * MIN
    m.onResume(t)
    s = m.evaluate({ now: t, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('sitting')
    expect(s.sittingStartedAt).toBe(t)

    // Unexpected sleep gap (> 3 min between ticks without OS suspend event) -> resets instead of catching up!
    t += 60 * MIN
    s = m.evaluate({ now: t, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('sitting')
    expect(s.sittingStartedAt).toBe(t)
  })

  it('defers during focus until natural end or max 10-minute cap (including unlimited focus)', () => {
    // Case 1: Focus ends naturally after 4 minutes -> prompts immediately.
    const m1 = new SedentaryStateMachine()
    m1.configure({ enabled: true, intervalMinutes: 50 }, T0)
    let s = m1.evaluate({ now: T0 + 50 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: true, guardPromptOpen: false })
    expect(s.phase).toBe('deferred')
    expect(s.deferDeadline).toBe(T0 + 50 * MIN + SEDENTARY_MAX_FOCUS_DELAY_MS)

    s = m1.evaluate({ now: T0 + 54 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: true, guardPromptOpen: false })
    expect(s.phase).toBe('deferred')

    s = m1.evaluate({ now: T0 + 54 * MIN + 1_000, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('prompt')

    // Case 2: Unlimited focus stays active past 10-minute deferral cap -> prompts at 10-minute cap.
    const m2 = new SedentaryStateMachine()
    m2.configure({ enabled: true, intervalMinutes: 50 }, T0)
    m2.evaluate({ now: T0 + 50 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: true, guardPromptOpen: false })
    expect(m2.evaluate({ now: T0 + 59 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: true, guardPromptOpen: false }).phase).toBe('deferred')
    expect(m2.evaluate({ now: T0 + 60 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: true, guardPromptOpen: false }).phase).toBe('prompt')
  })

  it('avoids stacking when FocusGuard prompt is open and resumes when guard closes', () => {
    const m = new SedentaryStateMachine()
    m.configure({ enabled: true, intervalMinutes: 50 }, T0)

    // Guard prompt open at due time -> stays sitting, does NOT show sedentary prompt simultaneously.
    let s = m.evaluate({ now: T0 + 50 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: true })
    expect(s.phase).toBe('sitting')

    // Guard prompt closes -> sedentary prompt shows cleanly.
    s = m.evaluate({ now: T0 + 50 * MIN + 5_000, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('prompt')

    // Guard opens while sedentary prompt is showing -> sedentary yields and resumes once guard closes.
    s = m.evaluate({ now: T0 + 50 * MIN + 6_000, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: true })
    expect(s.phase).toBe('snoozed')
    s = m.evaluate({ now: T0 + 50 * MIN + 10_000, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(s.phase).toBe('prompt')
  })

  it('runs 3-minute rest countdown even while user is idle away from keyboard, notifies completion, and supports snooze & markActive', () => {
    const m = new SedentaryStateMachine()
    m.configure({ enabled: true, intervalMinutes: 50 }, T0)
    m.evaluate({ now: T0 + 50 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false })
    expect(m.snapshot(T0 + 50 * MIN).phase).toBe('prompt')

    // "5 分钟后" snooze -> fires 5 min later.
    const tSnooze = T0 + 50 * MIN
    m.snooze(tSnooze)
    expect(m.snapshot(tSnooze).phase).toBe('snoozed')
    expect(m.evaluate({ now: tSnooze + SEDENTARY_SNOOZE_MS - 1_000, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('snoozed')
    expect(m.evaluate({ now: tSnooze + SEDENTARY_SNOOZE_MS, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('prompt')

    // "开始休息 3 分钟" -> countdown continues even as systemIdleSec rises to 180s+!
    const tRest = tSnooze + SEDENTARY_SNOOZE_MS
    m.startRest(tRest)
    expect(m.snapshot(tRest)).toMatchObject({ phase: 'resting', restStartedAt: tRest, restEndsAt: tRest + SEDENTARY_REST_MS })
    expect(m.evaluate({ now: tRest + 120_000, systemIdleSec: 120, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('resting')

    // At 3:00 -> rest_done (stays visible even though systemIdleSec === 180).
    const tDone = tRest + SEDENTARY_REST_MS
    expect(m.evaluate({ now: tDone, systemIdleSec: 180, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('rest_done')
    expect(m.evaluate({ now: tDone + 30_000, systemIdleSec: 210, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('rest_done')

    // Clicking "继续工作" resets sitting clock cleanly to tAck.
    const tAck = tDone + 35_000
    m.finishRest(tAck)
    expect(m.snapshot(tAck)).toMatchObject({ phase: 'sitting', sittingStartedAt: tAck, sittingSeconds: 0 })

    // "刚活动过" resets sitting clock from any point.
    const tActive = tAck + 30 * MIN
    m.markActive(tActive)
    expect(m.snapshot(tActive)).toMatchObject({ phase: 'sitting', sittingStartedAt: tActive, sittingSeconds: 0 })
    expect(m.evaluate({ now: tActive + 49 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('sitting')
    expect(m.evaluate({ now: tActive + 50 * MIN, systemIdleSec: 0, locked: false, suspended: false, focusActive: false, guardPromptOpen: false }).phase).toBe('prompt')
  })
})
