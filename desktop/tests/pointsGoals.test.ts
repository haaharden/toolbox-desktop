import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PluginActionBus, type CloudFiles, type PluginHostContext } from '@toolbox/sdk'
import { computeWeeklyExerciseProgress } from '../plugins/todo/src/contracts/dailyCheckins'
import { hiddenIds, visibleState } from '../plugins/todo/src/contracts/visibility'
import { isoWeekKey, isoWeekStart } from '../plugins/todo/src/dates'
import { MealStore } from '../plugins/todo/src/meals/main'
import { decodeDocument, defaultFitnessGoal, defaultMealReward, defaultPointsRules, documents } from '../plugins/todo/src/model'
import { merge } from '../plugins/todo/src/main/merge'
import { awardMealLogged, rewardBalance, revokeMealPoints, settleFitnessWeeks } from '../plugins/todo/src/main/rewards'
import { todoScope } from '../plugins/todo/src/main/cloud'
import { TodoService } from '../plugins/todo/src/main/service'
import { scratch } from './support'

const jpeg = Buffer.from([255, 216, 1, 2, 255, 217]).toString('base64')
const jpeg2 = Buffer.from([255, 216, 3, 4, 255, 217]).toString('base64')

function makeCtx(dataDir: string) {
  const bag = new Map<string, string>()
  const ctx: PluginHostContext = {
    pluginId: 'todo',
    hostApiLevel: 1,
    dataDir,
    actions: new PluginActionBus(),
    secrets: {
      get: async key => bag.get(key),
      set: async (key, value) => { bag.set(key, value) },
      delete: async key => { bag.delete(key) },
    },
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    registerHotkey: () => true,
    unregisterHotkeys: () => {},
    emit: vi.fn(),
    notify: vi.fn(),
    dismissNotifications: vi.fn(),
    cloud: { active: () => true, owns: () => true, edited: vi.fn(), open: vi.fn(), sync: async () => {} },
  }
  return ctx
}

async function createRig(dir: string, clock: () => number, zone = 'Asia/Shanghai') {
  const ctx = makeCtx(dir)
  const todo = new TodoService(ctx, clock, zone)
  const meals = new MealStore(ctx, join(dir, 'meals'))
  await meals.start()
  await todo.start()
  return {
    ctx,
    todo,
    meals,
    stop: async () => {
      await todo.stop()
      await meals.stop()
    },
  }
}

describe('archived meal points', () => {
  it('keeps old meal awards on retry, edit, photo attach, deletion, sync and restart', async () => {
    const dir = await scratch()
    let now = Date.parse('2026-12-10T04:00:00Z')
    const first = await createRig(dir, () => now)
    try {
      const reqId = '11112222333344445555666677778888'
      await first.todo.change((docs, settings) => {
        docs.rewards.pointsRules = { ...defaultPointsRules(), autoSince: 1 }
        docs.rewards.mealReward = { enabled: true, points: 6, updatedAt: now }
        const meal = { id: reqId, dateKey: '2026-12-10', mealType: 'lunch' as const }
        expect(awardMealLogged(docs, settings, meal, now)).toBe(true)
        expect(awardMealLogged(docs, settings, meal, now)).toBe(false)
      }, false, 'cloud')
      const history = structuredClone(first.todo.snapshot().docs.rewards.ledger)

      // Create text-card meal
      await first.meals.save({ requestId: reqId, capturedAt: now, mealType: 'lunch', note: '私密备注不应该进流水', jpeg, card: true })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(6)
      const entry = first.todo.snapshot().docs.rewards.ledger[0]!
      expect(entry).toMatchObject({
        id: `meal-log:${reqId}`,
        sourceKey: `meal:${reqId}:log`,
        kind: 'earn',
        pointsDelta: 6,
        title: '记录饮食 · 午餐',
        detail: '',
        dayKey: '2026-12-10',
        revokedAt: null,
      })

      // Duplicate requestId retry must NOT re-award
      await first.meals.save({ requestId: reqId, capturedAt: now, mealType: 'lunch', note: '私密备注', jpeg, card: true })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(6)

      const meal = (await first.meals.list())[0]!
      // Edit note & mealType
      now += 10_000
      await first.meals.save({ id: meal.id, updatedAt: meal.updatedAt, mealType: 'dinner', note: '修改备注' })
      // Attach real photo (补照)
      const edited = (await first.meals.list())[0]!
      now += 10_000
      await first.meals.save({ id: edited.id, updatedAt: edited.updatedAt, mealType: edited.mealType, note: edited.note, jpeg: jpeg2 })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(6)
      expect(first.todo.snapshot().docs.rewards.ledger).toHaveLength(1)

      const reqId2 = 'aaaabbbbccccddddeeeeffff00001111'
      await first.meals.save({ requestId: reqId2, capturedAt: now, mealType: 'dinner', note: '第二餐', jpeg: jpeg2 })
      const m2 = (await first.meals.list()).find(r => r.id === reqId2)!
      await first.meals.save({ id: m2.id, updatedAt: m2.updatedAt, mealType: 'dinner', note: '改备注不应重发' })
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual(history)

      now += 5_000
      const m1 = (await first.meals.list()).find(r => r.id === reqId)!
      await first.meals.delete({ id: m1.id, updatedAt: m1.updatedAt })
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual(history)

      // Neither remote meals nor remote deletions affect local history.
      now += 5_000
      const remoteMeal = {
        version: 1,
        records: [{
          id: 'remote00001111222233334444555566',
          dateKey: '2026-12-10',
          mealType: 'breakfast',
          capturedAt: now,
          fileStem: 'breakfast-0800-remote',
          hash: '42525216f4c158be75429f4be4c6a8d0841bb088078b1829e70a5bb583dc8f12',
          note: '远端餐次',
          analysis: null,
          updatedAt: now,
          deletedAt: null,
          zone: 'Asia/Shanghai',
        }],
      }
      const adapter = first.meals.adapter()
      const before = await adapter.snapshot()
      const files: CloudFiles = {
        names: () => [],
        read: async () => Buffer.from(jpeg, 'base64'),
        put: async () => {},
        check: () => {},
      }
      // Validate hash matching with actual bytes
      const realHash = (await import('node:crypto')).createHash('sha256').update(Buffer.from(jpeg, 'base64')).digest('hex')
      remoteMeal.records[0]!.hash = realHash
      const reconciled = await adapter.reconcile(before, [remoteMeal], false, files)
      await adapter.apply(before, reconciled, () => {})
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual(history)

      now += 10_000
      const reqId3 = '99998888777766665555444433332222'
      await first.meals.save({ requestId: reqId3, capturedAt: now, mealType: 'snack', note: '加餐', jpeg })
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual(history)
      const beforeDel = await adapter.snapshot()
      const localSnack = (await first.meals.list()).find(r => r.id === reqId3)!
      const deleteTs = localSnack.updatedAt + 5_000
      const deletedDoc = {
        version: 1,
        records: [{
          id: reqId3,
          dateKey: '2026-12-10',
          mealType: 'snack',
          capturedAt: now,
          fileStem: 'snack-1200-' + reqId3,
          hash: null,
          note: '加餐',
          analysis: null,
          updatedAt: deleteTs,
          deletedAt: deleteTs,
          zone: 'Asia/Shanghai',
        }],
      }
      now += 10_000
      const recDel = await adapter.reconcile(beforeDel, [deletedDoc], false, files)
      await adapter.apply(beforeDel, recDel, () => {})
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual(history)
    } finally {
      await first.stop()
    }

    // Pure replay on a snapshot can still model old rule behavior.
    const second = await createRig(dir, () => now + 60_000)
    try {
      expect(rewardBalance(second.todo.snapshot().docs.rewards)).toBe(6)
      const { docs, settings } = structuredClone(second.todo.snapshot())
      expect(awardMealLogged(docs, settings, { id: '11112222333344445555666677778888', dateKey: '2026-12-10', mealType: 'lunch' }, now + 60_000)).toBe(false)
      expect(revokeMealPoints(docs, settings, 'nonexistent', now + 60_000)).toBe(false)
      expect(revokeMealPoints(docs, settings, '11112222333344445555666677778888', now + 60_000)).toBe(true)
      expect(rewardBalance(docs.rewards)).toBe(0)
      expect(rewardBalance(second.todo.snapshot().docs.rewards)).toBe(6)
    } finally {
      await second.stop()
    }
  })
})

describe('custom fitness goals & archived weekly settlement', () => {
  it('keeps weekly progress and legacy rules, never settling on target changes, sync, rollover, resume or restart', async () => {
    const dir = await scratch()
    // 2026-12-08 Tuesday -> 2026-W50 (Mon 2026-12-07 .. Sun 2026-12-13)
    let now = Date.parse('2026-12-08T04:00:00Z')
    expect(isoWeekKey('2026-12-07')).toBe('2026-W50')
    expect(isoWeekStart('2026-W50')).toBe('2026-12-07')
    expect(isoWeekKey('2026-12-31')).toBe('2026-W53')
    expect(isoWeekKey('2027-01-01')).toBe('2026-W53')
    expect(isoWeekStart('2026-W53')).toBe('2026-12-28')
    expect(isoWeekKey('2027-01-04')).toBe('2027-W01')
    expect(isoWeekStart('2027-W01')).toBe('2027-01-04')

    const first = await createRig(dir, () => now)
    try {
      const rpc = first.todo.rpc
      await expect(rpc.saveFitnessGoal({ exerciseType: 'aerobic', weeklyAerobicMinutes: 0 })).rejects.toThrow('有氧目标')
      await expect(rpc.saveFitnessGoal({ exerciseType: 'strength', weeklyStrengthSessions: 8 })).rejects.toThrow('力量目标')
      for (const patch of [{ weeklyRewardEnabled: true }, { weeklyRewardPoints: 20 }, { dailyTiers: [] }, { anaerobicPoints: 30 }]) {
        await expect(rpc.saveFitnessGoal(patch)).rejects.toThrow('积分已停用')
      }
      // The existing profile could earn 40 points for an aerobic goal in W50.
      await first.todo.change(docs => {
        docs.rewards.pointsRules = { ...defaultPointsRules(), autoSince: 1 }
        docs.rewards.fitnessGoal = { ...defaultFitnessGoal(), version: 1, exerciseType: 'aerobic',
          weeklyAerobicMinutes: 120, rewardStartWeek: '2026-W50', weeklyRewardEnabled: true,
          weeklyRewardPoints: 40, updatedAt: now }
      }, false, 'cloud')

      // Log 60 + 70 = 130 min aerobic in W50 (plus a breath severity value that MUST NOT appear in ledger detail)
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-07', breathSeverity: 3, aerobicMinutes: 60, strengthDone: false })
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-09', aerobicMinutes: 70, strengthDone: false })
      // Historical week W49 should NEVER be awarded even if it had 300 min
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-03', aerobicMinutes: 300, strengthDone: true })
      // Current week W50 is still in progress.
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual([])

      // A pure historical replay can still reproduce the old settlement without
      // exposing the operation to the running app.
      now = Date.parse('2026-12-14T02:00:00Z')
      const { docs, settings } = structuredClone(first.todo.snapshot())
      expect(settleFitnessWeeks(docs, settings, now, first.todo.zone)).toBe(40)
      expect(settleFitnessWeeks(docs, settings, now + 1, first.todo.zone)).toBe(0)
      expect(docs.rewards.ledger).toMatchObject([{ id: 'fitness-week:2026-W50:v1', pointsDelta: 40, dayKey: '2026-12-13' }])
      expect(docs.rewards.ledger[0]!.detail).not.toContain('口气')
      expect(docs.rewards.settledFitnessWeeks).toEqual(['2026-W50@v1'])

      await first.todo.reminderTick()
      for (const scope of ['todo', 'habits'] as const) {
        const adapter = todoScope(scope, first.todo)
        const before = await adapter.snapshot()
        await adapter.apply(before, before, () => {})
      }
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual([])
      const g2 = await rpc.saveFitnessGoal({ exerciseType: 'strength', weeklyStrengthSessions: 2 })
      expect(g2).toMatchObject({ version: 2, weeklyRewardEnabled: true, weeklyRewardPoints: 40, rewardStartWeek: '2026-W50' })
      await rpc.saveDailyCheckin({ dateKey: '2026-12-15', strengthDone: true })
      await rpc.saveDailyCheckin({ dateKey: '2026-12-17', strengthDone: true })
      expect(computeWeeklyExerciseProgress(first.todo.snapshot().docs.journals.dailyCheckins, '2026-12-17', null, g2).goalMet).toBe(true)
      now = Date.parse('2026-12-29T02:00:00Z')
      await rpc.saveFitnessGoal({ exerciseType: 'strength', weeklyStrengthSessions: 1 })
      await rpc.saveDailyCheckin({ dateKey: '2027-01-01', strengthDone: true })
      now = Date.parse('2027-01-04T02:00:00Z')
      await first.todo.reminderTick()
      first.todo.hostActivity('resume')
      await first.todo.change(() => {})
      expect(first.todo.snapshot().docs.rewards.ledger).toEqual([])
      expect(first.todo.snapshot().docs.rewards.settledFitnessWeeks).toBeUndefined()
    } finally {
      await first.stop()
    }

    const second = await createRig(dir, () => now + 60_000)
    try {
      expect(second.todo.snapshot().docs.rewards.ledger).toEqual([])
      const persisted = JSON.parse(await readFile(join(dir, 'rewards.json'), 'utf8'))
      expect(persisted.fitnessGoal.version).toBe(3)
      expect(persisted.settledFitnessWeeks).toBeUndefined()
    } finally {
      await second.stop()
    }
  })

  it('redacts new fields in workOnly mode and keeps legacy merge backward compatible', () => {
    const legacy = decodeDocument('rewards', { version: 1, rules: [], rewards: [], ledger: [], settledUsageDays: [] })
    expect(legacy).not.toHaveProperty('mealReward')
    expect(legacy).not.toHaveProperty('fitnessGoal')
    expect(legacy).not.toHaveProperty('settledFitnessWeeks')

    // Unknown top-level fields survive merge cleanly
    const a = { ...legacy, mealReward: { enabled: true, points: 5, updatedAt: 100 }, futureField: 'keep-a' }
    const b = { ...legacy, mealReward: { enabled: false, points: 9, updatedAt: 200 } }
    const merged = merge('rewards', a, b, 300)
    expect(merged.mealReward).toEqual({ enabled: false, points: 9, updatedAt: 200 })
    expect((merged as Record<string, unknown>).futureField).toBe('keep-a')
    expect(merge('rewards', b, a, 300)).toEqual(merged)

    // computeWeeklyExerciseProgress uses custom goal & handles strength-only / aerobic-only / defaults
    const def = computeWeeklyExerciseProgress([], '2026-12-16')
    expect(def).toMatchObject({ exerciseType: 'both', aerobicTarget: 150, strengthTarget: 2, goalMet: false })
    expect(defaultMealReward()).toEqual({ enabled: false, points: 5, updatedAt: 0 })
    expect(defaultFitnessGoal().exerciseType).toBe('both')
    const docs = {
      focus: documents.focus({}),
      todos: documents.todos({}),
      thoughts: documents.thoughts({}),
      journals: documents.journals({}),
      rewards: documents.rewards({}),
    }
    expect(settleFitnessWeeks(docs, { tasksFolded: false, showDone: true, collapsedTasks: [], habitRemindedOn: {}, reflectionReminderTime: null, reflectionRemindedOn: null, reflectionSnoozeDate: null, reflectionSnoozeUntil: null, morningResetDate: null, focusLocal: { lastMinutes: 25, restrict: false, ai: false, paid: [], lastResult: null, guardX: true, guardBilibili: true, guardKeywords: [] }, focusTracker: { dayKey: '', todaySeconds: 0, monthKey: '', monthSeconds: 0, scoring: undefined, sessionStartedAt: undefined, runningStartedAt: null, pointsPerMinute: 1, settledDays: [] } }, 1000, 'Asia/Shanghai')).toBe(0)

    // Verify workOnly redaction strips mealReward, fitnessGoal, settledFitnessWeeks and pointsLocal
    const workSnap = visibleState({
      docs: {
        ...docs,
        rewards: decodeDocument('rewards', {
          version: 1, rules: [], rewards: [], ledger: [], settledUsageDays: [],
          mealReward: { enabled: true, points: 5, updatedAt: 10 },
          fitnessGoal: { version: 2, exerciseType: 'aerobic', weeklyAerobicMinutes: 120, weeklyStrengthSessions: 2, weeklyAerobicIdealMinutes: 180, weeklyStrengthIdealSessions: 3, weeklyRewardEnabled: true, weeklyRewardPoints: 40, rewardStartWeek: '2026-W50', updatedAt: 10 },
          settledFitnessWeeks: ['2026-W50@v2'],
        }),
      },
      settings: { tasksFolded: true, showDone: true, collapsedTasks: [], habitRemindedOn: {}, reflectionReminderTime: null, reflectionRemindedOn: null, reflectionSnoozeDate: null, reflectionSnoozeUntil: null, morningResetDate: null, focusLocal: { lastMinutes: 25, restrict: false, ai: false, paid: [], lastResult: null, guardX: true, guardBilibili: true, guardKeywords: [] }, focusTracker: { dayKey: '', todaySeconds: 0, monthKey: '', monthSeconds: 0, scoring: undefined, sessionStartedAt: undefined, runningStartedAt: null, pointsPerMinute: 1, settledDays: [] }, pointsLocal: { paidMeals: ['meal:x:log'], paidExercise: ['2026-W50'] } },
      canUndo: false, today: '2026-12-16', quickAdd: 0, revision: 1, focusHudHidden: false,
      dueAlerts: { todos: [], habits: [], reflection: null },
    }, hiddenIds(docs.todos))
    expect(workSnap.docs.rewards.mealReward).toBeUndefined()
    expect(workSnap.docs.rewards.fitnessGoal).toBeUndefined()
    expect(workSnap.docs.rewards.settledFitnessWeeks).toBeUndefined()
    expect(workSnap.settings.pointsLocal).toBeUndefined()
  })
})
