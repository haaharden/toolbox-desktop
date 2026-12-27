import { describe, expect, it } from 'vitest'
import { defaultPointsRules, decodeDocument, focusSettings, rewardItem } from '../plugins/todo/src/model'
import { merge } from '../plugins/todo/src/main/merge'
import { awardPointRule, awardPoints, defaultRewardData, manualEarn, upsertRewardCatalog } from '../plugins/todo/src/main/rewards'
import { roundCommand } from '../plugins/todo/src/main/focusRounds'
import { saveDailyThought } from '../plugins/todo/src/main/reflections'
import { baseline } from '../plugins/todo/src/contracts/focus'
import { weeklyReport } from '../plugins/todo/src/contracts/weeklyReport'
import { reflectionMetrics } from '../plugins/todo/src/contracts/focusReport'
import { warnings } from '../plugins/todo/src/diet/shared'
import { startFiveFocusSessionId } from '../plugins/todo/src/contracts/focusApps'
import { settingsDecoder } from '../plugins/todo/src/model'

function emptyDocs() {
  return {
    todos: decodeDocument('todos', {}),
    thoughts: decodeDocument('thoughts', {}),
    journals: decodeDocument('journals', {}),
    rewards: defaultRewardData(),
    focus: decodeDocument('focus', {}),
  }
}

describe('cross-platform parity regressions', () => {
  it('cancels default manual dailyLimit and removes sedentary rule from catalog', () => {
    const docs = emptyDocs()
    upsertRewardCatalog(docs.rewards, 100)
    expect(docs.rewards.rules.some(r => r.id === 'rule_manual_stop_sedentary')).toBe(false)
    expect(docs.rewards.rules.filter(r => r.triggerKind === 'manual_action' && r.points > 0).every(r => r.dailyLimit === null)).toBe(true)
    expect(docs.rewards.rules.find(r => r.id === 'rule_penalty_fingers')?.enabled).toBe(false)
    expect(docs.rewards.rules.find(r => r.id === 'rule_penalty_posture')?.enabled).toBe(false)
    for (let i = 0; i < 10; i++) {
      manualEarn(docs.rewards, 'rule_manual_study', '2026-12-21', 1000 + i)
    }
    expect(docs.rewards.ledger.filter(r => r.ruleId === 'rule_manual_study')).toHaveLength(10)
  })

  it('unifies pointsRules ruleId without prefix and counts legacy prefixed entries toward dailyLimit', () => {
    const docs = emptyDocs()
    docs.rewards.ledger.push({
      id: 'legacy-desktop-1',
      kind: 'earn',
      pointsDelta: 5,
      title: '启动 5 分钟',
      detail: '',
      ruleId: 'points-rule:procrastinationStart5m',
      rewardItemId: null,
      dayKey: '2026-12-21',
      sourceKey: 'focus-start-5m:task-a:1',
      createdAt: 1,
      revokedAt: null,
    })
    docs.rewards.pointsRules = {
      ...defaultPointsRules(),
      autoSince: 1,
      procrastinationStart5m: { enabled: true, points: 5, dailyLimit: 2, showInReflection: false },
    }
    awardPointRule(docs.rewards, 'procrastinationStart5m', 'focus-start-5m:task-b:2', '2026-12-21', 2, '启动 5 分钟')
    awardPointRule(docs.rewards, 'procrastinationStart5m', 'focus-start-5m:task-c:3', '2026-12-21', 3, '启动 5 分钟')
    const active = docs.rewards.ledger.filter(r => r.revokedAt === null)
    expect(active).toHaveLength(2)
    expect(active.find(r => r.sourceKey === 'focus-start-5m:task-b:2')?.ruleId).toBe('procrastinationStart5m')
  })

  it('preserves unknown fields inside pointsRules and converges absent vs updatedAt:0 identically', () => {
    const absent = decodeDocument('rewards', { version: 1 })
    const custom = decodeDocument('rewards', {
      version: 1,
      pointsRules: {
        ...defaultPointsRules(),
        reflection: { enabled: false, points: 15, showInReflection: false, futureFlag: true },
        extraMeta: 'keep',
      },
    })
    const ab = merge('rewards', absent, custom, 100)
    const ba = merge('rewards', custom, absent, 100)
    expect(ab.pointsRules).toEqual(ba.pointsRules)
    expect((ab.pointsRules as unknown as Record<string, unknown>).extraMeta).toBe('keep')
    expect((ab.pointsRules?.reflection as unknown as Record<string, unknown>).futureFlag).toBe(true)
  })

  it('does not resurrect cleared optional dailyTiers during merge', () => {
    const older = decodeDocument('rewards', {
      version: 1,
      fitnessGoal: { version: 1, updatedAt: 100, dailyTiers: [{ minutes: 15, points: 5 }] },
    })
    const newer = decodeDocument('rewards', {
      version: 1,
      fitnessGoal: { version: 2, updatedAt: 200 },
    })
    const merged = merge('rewards', older, newer, 300)
    expect(merged.fitnessGoal?.dailyTiers).toBeUndefined()
  })

  it('retains legacy redemptions without opening a new timed session', () => {
    const docs = emptyDocs()
    const local = settingsDecoder({})
    const now = 1_700_000_000_000
    awardPoints(docs.rewards, 100, 'seed', 'seed:1', '2026-12-21', now)
    docs.rewards.ledger.push({
      id: 'entitlement-1',
      kind: 'redeem',
      pointsDelta: -20,
      title: '短时视频',
      detail: JSON.stringify({
        content: '', cost: 20, globalUnlock: true, durationMinutes: 20,
        startedAt: now, expiresAt: now + 20 * 60_000, redemptionId: 'r1', oneOff: false,
      }),
      ruleId: null,
      rewardItemId: 'reward_short_video',
      dayKey: '2026-12-21',
      sourceKey: 'reward-redeem:reward_short_video:r1',
      createdAt: now,
      revokedAt: null,
    })
    docs.focus.settings = focusSettings({ ...docs.focus.settings, peaceUntil: now + 20 * 60_000, updatedAt: now })
    roundCommand(docs, local, now + 1000, { action: 'endPeace' }, 'Asia/Shanghai')
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.focus.settings.peaceEndedAt).toBe(now + 1000)
    expect(merge('rewards', docs.rewards, defaultRewardData(), now + 2000).ledger).toContainEqual(docs.rewards.ledger[1])
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(rewardItem({ id: 'r', name: 'x', cost: 1, globalUnlock: true, durationMinutes: 0 }).durationMinutes).toBe(0)
  })

  it('preserves earlier and later timed redemptions as history only', () => {
    const docs = emptyDocs()
    const local = settingsDecoder({})
    const now = 1_797_500_000_000
    docs.rewards.ledger.push({
      id: 'old-peace',
      kind: 'redeem',
      pointsDelta: -20,
      title: '短时视频 / 安心玩',
      detail: JSON.stringify({
        content: '', cost: 20, globalUnlock: true, durationMinutes: 20,
        startedAt: now, expiresAt: now + 20 * 60_000, redemptionId: 'old', oneOff: false,
      }),
      ruleId: null,
      rewardItemId: 'reward_short_video',
      dayKey: '2026-12-21',
      sourceKey: 'reward-redeem:reward_short_video:old',
      createdAt: now,
      revokedAt: null,
    })
    docs.focus.settings = focusSettings({ ...docs.focus.settings, peaceUntil: now + 20 * 60_000, updatedAt: now })
    roundCommand(docs, local, now + 5 * 60_000, { action: 'pausePeace' }, 'Asia/Shanghai')
    expect(docs.focus.settings.peaceUntil).toBe(0)
    expect(docs.focus.settings.entertainmentUsedMs).toBe(15 * 60_000)

    docs.rewards.ledger.push({
      id: 'new-peace',
      kind: 'redeem',
      pointsDelta: -10,
      title: '短时视频 / 安心玩',
      detail: JSON.stringify({
        content: '', cost: 10, globalUnlock: true, durationMinutes: 10,
        startedAt: now + 7 * 60_000, expiresAt: now + 17 * 60_000, redemptionId: 'new', oneOff: false,
      }),
      ruleId: null,
      rewardItemId: 'reward_short_video',
      dayKey: '2026-12-21',
      sourceKey: 'reward-redeem:reward_short_video:new',
      createdAt: now + 7 * 60_000,
      revokedAt: null,
    })
    const merged = merge('rewards', docs.rewards, defaultRewardData(), now + 8 * 60_000)
    expect(merged.ledger.map(entry => entry.id).sort()).toEqual(['new-peace', 'old-peace'])
    expect(docs.focus.settings.peaceUntil).toBe(0)
  })

  it('replaces tombstoned daily-thought entry instead of creating duplicate IDs', () => {
    const docs = emptyDocs()
    docs.journals.entries.push({
      id: 'daily-thought:2026-12-21',
      dateKey: '2026-12-21',
      title: 'old',
      content: 'no',
      mood: null,
      energyLevel: null,
      tomorrowOneThing: '',
      topicId: null,
      createdAt: 1,
      updatedAt: 2,
      deletedAt: 2,
    })
    saveDailyThought(docs, '2026-12-21', 'yes', 10, 'new thought')
    expect(docs.journals.entries.filter(e => e.id === 'daily-thought:2026-12-21')).toHaveLength(1)
    expect(docs.journals.entries[0]?.deletedAt).toBeNull()
  })

  it('normalizes dailyCheckins exerciseItems whitespace and newlines', () => {
    const decoded = decodeDocument('journals', {
      version: 1,
      dailyCheckins: [{ id: 'daily-checkin:2026-12-21', dateKey: '2026-12-21', exerciseItems: ' 跑步\r\n拉伸 ', createdAt: 1, updatedAt: 1, deletedAt: null }],
    })
    expect(decoded.dailyCheckins[0]?.exerciseItems).toBe('跑步\n拉伸')
  })

  it('counts count-up focus sessions accurately, matches X precisely, and avoids double-counting peace redemptions', () => {
    const docs = emptyDocs()
    const start = Date.parse('2026-12-20T01:00:00+08:00')
    const end = Date.parse('2026-12-20T02:00:00+08:00')
    docs.focus.sessions.push({
      id: startFiveFocusSessionId('t 1/2', start),
      kind: 'focus',
      startedAt: start,
      minutes: null,
      endsAt: start + 43_200_000,
      restrict: false,
      revision: 1,
      opId: 'op-1',
      updatedAt: end,
      endedAt: end,
    })
    docs.focus.days.push({
      day: '2026-12-20',
      zone: 'Asia/Shanghai',
      updatedAt: Date.parse('2026-12-21T00:01:00+08:00'),
      complete: true,
      screenSec: 600,
      funSec: 600,
      unlocks: 10,
      giveUps: 0,
      longestSec: 120,
      focusOpens: 0,
      bedtimeMet: true,
      hourlyFunSec: null,
      apps: [
        { name: 'Firefox', seconds: 3600, opens: 20, giveUps: 0 },
        { name: 'Excel', seconds: 3600, opens: 15, giveUps: 0 },
        { name: 'X', seconds: 600, opens: 3, giveUps: 0 },
      ],
    })
    docs.rewards.ledger.push({
      id: 'peace-1',
      kind: 'redeem',
      pointsDelta: -10,
      title: '安心玩 10 分钟',
      detail: '全局防沉迷免打扰 10 分钟',
      ruleId: null,
      rewardItemId: null,
      dayKey: '2026-12-20',
      sourceKey: 'peace-play:p1',
      createdAt: start,
      revokedAt: null,
    })
    const report = weeklyReport(docs, '2026-12-14', 'Asia/Shanghai', end + 86_400_000)!
    expect(report.current.focusMinutes).toBe(60)
    expect(report.current.formalFocusCount).toBe(1)
    expect(report.current.computerOpens).toBe(3)
    expect(report.current.computerMinutes).toBe(10)
    const daily = reflectionMetrics(docs, '2026-12-20', end + 86_400_000)
    expect(daily.guardTriggers).toBe(0)
    expect(daily.guardReleases).toBe(1)
    expect(daily.computerOpens).toBe(3)
  })

  it('uses the most recent 7 complete days for focus baseline', () => {
    const docs = emptyDocs()
    for (let i = 1; i <= 10; i++) {
      const day = `2026-12-${String(i).padStart(2, '0')}`
      docs.focus.days.push({
        day, zone: 'Asia/Shanghai', updatedAt: Date.parse(`${day}T23:59:59+08:00`) + 2000,
        complete: true, screenSec: 100, funSec: i * 60, unlocks: i * 10, giveUps: 0,
        longestSec: 10, focusOpens: 0, bedtimeMet: true, hourlyFunSec: null, apps: [],
      })
    }
    const base = baseline(docs.focus, Date.parse('2026-12-15T12:00:00+08:00'), '2026-12-15')
    expect(base.count).toBe(7)
    expect(base.unlocks).toBe(70)
    expect(base.funMin).toBe(7)
  })

  it('matches diet warnings case-insensitively with prefixes while separating substitutes', () => {
    const items = [
      { id: 'bad', kind: 'minefield' as const, name: 'Onion', category: '', safety: 'avoid' as const, safeAmount: '', reaction: '', severity: 'high' as const, note: '', pinned: false, createdAt: 1, updatedAt: 1, deletedAt: null, extra: null },
    ]
    const recipe = {
      id: 'r1', name: 'Stir Fry', mealTags: ['lunch' as const], safety: 'caution' as const, safePortion: '',
      ingredients: ['onion 50g'], seasonings: [], steps: '', note: '', pinned: false, createdAt: 1, updatedAt: 1, deletedAt: null, extra: null,
    }
    expect(warnings(recipe, items)).toHaveLength(1)
    expect(warnings(recipe, items, true)).toHaveLength(0)
  })
})
