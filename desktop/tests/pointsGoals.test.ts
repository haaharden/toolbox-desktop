import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PluginActionBus, type CloudFiles, type PluginHostContext } from '@toolbox/sdk'
import { computeWeeklyExerciseProgress } from '../plugins/todo/src/contracts/dailyCheckins'
import { hiddenIds, visibleState } from '../plugins/todo/src/contracts/visibility'
import { isoWeekKey, isoWeekStart } from '../plugins/todo/src/dates'
import { MealStore } from '../plugins/todo/src/meals/main'
import { decodeDocument, defaultFitnessGoal, defaultMealReward, documents } from '../plugins/todo/src/model'
import { merge } from '../plugins/todo/src/main/merge'
import { awardMealLogged, rewardBalance, revokeMealPoints, settleFitnessWeeks } from '../plugins/todo/src/main/rewards'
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
  meals.onMealCreated = meal => todo.onMealCreated(meal)
  meals.onMealDeleted = mealId => todo.onMealDeleted(mealId)
  meals.onMealsSynced = records => todo.onMealsSynced(records)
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

describe('meal auto-points', () => {
  it('defaults off for legacy users and persists settings across restart', async () => {
    const dir = await scratch()
    const clock = () => Date.parse('2026-12-10T04:00:00Z') // 12:00 Asia/Shanghai
    const first = await createRig(dir, clock)
    try {
      expect(first.todo.snapshot().docs.rewards.mealReward).toBeUndefined()
      await first.meals.save({ capturedAt: clock(), mealType: 'lunch', note: '旧行为午餐', jpeg })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(0)
      expect(first.todo.snapshot().docs.rewards.ledger).toHaveLength(0)

      await expect(first.todo.rpc.saveMealReward({ enabled: true, points: 0 })).rejects.toThrow()
      await expect(first.todo.rpc.saveMealReward({ enabled: true, points: -3 })).rejects.toThrow()
      await expect(first.todo.rpc.saveMealReward({ enabled: true, points: 1001 })).rejects.toThrow()
      await expect(first.todo.rpc.saveMealReward({ enabled: false, points: -1 })).rejects.toThrow()
      await expect(first.todo.rpc.saveMealReward({ enabled: true, points: 1.5 })).rejects.toThrow()

      const saved = await first.todo.rpc.saveMealReward({ enabled: true, points: 7 })
      expect(saved).toMatchObject({ enabled: true, points: 7 })
    } finally {
      await first.stop()
    }

    const second = await createRig(dir, clock)
    try {
      expect(second.todo.snapshot().docs.rewards.mealReward).toMatchObject({ enabled: true, points: 7 })
      // Old meal from before enabling must NOT be retroactively awarded on restart.
      expect(rewardBalance(second.todo.snapshot().docs.rewards)).toBe(0)
    } finally {
      await second.stop()
    }
  })

  it('leaves configured meals and past weekly exercise unpaid while off and on later opt-in', async () => {
    let now = Date.parse('2026-12-08T04:00:00Z')
    const rig = await createRig(await scratch(), () => now)
    try {
      const { rpc } = rig.todo
      await rpc.saveMealReward({ enabled: true, points: 6 })
      await rig.meals.save({ requestId: '11112222333344445555666677778888', capturedAt: now,
        mealType: 'lunch', note: 'lunch', jpeg, card: true })
      await rpc.saveFitnessGoal({ exerciseType: 'aerobic', weeklyAerobicMinutes: 60, weeklyRewardEnabled: true, weeklyRewardPoints: 40 })
      await rpc.saveDailyCheckin({ dateKey: '2026-12-08', aerobicMinutes: 100 })
      now = Date.parse('2026-12-14T02:00:00Z')
      await rig.todo.reminderTick()
      expect(rig.todo.snapshot().docs.rewards.ledger).toHaveLength(0)
      await rpc.savePointsRules({ autoEnabled: true })
      await rpc.saveDailyCheckin({ dateKey: '2026-12-08', aerobicMinutes: 120 })
      expect(rig.todo.snapshot().docs.rewards.ledger).toHaveLength(0)
      expect(rig.todo.snapshot().docs.rewards.mealReward?.points).toBe(6)
    } finally {
      await rig.stop()
    }
  })

  it('awards once per meal ID across retry, edit, photo attach, sync, restart, and handles delete/revoke', async () => {
    const dir = await scratch()
    let now = Date.parse('2026-12-10T04:00:00Z')
    const first = await createRig(dir, () => now)
    try {
      await first.todo.rpc.savePointsRules({ autoEnabled: true })
      await first.todo.rpc.saveMealReward({ enabled: true, points: 6 })
      const reqId = '11112222333344445555666677778888'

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

      // Change configured points -> must NOT alter historical entry or re-award on edit
      now += 10_000
      await first.todo.rpc.saveMealReward({ enabled: true, points: 10 })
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

      // Create a second meal (gets snapshot 10), then manually revoke it -> edit/sync/restart must NOT re-award
      now += 10_000
      const reqId2 = 'aaaabbbbccccddddeeeeffff00001111'
      await first.meals.save({ requestId: reqId2, capturedAt: now, mealType: 'dinner', note: '第二餐', jpeg: jpeg2 })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(16)
      now += 5_000
      await first.todo.rpc.revoke({ id: `meal-log:${reqId2}` })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(6)
      const m2 = (await first.meals.list()).find(r => r.id === reqId2)!
      await first.meals.save({ id: m2.id, updatedAt: m2.updatedAt, mealType: 'dinner', note: '改备注不应重发' })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(6)

      // Turn OFF auto-points, then delete first meal -> MUST still revoke meal 1's points!
      now += 5_000
      await first.todo.rpc.saveMealReward({ enabled: false, points: 10 })
      const m1 = (await first.meals.list()).find(r => r.id === reqId)!
      now += 5_000
      await first.meals.delete({ id: m1.id, updatedAt: m1.updatedAt })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(0)

      // Syncing a remote live meal must NOT retroactively award points even when enabled
      now += 5_000
      await first.todo.rpc.saveMealReward({ enabled: true, points: 9 })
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
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(0)

      // Syncing a remote deletion of an awarded local meal revokes its active entry
      now += 10_000
      const reqId3 = '99998888777766665555444433332222'
      await first.meals.save({ requestId: reqId3, capturedAt: now, mealType: 'snack', note: '加餐', jpeg })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(9)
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
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(0)
    } finally {
      await first.stop()
    }

    // Restart must preserve settings and never re-award any revoked/deleted meal
    const second = await createRig(dir, () => now + 60_000)
    try {
      expect(rewardBalance(second.todo.snapshot().docs.rewards)).toBe(0)
      const docs = second.todo.snapshot().docs
      const settings = second.todo.snapshot().settings
      expect(awardMealLogged(docs, settings, { id: '11112222333344445555666677778888', dateKey: '2026-12-10', mealType: 'lunch' }, now + 60_000)).toBe(false)
      expect(revokeMealPoints(docs, settings, 'nonexistent', now + 60_000)).toBe(false)
    } finally {
      await second.stop()
    }
  })
})

describe('custom fitness goals & weekly auto-settlement', () => {
  it('supports aerobic/strength/both, ISO cross-year weeks, and idempotent settlement without recalculating historical weeks', async () => {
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
      // Check validation boundaries
      await expect(first.todo.rpc.saveFitnessGoal({ exerciseType: 'aerobic', weeklyAerobicMinutes: 0, weeklyRewardEnabled: true, weeklyRewardPoints: 20 })).rejects.toThrow()
      await expect(first.todo.rpc.saveFitnessGoal({ exerciseType: 'strength', weeklyStrengthSessions: 8, weeklyRewardEnabled: true, weeklyRewardPoints: 20 })).rejects.toThrow()
      await expect(first.todo.rpc.saveFitnessGoal({ exerciseType: 'both', weeklyAerobicMinutes: 100, weeklyStrengthSessions: 2, weeklyRewardEnabled: true, weeklyRewardPoints: 0 })).rejects.toThrow()
      await expect(first.todo.rpc.saveFitnessGoal({ exerciseType: 'both', weeklyAerobicMinutes: 100, weeklyStrengthSessions: 2, weeklyRewardEnabled: true, weeklyRewardPoints: -10 })).rejects.toThrow()

      await first.todo.rpc.savePointsRules({ autoEnabled: true })
      // Configure aerobic-only goal v1 starting 2026-W50
      const g1 = await first.todo.rpc.saveFitnessGoal({
        exerciseType: 'aerobic',
        weeklyAerobicMinutes: 120,
        weeklyStrengthSessions: 2,
        weeklyRewardEnabled: true,
        weeklyRewardPoints: 40,
      })
      expect(g1).toMatchObject({ version: 1, exerciseType: 'aerobic', weeklyAerobicMinutes: 120, rewardStartWeek: '2026-W50', weeklyRewardEnabled: true, weeklyRewardPoints: 40 })

      // Log 60 + 70 = 130 min aerobic in W50 (plus a breath severity value that MUST NOT appear in ledger detail)
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-07', breathSeverity: 3, aerobicMinutes: 60, strengthDone: false })
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-09', aerobicMinutes: 70, strengthDone: false })
      // Historical week W49 should NEVER be awarded even if it had 300 min
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-03', aerobicMinutes: 300, strengthDone: true })
      // Current week W50 is still in progress -> 0 awarded
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(0)

      // Move to Monday 2026-12-14 (2026-W51) -> W50 settles once!
      now = Date.parse('2026-12-14T02:00:00Z')
      await first.todo.reminderTick()
      const ledgerAfterW50 = first.todo.snapshot().docs.rewards.ledger
      expect(ledgerAfterW50).toHaveLength(1)
      expect(ledgerAfterW50[0]).toMatchObject({
        id: 'fitness-week:2026-W50:v1',
        sourceKey: 'fitness-week:2026-W50',
        kind: 'earn',
        pointsDelta: 40,
        title: '每周运动目标 · 2026-W50',
        dayKey: '2026-12-13',
        revokedAt: null,
      })
      expect(ledgerAfterW50[0]!.detail).not.toContain('口气')
      expect(ledgerAfterW50[0]!.detail).toContain('目标 v1')
      expect(first.todo.snapshot().docs.rewards.settledFitnessWeeks).toEqual(['2026-W50@v1'])

      // Repeated tick / save / settle must NOT double-award
      await first.todo.reminderTick()
      await first.todo.settleFitnessIfNeeded()
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(40)

      // Modify goal in W51 to strength-only v2 (reward 55) -> must NOT recalculate W50
      now += 10_000
      const g2 = await first.todo.rpc.saveFitnessGoal({
        exerciseType: 'strength',
        weeklyAerobicMinutes: 120,
        weeklyStrengthSessions: 2,
        weeklyRewardEnabled: true,
        weeklyRewardPoints: 55,
      })
      expect(g2.version).toBe(2)
      await first.todo.settleFitnessIfNeeded()
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(40)
      expect(first.todo.snapshot().docs.rewards.ledger).toHaveLength(1)

      // Log 2 strength days in W51 -> still in progress, no award yet
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-15', strengthDone: true })
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-17', strengthDone: true })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(40)

      // Advance to W52 (2026-12-21) -> W51 settles +55 as v2!
      now = Date.parse('2026-12-21T02:00:00Z')
      await first.todo.settleFitnessIfNeeded()
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(95)
      expect(first.todo.snapshot().docs.rewards.settledFitnessWeeks).toEqual(['2026-W50@v1', '2026-W51@v2'])

      // Manual revoke of W51 must prevent re-settlement on restart
      now += 5_000
      await first.todo.rpc.revoke({ id: 'fitness-week:2026-W51:v2' })
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(40)

      // In W52 (2026-12-22), log only 1 strength day (miss v2 target of 2)
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2026-12-22', strengthDone: true })
      // Jump to W53 (2026-12-29), then lower target to 1 -> W52 must NOT be retroactively recalculated!
      now = Date.parse('2026-12-29T02:00:00Z')
      await first.todo.rpc.saveFitnessGoal({
        exerciseType: 'strength',
        weeklyStrengthSessions: 1,
        weeklyRewardEnabled: true,
        weeklyRewardPoints: 80,
      })
      await first.todo.settleFitnessIfNeeded()
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(40)

      // Complete 1 strength day in ISO year-boundary week 2026-W53 (2026-12-28..2027-01-03)
      await first.todo.rpc.saveDailyCheckin({ dateKey: '2027-01-01', strengthDone: true })
      now = Date.parse('2027-01-04T02:00:00Z') // Monday of 2027-W01
      await first.todo.settleFitnessIfNeeded()
      expect(rewardBalance(first.todo.snapshot().docs.rewards)).toBe(120)
      expect(first.todo.snapshot().docs.rewards.ledger.find(r => r.id === 'fitness-week:2026-W53:v3')).toMatchObject({
        dayKey: '2027-01-03',
        pointsDelta: 80,
      })
    } finally {
      await first.stop()
    }

    // Restart must preserve settings and never re-award W50, revoked W51, or W53
    const second = await createRig(dir, () => now + 60_000)
    try {
      expect(rewardBalance(second.todo.snapshot().docs.rewards)).toBe(120)
      const persisted = JSON.parse(await readFile(join(dir, 'rewards.json'), 'utf8'))
      expect(persisted.fitnessGoal.version).toBe(3)
      expect(persisted.settledFitnessWeeks).toEqual(['2026-W50@v1', '2026-W51@v2', '2026-W53@v3'])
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
