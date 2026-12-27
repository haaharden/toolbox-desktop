import { describe, expect, it } from 'vitest'
import { defaultPointsRules, decodeDocument, effectiveExerciseTiers, fitnessGoal, rewardItem, settingsDecoder, thought, todo } from '../plugins/todo/src/model'
import { todayThoughtProgress } from '../plugins/todo/src/contracts/dailyThought'
import { merge } from '../plugins/todo/src/main/merge'
import { saveDailyThought } from '../plugins/todo/src/main/reflections'
import { awardDailyExercisePoints, awardExerciseMinuteTier, awardPoints, catalogRewardSourceKey, customRewardSourceKey, defaultRewardData, EXERCISE_MINUTE_TIERS, redeem, redeemCustom, upsertRewardCatalog } from '../plugins/todo/src/main/rewards'
import { beginTaskFocus, finishStartFive, settleExpiredStartFive } from '../plugins/todo/src/main/startFive'

function docs() {
  return {
    todos: decodeDocument('todos', {}), thoughts: decodeDocument('thoughts', {}), journals: decodeDocument('journals', {}),
    rewards: { ...defaultRewardData(), pointsRules: { ...defaultPointsRules(), autoSince: 1 } }, focus: decodeDocument('focus', {}),
  }
}

describe('item 191 Windows candidate primitives', () => {
  it('keeps the frozen pointsRules JSON order and defaults', () => {
    expect(JSON.stringify(defaultPointsRules())).toBe('{"reflection":{"enabled":true,"points":15,"showInReflection":false},"dailyThought":{"enabled":true,"points":20,"showInReflection":true},"sedentaryRecovery":{"enabled":true,"points":5,"dailyLimit":2,"showInReflection":false},"activeStopScrolling":{"enabled":true,"points":5,"dailyLimit":1,"showInReflection":true},"focusReturn":{"enabled":true,"points":5,"dailyLimit":1,"showInReflection":true},"procrastinationStart5m":{"enabled":true,"points":5,"dailyLimit":3,"showInReflection":false},"tomorrowPlan":{"enabled":true,"points":3,"dailyLimit":1,"showInReflection":true}}')
  })

  it('saves explicit legacy daily thought answers idempotently without scoring', () => {
    const data = docs()
    saveDailyThought(data, '2026-12-20', 'yes', 1000)
    saveDailyThought(data, '2026-12-20', 'yes', 2000)
    expect(data.journals.entries).toMatchObject([{ id: 'daily-thought:2026-12-20', content: 'yes', updatedAt: 1000 }])
    expect(data.rewards.ledger).toEqual([])
    saveDailyThought(data, '2026-12-21', 'draft', 3000)
    expect(data.rewards.ledger.filter(row => row.sourceKey === 'daily-thought:2026-12-21')).toHaveLength(0)
  })

  it('preserves a pre-upgrade five-minute session, saves it once and never pays points', () => {
    const data = docs()
    const settings = settingsDecoder({})
    const task = todo({ id: 'task-1', text: '测试待办', createdAt: 1 })
    data.todos.todos.push(task)
    const session = { id: 'start-five:task-1:1000', todoId: task.id, startedAt: 1_000, endsAt: 301_000,
      status: 'running' as const, completedAt: null, formalFocus: false }
    settings.startFiveSessions = [session]
    settleExpiredStartFive(settings, 301_000)
    settleExpiredStartFive(settings, 302_000)
    expect(() => beginTaskFocus(data, settings, task, 302_000)).toThrow()
    finishStartFive(data, settings, session.id, 'formal', 302_000)
    finishStartFive(data, settings, session.id, 'formal', 303_000)
    expect(data.rewards.ledger).toEqual([])
    expect(settings.startFiveSessions?.find(row => row.id === session.id)).toMatchObject({ status: 'formal', formalFocus: true })
    expect(data.focus.sessions).toEqual([expect.objectContaining({ id: 'focus-start-5m:task-1:1000', minutes: 5, endedAt: 301_000 })])
  })

  it('supplements only the highest newly crossed daily exercise tier', () => {
    const data = docs()
    expect(awardExerciseMinuteTier(data.rewards, '2026-12-20', 15, EXERCISE_MINUTE_TIERS, 1)).toBe(5)
    expect(awardExerciseMinuteTier(data.rewards, '2026-12-20', 30, EXERCISE_MINUTE_TIERS, 2)).toBe(5)
    expect(awardExerciseMinuteTier(data.rewards, '2026-12-20', 30, EXERCISE_MINUTE_TIERS, 3)).toBe(0)
    expect(awardExerciseMinuteTier(data.rewards, '2026-12-20', 120, EXERCISE_MINUTE_TIERS, 4)).toBe(20)
    expect(data.rewards.ledger.filter(row => row.sourceKey?.startsWith('exercise-day:2026-12-20:tier:'))).toHaveLength(3)
  })

  it('rejects timed entertainment and keeps ordinary catalog and custom rewards idempotent', () => {
    const data = docs()
    upsertRewardCatalog(data.rewards, 1)
    awardPoints(data.rewards, 500, 'seed', 'test:seed', '2026-12-20', 1)
    expect(() => redeem(data.rewards, 'reward_short_video', '2026-12-20', 100)).toThrow('已停止兑换娱乐时间')
    expect(() => redeem(data.rewards, 'reward_game', '2026-12-20', 100)).toThrow('已停止兑换娱乐时间')
    expect(() => redeemCustom(data.rewards, '解锁', 20, true, 20, '2026-12-20', 100)).toThrow('已停止兑换娱乐时间')
    expect(data.rewards.ledger).toHaveLength(1)
    const item = data.rewards.rewards.find(row => row.id === 'reward_coffee')!
    const first = redeem(data.rewards, item.id, '2026-12-20', 100, { redemptionId: 'req-phone-1' })
    expect(redeem(data.rewards, item.id, '2026-12-20', 99_999, { redemptionId: 'req-phone-1' })).toBe(first)
    const catalogRow = data.rewards.ledger.find(row => row.id === first)!
    expect(catalogRow.sourceKey).toBe('reward-redeem:reward_coffee:req-phone-1')
    expect(data.rewards.ledger.filter(row => row.sourceKey === catalogRow.sourceKey)).toHaveLength(1)

    const custom = redeemCustom(data.rewards, '一次性观影', 30, false, 0, '2026-12-20', 200, {
      redemptionId: 'old-request-id', startedAt: 200, expiresAt: 0,
    })
    const customRetry = redeemCustom(data.rewards, '一次性观影', 30, false, 0, '2026-12-20', 201, {
      redemptionId: 'different-retry-id', startedAt: 201, expiresAt: 0,
    })
    expect(customRetry).toBe(custom)
    expect(data.rewards.ledger.filter(row => row.sourceKey === customRewardSourceKey('一次性观影', '2026-12-20'))).toHaveLength(1)
    expect(JSON.parse(data.rewards.ledger.find(row => row.id === custom)!.detail)).toMatchObject({
      content: '一次性观影', globalUnlock: false, durationMinutes: 0,
      startedAt: 200, expiresAt: 0, oneOff: true,
    })

    const localOnly = redeemCustom(data.rewards, '项目材料', 10, false, 0, '2026-12-20', 300, {
      redemptionId: 'local-only', startedAt: 300,
    })
    expect(JSON.parse(data.rewards.ledger.find(row => row.id === localOnly)!.detail)).toMatchObject({
      content: '项目材料', globalUnlock: false, durationMinutes: 0,
      startedAt: 300, expiresAt: 0, oneOff: true,
    })
  })

  it('keeps legacy reward defaults and deduplicates a retry of an earlier unlock', () => {
    const legacy = rewardItem({ id: 'legacy', name: '旧奖励', cost: 10, note: '旧备注', iconKey: 'gift', enabled: true, createdAt: 1, deletedAt: null })
    expect(legacy).toMatchObject({ globalUnlock: false, durationMinutes: 0, oneOff: false, content: '', updatedAt: 1 })
    expect(Object.keys(legacy)).toEqual(['id', 'name', 'cost', 'note', 'iconKey', 'globalUnlock', 'durationMinutes', 'enabled', 'oneOff', 'content', 'createdAt', 'updatedAt', 'deletedAt'])

    const data = docs()
    data.rewards.ledger.push({
      id: 'entitlement', kind: 'redeem', pointsDelta: -30, title: '短时视频 / 安心玩',
      detail: JSON.stringify({ content: '', cost: 30, globalUnlock: true, durationMinutes: 20,
        startedAt: 100, expiresAt: 1_200_100, redemptionId: catalogRewardSourceKey('reward_short_video', 'req-phone-1'), oneOff: false }),
      ruleId: null, rewardItemId: 'reward_short_video', dayKey: '2026-12-20',
      sourceKey: catalogRewardSourceKey('reward_short_video', 'req-phone-1'), createdAt: 100, revokedAt: null,
    })
    upsertRewardCatalog(data.rewards, 1)
    expect(redeem(data.rewards, 'reward_short_video', '2026-12-20', 200, { redemptionId: 'req-phone-1' })).toBe('entitlement')
    expect(data.rewards.ledger).toHaveLength(1)
    expect(data.focus.settings.peaceUntil).toBe(0)
  })

  it('merges pointsRules by updatedAt LWW, supports editable exercise tiers, and detects today thought progress', () => {
    const older = { ...defaultRewardData(), pointsRules: { ...defaultPointsRules(), reflection: { enabled: true, points: 25, showInReflection: false }, updatedAt: 100 } }
    const newer = { ...defaultRewardData(), pointsRules: { ...defaultPointsRules(), reflection: { enabled: false, points: 10, showInReflection: false }, updatedAt: 200 } }
    const merged = merge('rewards', older, newer, 300)
    expect(merged.pointsRules?.reflection).toEqual({ enabled: false, points: 10, showInReflection: false })

    const customGoal = fitnessGoal({ dailyTiers: [{ minutes: 45, points: 18 }, { minutes: 20, points: 8 }] })
    expect(effectiveExerciseTiers(customGoal)).toEqual([{ minutes: 20, points: 8 }, { minutes: 45, points: 18 }])

    const data = docs()
    const ts = Date.parse('2026-12-20T05:00:00Z')
    data.thoughts.thoughts.push(thought({ id: 'th-1', title: '系统架构思考', content: '精简模块', createdAt: ts, updatedAt: ts }))
    const progress = todayThoughtProgress(data, '2026-12-20', 'Asia/Shanghai')
    expect(progress.progressed).toBe(true)
    expect(progress.summary).toBe('推进《系统架构思考》')
  })

  it('awards editable per-minute daily exercise and anaerobic bonus idempotently', () => {
    const data = docs()
    const goal = fitnessGoal({})
    // 25 total min (20 anaerobic) -> 2*5 = +10 rate + 10 anaerobic = +20
    expect(awardDailyExercisePoints(data.rewards, '2026-12-21', 25, 20, goal, 100)).toBe(20)
    // Repeating same values awards 0
    expect(awardDailyExercisePoints(data.rewards, '2026-12-21', 25, 20, goal, 101)).toBe(0)
    // Increasing to 35 total min & 30 anaerobic awards only the 10-min rate diff (+5), anaerobic stays once/day
    expect(awardDailyExercisePoints(data.rewards, '2026-12-21', 35, 30, goal, 102)).toBe(5)
    expect(data.rewards.ledger.filter(r => r.sourceKey === 'exercise-day:2026-12-21:anaerobic')).toHaveLength(1)

    // Custom config: every 15 min +8, anaerobic >= 30 min +12
    const custom = fitnessGoal({ dailyRateEnabled: true, dailyUnitMinutes: 15, dailyUnitPoints: 8, anaerobicEnabled: true, anaerobicMinMinutes: 30, anaerobicPoints: 12 })
    expect(awardDailyExercisePoints(data.rewards, '2026-12-22', 30, 25, custom, 200)).toBe(16)
    expect(awardDailyExercisePoints(data.rewards, '2026-12-22', 45, 30, custom, 201)).toBe(20)

    // Disabled rules award 0
    const off = fitnessGoal({ dailyRateEnabled: false, anaerobicEnabled: false })
    expect(awardDailyExercisePoints(data.rewards, '2026-12-23', 60, 40, off, 300)).toBe(0)
  })
})
