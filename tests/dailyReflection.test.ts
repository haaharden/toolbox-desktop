import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PluginActionBus } from '@toolbox/sdk'
import type { PluginHostContext, ReflectionPromptState } from '@toolbox/sdk'
import {
  computeWeeklyExerciseProgress,
  effectiveReflectionReminderTime,
  isDailyReflectionCompleted,
  weekRangeOf,
} from '../plugins/todo/src/contracts/dailyCheckins'
import { dailyCheckin, decodeDocument } from '../plugins/todo/src/model'
import { project, reconcile, todoScope } from '../plugins/todo/src/main/cloud'
import { canonical, merge } from '../plugins/todo/src/main/merge'
import { TodoService } from '../plugins/todo/src/main/service'
import { scratch } from './support'

function makeHost(dataDir: string) {
  const shownPrompts: ReflectionPromptState[] = []
  let hideCount = 0
  const ctx: PluginHostContext = {
    pluginId: 'todo',
    hostApiLevel: 1,
    dataDir,
    actions: new PluginActionBus(),
    secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    window: {
      show: vi.fn(),
      hide: vi.fn(),
      toggle: vi.fn(),
      focusPlugin: vi.fn(),
      attachReflectionPrompt: () => ({
        show: prompt => { shownPrompts.push(prompt) },
        hide: () => { hideCount += 1 },
        dispose: () => {},
      }),
    },
    registerHotkey: () => true,
    unregisterHotkeys: () => {},
    emit: vi.fn(),
    notify: vi.fn(),
    dismissNotifications: vi.fn(),
  }
  return { ctx, shownPrompts, getHideCount: () => hideCount }
}

describe('weekly exercise progress (Mon–Sun natural week)', () => {
  it('computes local Mon-Sun boundaries, deficits, met & ideal states without negatives, and live preview replacement', () => {
    // 2026-12-19 is Saturday -> week is Mon 2026-12-14 .. Sun 2026-12-20
    expect(weekRangeOf('2026-12-19')).toEqual({ weekStart: '2026-12-14', weekEnd: '2026-12-20' })
    expect(weekRangeOf('2026-12-20')).toEqual({ weekStart: '2026-12-14', weekEnd: '2026-12-20' })
    expect(weekRangeOf('2026-12-21')).toEqual({ weekStart: '2026-12-21', weekEnd: '2026-12-27' })

    const records = [
      // Previous week Sunday (must NOT be counted in 2026-12-14..2026-12-20)
      dailyCheckin({ id: 'daily-checkin:2026-12-13', dateKey: '2026-12-13', aerobicMinutes: 90, strengthDone: true, createdAt: 1, updatedAt: 1 }),
      // Monday: 60 min + strength
      dailyCheckin({ id: 'daily-checkin:2026-12-14', dateKey: '2026-12-14', aerobicMinutes: 60, strengthDone: true, createdAt: 2, updatedAt: 2 }),
      // Wednesday: 50 min, no strength
      dailyCheckin({ id: 'daily-checkin:2026-12-16', dateKey: '2026-12-16', aerobicMinutes: 50, strengthDone: false, createdAt: 3, updatedAt: 3 }),
      // Deleted Thursday (must NOT be counted)
      dailyCheckin({ id: 'daily-checkin:2026-12-17', dateKey: '2026-12-17', aerobicMinutes: 100, strengthDone: true, createdAt: 4, updatedAt: 5, deletedAt: 5 }),
      // Unfilled Friday (nulls)
      dailyCheckin({ id: 'daily-checkin:2026-12-18', dateKey: '2026-12-18', breathSeverity: null, aerobicMinutes: null, strengthDone: null, createdAt: 6, updatedAt: 6 }),
    ]

    // Stored: 110 min & 1 strength -> remaining 40 min & 1 strength
    const base = computeWeeklyExerciseProgress(records, '2026-12-16')
    expect(base).toMatchObject({
      aerobicMinutes: 110,
      aerobicRemaining: 40,
      aerobicIdealRemaining: 70,
      aerobicStatus: 'below',
      strengthDays: 1,
      strengthRemaining: 1,
      strengthIdealRemaining: 2,
      strengthStatus: 'below',
      bothMet: false,
    })

    // Live edit preview on Wednesday: replace 50 -> 90 and false -> true (NOT 110+90=200!)
    // Total = 60 + 90 = 150 min & 2 strength -> met! No deficit, optional ideal +30 / +1
    const met = computeWeeklyExerciseProgress(records, '2026-12-16', {
      dateKey: '2026-12-16',
      aerobicMinutes: 90,
      strengthDone: true,
    })
    expect(met).toMatchObject({
      aerobicMinutes: 150,
      aerobicRemaining: 0,
      aerobicIdealRemaining: 30,
      aerobicStatus: 'met',
      strengthDays: 2,
      strengthRemaining: 0,
      strengthIdealRemaining: 1,
      strengthStatus: 'met',
      bothMet: true,
    })

    // Exceeding ideal: 210 min & 3 strength -> zero negatives!
    const ideal = computeWeeklyExerciseProgress(
      [
        ...records,
        dailyCheckin({ id: 'daily-checkin:2026-12-19', dateKey: '2026-12-19', aerobicMinutes: 100, strengthDone: true, createdAt: 7, updatedAt: 7 }),
        dailyCheckin({ id: 'daily-checkin:2026-12-20', dateKey: '2026-12-20', aerobicMinutes: 0, strengthDone: true, createdAt: 8, updatedAt: 8 }),
      ],
      '2026-12-20',
    )
    expect(ideal).toMatchObject({
      aerobicMinutes: 210,
      aerobicRemaining: 0,
      aerobicIdealRemaining: 0,
      aerobicStatus: 'ideal',
      strengthDays: 3,
      strengthRemaining: 0,
      strengthIdealRemaining: 0,
      strengthStatus: 'ideal',
      bothMet: true,
    })

    // Next Monday (2026-12-21): starts fresh at 0!
    const nextWeek = computeWeeklyExerciseProgress(records, '2026-12-21')
    expect(nextWeek.aerobicMinutes).toBe(0)
    expect(nextWeek.strengthDays).toBe(0)
    expect(nextWeek.aerobicRemaining).toBe(150)
    expect(nextWeek.strengthRemaining).toBe(2)
  })

  it('never credits a Dot entry to the user or writes a tomorrow plan into it', async () => {
    const dateKey = '2026-12-19'
    const host = makeHost(await scratch())
    const svc = new TodoService(host.ctx, () => Date.parse(dateKey + 'T21:01:00Z'), 'UTC')
    await svc.start()
    try {
      const adapter = todoScope('habits', svc)
      const before = await adapter.snapshot()
      const journals = decodeDocument('journals', {
        version: 1, entries: [{ id: 'dot:one', title: 'Dot 整理', content: '整理的内容', dateKey, createdAt: 1, updatedAt: 1 }],
      })
      await adapter.apply(before, { ...before as object, journals }, () => {})
      expect(isDailyReflectionCompleted(svc.snapshot().docs.journals, dateKey)).toBe(false)
      await svc.reminderTick()
      expect(host.ctx.notify).not.toHaveBeenCalled()
      const saved = await svc.rpc.saveJournal({ dateKey, upsertByDate: true, tomorrowOneThing: '整理行李' })
      expect(saved.id).not.toBe('dot:one')
      expect(svc.snapshot().docs.journals.entries.find(row => row.id === 'dot:one')).toMatchObject({ content: '整理的内容', tomorrowOneThing: '' })
      const note = await svc.rpc.saveJournal({ dateKey, content: '随记' })
      expect(note.topicId).toBeNull()
      expect(svc.snapshot().docs.journals.dailyCheckins).toHaveLength(0)
      await svc.rpc.saveReflectionTopic({ name: '可选主题' })
      await svc.rpc.saveDailyCheckin({ dateKey, complete: true })
      expect(isDailyReflectionCompleted(svc.snapshot().docs.journals, dateKey)).toBe(true)
    } finally { await svc.stop() }
  })
})

describe('opt-in reflection reminders, snooze, explicit completion, privacy & sync', () => {
  it('only reminds when configured, respects explicit off across restart and cancels on completion or sync', async () => {
    const dir = await scratch()
    let tick = Date.parse('2026-12-19T20:55:00Z')
    let host = makeHost(dir)
    let svc = new TodoService(host.ctx, () => tick, 'UTC')
    await svc.start()
    try {
      await svc.rpc.savePointsRules({ autoEnabled: true })
      // An unset time stays disabled without changing the wire document.
      expect(svc.snapshot().docs.journals.reflectionReminderTime).toBeNull()
      expect(svc.snapshot().docs.journals.reflectionReminderUpdatedAt).toBe(0)
      expect(effectiveReflectionReminderTime(svc.snapshot().docs.journals)).toBeNull()
      await svc.rpc.configure({ reflectionReminderTime: '21:00' })

      const topic = await svc.rpc.saveReflectionTopic({ name: '私密复盘主题', points: 5 })

      // Before 21:00 -> no reminder
      await svc.reminderTick()
      expect(host.ctx.notify).not.toHaveBeenCalled()
      expect(host.shownPrompts).toHaveLength(0)

      // At 21:00 -> only the direct-entry OS notification fires when available
      tick = Date.parse('2026-12-19T21:00:00Z')
      await svc.reminderTick()
      await svc.reminderTick() // no duplicate firing
      expect(host.ctx.notify).toHaveBeenCalledTimes(1)
      expect(host.shownPrompts).toHaveLength(0)
      const notifyArg = vi.mocked(host.ctx.notify).mock.calls[0]![0]
      expect(notifyArg.body).not.toContain('私密复盘主题')
      expect(notifyArg.body).not.toContain('口气')
      expect(svc.snapshot().dueAlerts.reflection).toMatchObject({ date: '2026-12-19', time: '21:00' })

      // Draft check-in edit (breath=0, aerobic=0, strength=false, NOT complete) keeps status pending!
      const draft = await svc.rpc.saveDailyCheckin({
        dateKey: '2026-12-19',
        breathSeverity: 0,
        aerobicMinutes: 0,
        strengthDone: false,
      })
      expect(draft).toMatchObject({ breathSeverity: 0, aerobicMinutes: 0, strengthDone: false, completedAt: null })
      expect(isDailyReflectionCompleted(svc.snapshot().docs.journals, '2026-12-19')).toBe(false)

      // Snooze 30 minutes -> clears active alert & hides prompt, still pending, re-fires at 21:30!
      await svc.rpc.snoozeReflection({ minutes: 30 })
      expect(svc.snapshot().dueAlerts.reflection).toBeNull()
      expect(host.getHideCount()).toBeGreaterThanOrEqual(1)
      expect(isDailyReflectionCompleted(svc.snapshot().docs.journals, '2026-12-19')).toBe(false)

      tick = Date.parse('2026-12-19T21:29:00Z')
      await svc.reminderTick()
      expect(host.ctx.notify).toHaveBeenCalledTimes(1)

      tick = Date.parse('2026-12-19T21:30:00Z')
      await svc.reminderTick()
      await svc.reminderTick() // fires once
      expect(host.ctx.notify).toHaveBeenCalledTimes(2)
      expect(host.shownPrompts).toHaveLength(0)

      // Filling reflection topic awards points once; explicit completion cancels remaining reminder & does NOT duplicate points.
      await svc.rpc.saveReflectionEntry({ dateKey: '2026-12-19', topicId: topic.id, content: '今天的复盘内容' })
      const completed = await svc.rpc.saveDailyCheckin({
        dateKey: '2026-12-19',
        breathSeverity: 1,
        aerobicMinutes: 45,
        strengthDone: true,
        complete: true,
      })
      expect(completed.completedAt).toBe(tick)
      expect(isDailyReflectionCompleted(svc.snapshot().docs.journals, '2026-12-19')).toBe(true)
      expect(svc.snapshot().dueAlerts.reflection).toBeNull()

      // Re-open & edit after completion keeps completedAt and updates values without double-scoring.
      tick += 5_000
      const edited = await svc.rpc.saveDailyCheckin({
        dateKey: '2026-12-19',
        breathSeverity: 0,
        aerobicMinutes: 60,
        strengthDone: true,
      })
      expect(edited.completedAt).toBe(completed.completedAt)
      expect(edited.breathSeverity).toBe(0)
      expect(edited.aerobicMinutes).toBe(60)
      expect(edited.updatedAt).toBeGreaterThan(completed.updatedAt)
      const activeLedger = svc.snapshot().docs.rewards.ledger.filter(r => r.revokedAt === null)
      // Reflection keeps its unified daily award while daily exercise credits
      // cumulative per-unit points (default: every 10 min -> +5 pts).
      expect(activeLedger).toHaveLength(3)
      expect(activeLedger).toContainEqual(expect.objectContaining({ sourceKey: 'reflection:2026-12-19', pointsDelta: 15 }))
      expect(activeLedger).toContainEqual(expect.objectContaining({ sourceKey: 'exercise-day:2026-12-19:rate:40', pointsDelta: 20 }))
      expect(activeLedger).toContainEqual(expect.objectContaining({ sourceKey: 'exercise-day:2026-12-19:rate:60', pointsDelta: 10 }))

      // Next day (2026-12-20) at 23:45: snoozing 30 min crosses midnight -> must NOT spill to 2026-12-21!
      tick = Date.parse('2026-12-20T23:45:00Z')
      await svc.reminderTick()
      // Sunday weekly report is the fourth notification and is deduped below.
      expect(host.ctx.notify).toHaveBeenCalledTimes(4)
      await svc.rpc.snoozeReflection({ minutes: 30 })
      expect(svc.snapshot().settings.reflectionSnoozeDate).toBeNull()
      expect(svc.snapshot().settings.reflectionSnoozeUntil).toBeNull()

      // 2026-12-21 00:20 -> no cross-day debt!
      tick = Date.parse('2026-12-21T00:20:00Z')
      await svc.reminderTick()
      expect(host.ctx.notify).toHaveBeenCalledTimes(4)

      // Sync completed checkin for 2026-12-21 from remote (Android) before 21:00 -> DND at 21:00!
      const adapter = todoScope('habits', svc)
      const localSnap = await adapter.snapshot() as Record<string, unknown>
      const remoteJournals = structuredClone(svc.snapshot().docs.journals)
      remoteJournals.dailyCheckins.unshift(dailyCheckin({
        id: 'daily-checkin:2026-12-21',
        dateKey: '2026-12-21',
        breathSeverity: 0,
        aerobicMinutes: 30,
        strengthDone: false,
        completedAt: tick + 100,
        createdAt: tick + 100,
        updatedAt: tick + 100,
      }))
      await adapter.apply(localSnap, { ...localSnap, journals: remoteJournals }, () => {})
      tick = Date.parse('2026-12-21T21:05:00Z')
      await svc.reminderTick()
      expect(host.ctx.notify).toHaveBeenCalledTimes(4)

      // Explicitly turn off reminder -> persists null with updatedAt > 0 across restart!
      await svc.rpc.configure({ reflectionReminderTime: null })
      expect(svc.snapshot().docs.journals.reflectionReminderTime).toBeNull()
      expect(svc.snapshot().docs.journals.reflectionReminderUpdatedAt).toBeGreaterThan(0)
      expect(effectiveReflectionReminderTime(svc.snapshot().docs.journals)).toBeNull()
    } finally {
      await svc.stop()
    }

    // Restart on next day 2026-12-22 21:05 -> explicit off is preserved!
    tick = Date.parse('2026-12-22T21:05:00Z')
    host = makeHost(dir)
    svc = new TodoService(host.ctx, () => tick, 'UTC')
    await svc.start()
    try {
      expect(effectiveReflectionReminderTime(svc.snapshot().docs.journals)).toBeNull()
      await svc.reminderTick()
      expect(host.ctx.notify).not.toHaveBeenCalled()

      // Privacy: workOnly hides dailyCheckins and sedentary never leaks to cloud scopes
      await svc.rpc.configure({ tasksFolded: true, sedentary: { enabled: false, intervalMinutes: 45 } })
      expect(svc.view().docs.journals.dailyCheckins).toEqual([])
      const habitsCloud = JSON.stringify(project('habits', svc.snapshot().docs))
      const todoCloud = JSON.stringify(project('todo', svc.snapshot().docs))
      expect(habitsCloud).not.toContain('sedentary')
      // Sedentary settings stay private, while the frozen shared pointsRules
      // contract intentionally carries the sedentaryRecovery rule.
      expect(todoCloud).not.toContain('"sedentary":{"')
      expect(todoCloud).toContain('"sedentaryRecovery"')
      // Cloud details() must NOT export dailyCheckins
      const details = todoScope('habits', svc).details!(project('habits', svc.snapshot().docs))
      expect(details.map(d => d.key)).not.toContain('journal.checkins')
      expect(JSON.stringify(details)).not.toContain('daily-checkin:')
    } finally {
      await svc.stop()
    }
  })

  it('discards late clicks and failed deliveries after completion and on day rollover without touching unrelated reminders', async () => {
    let now = Date.parse('2026-12-19T21:05:00Z')
    const host = makeHost(await scratch())
    const svc = new TodoService(host.ctx, () => now, 'UTC')
    await svc.start()
    try {
      await svc.rpc.configure({ reflectionReminderTime: '21:00' })
      await svc.reminderTick()
      const [first] = vi.mocked(host.ctx.notify).mock.calls[0]!
      first.onFailed?.()
      expect(host.shownPrompts).toHaveLength(1)
      const hidden = host.getHideCount()
      const adapter = todoScope('habits', svc)
      const before = await adapter.snapshot()
      const journals = structuredClone(svc.snapshot().docs.journals)
      journals.dailyCheckins.push(dailyCheckin({
        id: 'daily-checkin:2026-12-19', dateKey: '2026-12-19', completedAt: now, createdAt: now, updatedAt: now,
      }))
      await adapter.apply(before, { ...before as object, journals }, () => {})
      expect(host.getHideCount()).toBeGreaterThan(hidden)
      first.onClick?.()
      expect(host.ctx.window.focusPlugin).not.toHaveBeenCalled()
      now += 86_400_000
      await svc.reminderTick()
      const [next] = vi.mocked(host.ctx.notify).mock.calls[1]!
      expect(next.key).toBe('reflection:2026-12-20')
      now += 3 * 3_600_000
      await svc.reminderTick()
      next.onFailed?.()
      next.onClick?.()
      expect(host.ctx.window.focusPlugin).not.toHaveBeenCalled()
      expect(host.shownPrompts).toHaveLength(1)
      for (const [keys] of vi.mocked(host.ctx.dismissNotifications!).mock.calls) {
        expect([...keys].every(key => /^reflection(:2026-12-(19|20))?$/.test(key))).toBe(true)
      }
      expect(host.ctx.dismissNotifications).toHaveBeenCalledWith(new Set(['reflection', 'reflection:2026-12-20']))
    } finally { await svc.stop() }
  })

  it('exports the production habits completion and retracts a delivered reminder on peer completion, replay and restart', async () => {
    const exchange = process.env.TOOLBOX_REFLECTION_EXCHANGE
    const dateKey = '2026-12-19'
    let tick = Date.parse(dateKey + 'T21:01:00Z')
    const sender = new TodoService(makeHost(await scratch()).ctx, () => tick, 'UTC')
    await sender.start()
    let wire: unknown
    try {
      await sender.rpc.saveDailyCheckin({ dateKey, breathSeverity: 0, aerobicMinutes: 30, strengthDone: false, complete: true })
      wire = await todoScope('habits', sender).snapshot()
      if (exchange) writeFileSync(join(exchange, 'desktop-reflection.json'), JSON.stringify(wire, null, 2) + '\n')
    } finally { await sender.stop() }
    if (exchange && existsSync(join(exchange, 'mobile-reflection.json'))) {
      const mobile = JSON.parse(readFileSync(join(exchange, 'mobile-reflection.json'), 'utf8'))
      wire = mobile.data ?? mobile
      console.info('mobile-reflection.json received')
    }
    const dir = await scratch()
    for (const restart of [false, true]) {
      const host = makeHost(dir)
      const svc = new TodoService(host.ctx, () => tick, 'UTC')
      await svc.start()
      try {
        if (!restart) await svc.rpc.configure({ reflectionReminderTime: '21:00' })
        await Promise.all([svc.reminderTick(), svc.reminderTick()])
        const adapter = todoScope('habits', svc)
        if (!restart) {
          expect(host.ctx.notify).toHaveBeenCalledTimes(1)
          const toast = vi.mocked(host.ctx.notify).mock.calls[0]![0]
          expect(toast.key).toBe('reflection:' + dateKey)
          toast.onFailed?.()
          toast.onFailed?.()
          expect(host.shownPrompts).toHaveLength(1)
          await svc.rpc.snoozeReflection({ minutes: 30 })
          vi.mocked(host.ctx.dismissNotifications!).mockClear()
          for (let i = 0; i < 2; i++) {
            const before = await adapter.snapshot()
            await adapter.apply(before, reconcile('habits', before, [wire], tick), () => {})
          }
          toast.onFailed?.()
          expect(host.shownPrompts).toHaveLength(1)
          expect(svc.snapshot().settings.reflectionSnoozeUntil).toBeNull()
          tick += 31 * 60_000
          await svc.reminderTick()
          expect(host.ctx.notify).toHaveBeenCalledTimes(1)
        } else {
          expect(host.ctx.notify).not.toHaveBeenCalled()
        }
        expect(isDailyReflectionCompleted(svc.snapshot().docs.journals, dateKey)).toBe(true)
        expect(svc.snapshot().dueAlerts.reflection).toBeNull()
        expect(host.ctx.dismissNotifications).toHaveBeenCalledWith(new Set(['reflection', 'reflection:' + dateKey]))
        expect(host.getHideCount()).toBeGreaterThan(0)
      } finally { await svc.stop() }
    }
  })

  it('imports, modifies, replays, and round-trips Android wire sample via production codecs and merge', async () => {
    const samplePath = 'C:/Users/HP/AppData/Local/Temp/toolbox-f00a6843-85dc-4499-a601-6918d2bb0096/bridge/android/samples/habits-daily-checkins-wire.json'
    if (!existsSync(samplePath)) return

    const wire = JSON.parse(readFileSync(samplePath, 'utf8')) as { scope: string; data: { todos: unknown; journals: unknown } }
    expect(wire.scope).toBe('habits')

    const dir = await scratch()
    let tick = 1_770_000_200_000
    const host = makeHost(dir)
    const svc = new TodoService(host.ctx, () => tick, 'UTC')
    await svc.start()
    try {
      const adapter = todoScope('habits', svc)
      const localBefore = await adapter.snapshot()
      const merged = reconcile('habits', localBefore, [wire.data], tick)
      await adapter.apply(localBefore, merged, () => {})

      const j = svc.snapshot().docs.journals
      expect(j.dailyCheckins).toHaveLength(3)
      // Verify null vs 0/false preserved and unknown field extensionV1 preserved
      const d17 = j.dailyCheckins.find(c => c.dateKey === '2026-12-17')!
      expect(d17).toMatchObject({ breathSeverity: null, aerobicMinutes: null, strengthDone: null, completedAt: null, extensionV1: '保留' })
      const d16 = j.dailyCheckins.find(c => c.dateKey === '2026-12-16')!
      expect(d16).toMatchObject({ breathSeverity: 1, aerobicMinutes: 45, strengthDone: true, completedAt: 1_770_000_000_020 })
      const d15 = j.dailyCheckins.find(c => c.dateKey === '2026-12-15')!
      expect(d15).toMatchObject({ breathSeverity: 0, aerobicMinutes: 0, strengthDone: false, completedAt: 1_769_913_600_020 })

      // Modify 2026-12-17 on Windows (preserving extensionV1!) and add 2026-12-18
      tick += 10_000
      await svc.rpc.saveDailyCheckin({ dateKey: '2026-12-17', breathSeverity: 2, aerobicMinutes: 105, strengthDone: true, complete: true })
      const progress = computeWeeklyExerciseProgress(svc.snapshot().docs.journals.dailyCheckins, '2026-12-17')
      // 2026-12-15(0, false) + 2026-12-16(45, true) + 2026-12-17(105, true) = 150 min & 2 strength -> met!
      expect(progress).toMatchObject({ aerobicMinutes: 150, strengthDays: 2, aerobicStatus: 'met', strengthStatus: 'met', bothMet: true })

      // Verify commutativity & idempotence against Android wire sample + legacy document without dailyCheckins
      const exported = await adapter.snapshot() as { journals: unknown }
      const ab = merge('journals', exported.journals, wire.data.journals, tick)
      const ba = merge('journals', wire.data.journals, exported.journals, tick)
      expect(canonical(ab)).toBe(canonical(ba))
      expect(canonical(merge('journals', ab, ab, tick))).toBe(canonical(ab))

      const legacyRemote = decodeDocument('journals', { version: 1, entries: [], reflectionTopics: [] })
      const withLegacy = merge('journals', exported.journals, legacyRemote, tick)
      expect(withLegacy.dailyCheckins).toEqual(ab.dailyCheckins)
    } finally {
      await svc.stop()
    }
  })
})
