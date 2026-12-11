import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PluginActionBus } from '@toolbox/sdk'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import { dayKey, isRadarTodo, isToday } from '../plugins/todo/src/dates'
import { GithubContents } from '../plugins/todo/src/main/githubSync'
import { forCloud, merge } from '../plugins/todo/src/main/merge'
import { reorderIds, sortByOrder } from '../plugins/todo/src/ui/dnd'
import { rewardBalance } from '../plugins/todo/src/main/rewards'
import { advanceReminders } from '../plugins/todo/src/main/scheduler'
import { decodeDocument, reminder, todo as decodeTodo } from '../plugins/todo/src/model'
import { TodoService } from '../plugins/todo/src/main/service'
import { Storage } from '../plugins/todo/src/main/storage'
import { taskForm } from '../plugins/todo/src/ui/editors'
import { formText } from '../plugins/todo/src/ui/shared'
import { sortTasks } from '../plugins/todo/src/ui/tasks'
import { builtinPlugins } from '../apps/host/src/main/registry'
import sampleManifest from './fixtures/sample/plugin.json'
import { scratch } from './support'

const diskRace = vi.hoisted(() => ({ afterWrite: undefined as ((path: string) => Promise<void>) | undefined }))
vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return { ...real, writeFile: async (...args: Parameters<typeof real.writeFile>) => {
    await real.writeFile(...args)
    await diskRace.afterWrite?.(String(args[0]))
  } }
})

const now = Date.parse('2026-12-05T23:45:01.012Z')
function context(dataDir: string) {
  const secrets = new Map<string, string>()
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir, actions: new PluginActionBus(),
    secrets: { get: async (key: string) => secrets.get(key), set: async (key: string, value: string) => { secrets.set(key, value) },
      delete: async (key: string) => { secrets.delete(key) } },
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    registerHotkey: vi.fn<PluginHostContext['registerHotkey']>(() => true), unregisterHotkeys: vi.fn(),
    emit: vi.fn<PluginHostContext['emit']>(), notify: vi.fn<PluginHostContext['notify']>(),
  } satisfies PluginHostContext
  return { ctx, secrets }
}
async function withService(run: (service: TodoService, rpc: TodoService['rpc'], host: ReturnType<typeof context>) => Promise<void>, fetcher?: typeof fetch, clock = () => now, zone = 'UTC') {
  const host = context(await scratch())
  const service = new TodoService(host.ctx, fetcher, clock, zone)
  await service.start()
  try { await run(service, service.rpc, host) }
  finally { await service.stop() }
}

it('links Plan completion, reopens only affected rows, deduplicates promotion and preserves dangling plan links', async () => {
  await withService(async (svc, rpc) => {
    const parent = await rpc.savePlan({ title: 'Move a Plan' })
    const left = await rpc.savePlan({ title: 'Left', parentId: parent.id })
    const right = await rpc.savePlan({ title: 'Right', parentId: parent.id })
    await rpc.togglePlan({ id: parent.id })
    expect(svc.snapshot().docs.todos.plans.every(item => item.done && item.doneAt === now + 1 && item.status === 'completed')).toBe(true)
    await rpc.togglePlan({ id: left.id })
    expect(svc.snapshot().docs.todos.plans.find(item => item.id === right.id)?.done).toBe(true)
    expect(svc.snapshot().docs.todos.plans.find(item => item.id === parent.id)?.status).toBe('active')
    await rpc.togglePlan({ id: left.id })
    expect(svc.snapshot().docs.todos.plans.find(item => item.id === parent.id)?.done).toBe(true)
    const legacy = await rpc.saveTodo({ text: ' move A PLAN ', planScope: 'day', planTarget: '2026-12-03', planId: parent.id })
    expect((await rpc.sendPlan({ id: parent.id })).task.id).toBe(legacy.id)
    await rpc.deleteTodo({ id: legacy.id })
    await rpc.saveTodo({ text: 'Move a Plan', planScope: 'day', planTarget: '2026-12-06',
      reminder: { date: '2026-12-08', time: '09:00', timeZone: 'UTC' } })
    const [added, duplicate] = await Promise.all([rpc.sendPlan({ id: parent.id }), rpc.sendPlan({ id: parent.id })])
    expect(added).toMatchObject({ reused: false, task: { planTarget: '2026-12-05', parentId: null, planId: parent.id,
      reminder: { date: '2026-12-06', time: '00:16', timeZone: 'UTC', nextAt: Date.parse('2026-12-06T00:16:00Z') } } })
    expect(duplicate).toMatchObject({ reused: true, task: { id: added.task.id } })
    await rpc.saveHabit({ name: 'Practice', planId: parent.id })
    await rpc.deletePlan({ id: parent.id })
    expect(svc.snapshot().docs.todos.habits[0]?.planId).toBe(parent.id)
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === legacy.id)?.planId).toBe(parent.id)
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === added.task.id)?.planId).toBe(parent.id)
  })
})

it.each(['explicit', 'automatic'] as const)('promotes into the single task list without interpreting a legacy %s Radar label', async kind => {
  await withService(async (svc, rpc) => {
    const date = svc.snapshot().today
    const plan = await rpc.savePlan({ title: 'Ship the plan' })
    const existing = await rpc.saveTodo({ text: plan.title, planScope: 'day', ...(kind === 'explicit'
      ? { planTarget: date, bucket: 'radar' }
      : { planTarget: '2026-12-20', reminder: { date, time: '19:00' } }) })
    const added = await rpc.sendPlan({ id: plan.id })
    expect(added).toMatchObject({ reused: kind === 'explicit', task: { planTarget: date } })
    expect(added.task.id === existing.id).toBe(kind === 'explicit')
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === existing.id)).toMatchObject({ bucket: existing.bucket, planTarget: existing.planTarget })
    expect(await rpc.sendPlan({ id: plan.id })).toMatchObject({ reused: true, task: { id: added.task.id } })
  }, undefined, () => Date.parse('2026-12-05T09:00:00Z'))
})

it('uses a planned day before the reminder date when sorting Active and Radar todos', async () => {
  await withService(async (svc, rpc) => {
    const today = svc.snapshot().today
    const reminder = { date: '2026-12-20', time: '19:00' }
    const scheduled = await rpc.saveTodo({ text: 'Start now, remind later', planScope: 'day', planTarget: today, reminder })
    expect(isRadarTodo(scheduled, today)).toBe(false)
    expect(isRadarTodo({ ...scheduled, planTarget: '2026-12-19' }, today)).toBe(false)
    expect(isRadarTodo({ ...scheduled, planScope: 'backlog', planTarget: null }, today)).toBe(true)
    expect(isRadarTodo({ ...scheduled, bucket: 'radar' }, today)).toBe(true)
    expect(isRadarTodo({ ...scheduled, planTarget: '2026-12-20', bucket: 'active' }, today)).toBe(false)
  })
})

it('links and timestamps an unlinked Today todo reused by Send Plan, without overwriting an existing link', async () => {
  await withService(async (svc, rpc) => {
    const today = svc.snapshot().today
    const plan = await rpc.savePlan({ title: 'Start now, remind later' })
    const existing = await rpc.saveTodo({ text: plan.title, planScope: 'day', planTarget: today,
      reminder: { date: '2026-12-21', time: '19:00' } })
    const linked = { ...existing, planId: plan.id, updatedAt: existing.updatedAt + 1 }
    expect(await rpc.sendPlan({ id: plan.id })).toEqual({ reused: true, task: linked })
    const other = await rpc.savePlan({ title: plan.title })
    expect(await rpc.sendPlan({ id: other.id })).toEqual({ reused: true, task: linked })
    expect(svc.snapshot().docs.todos.todos).toEqual([linked])
  })
})

it.each(['backlog', 'today'] as const)('moves only carryover children with their carryover parent to %s', async action => {
  await withService(async (svc, rpc) => {
    const yesterday = '2026-12-04'
    const parent = await rpc.saveTodo({ text: 'Carryover parent', planScope: 'day', planTarget: yesterday })
    const child = await rpc.saveTodo({ text: 'Carryover child', parentId: parent.id, focusOrder: 1 })
    const overdue = await rpc.saveTodo({ text: 'Overdue reminder', parentId: parent.id, planScope: 'backlog',
      reminder: { date: yesterday, time: '19:00' } })
    const future = await rpc.saveTodo({ text: 'Tomorrow child', parentId: parent.id, planScope: 'day', planTarget: '2026-12-06',
      reminder: { date: '2026-12-06', time: '19:00' } })
    const rescheduledChild = await rpc.saveTodo({ text: 'Child with only its reminder rescheduled', parentId: parent.id,
      reminder: { date: yesterday, time: '19:00' } })
    const rescheduled = await rpc.quickPatchTodo({ id: rescheduledChild.id, patch: { reminder: { date: '2026-12-06', time: '19:00' } } })
    const radar = await rpc.saveTodo({ text: 'Child kept on Radar', parentId: parent.id, bucket: 'radar' })
    const completed = await rpc.saveTodo({ text: 'Completed child', parentId: parent.id })
    await rpc.toggleTodo({ id: completed.id, done: true })
    const deleted = await rpc.saveTodo({ text: 'Deleted child', parentId: parent.id })
    await rpc.deleteTodo({ id: deleted.id })
    const unrelated = await rpc.saveTodo({ text: 'Other carryover', planScope: 'day', planTarget: yesterday })
    await rpc.completeMorningReset({ actions: [{ id: parent.id, action }] })
    const snap = svc.snapshot(), rows = snap.docs.todos.todos
    const schedule = action === 'today' ? { planScope: 'day', planTarget: snap.today } : { planScope: 'backlog', planTarget: null }
    expect(rows.find(item => item.id === parent.id)).toMatchObject(schedule)
    for (const moved of [child, overdue]) {
      expect(rows.find(item => item.id === moved.id)).toMatchObject({ ...schedule, reminder: null, focusOrder: null })
    }
    expect(rows.find(item => item.id === future.id)).toMatchObject({ planTarget: future.planTarget, reminder: future.reminder })
    expect(rows.find(item => item.id === rescheduled.id)).toMatchObject({ planTarget: yesterday, reminder: rescheduled.reminder })
    for (const untouched of [completed, deleted, unrelated, radar]) {
      expect(rows.find(item => item.id === untouched.id)?.planTarget).toBe(yesterday)
    }
    expect(snap.settings.morningResetDate).toBe(snap.today)
  })
})

it('accumulates standalone focus independently of Todo changes and settles whole minutes next day', async () => {
  let tick = now
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Unrelated task' })
    await rpc.standaloneFocus({ action: 'setRate', pointsPerMinute: 3 })
    expect(await rpc.standaloneFocus({ action: 'start' })).toMatchObject({ runningStartedAt: now, pointsPerMinute: 3 })
    tick += 60_000
    await rpc.deleteTodo({ id: task.id })
    expect((await rpc.standaloneFocus({ action: 'start' })).runningStartedAt).toBe(now)
    tick += 90_800
    expect(await rpc.standaloneFocus({ action: 'stop' })).toMatchObject({ runningStartedAt: null, todaySeconds: 151, monthSeconds: 151 })
    expect(svc.snapshot().docs.rewards.ledger).toEqual([])
    tick = Date.parse('2026-12-06T00:00:00Z')
    await svc.reminderTick()
    expect(await rpc.standaloneFocus({ action: 'stop' })).toMatchObject({ dayKey: '2026-12-06', todaySeconds: 0, monthSeconds: 151, settledDays: ['2026-12-05'] })
    expect(svc.snapshot().docs.rewards.ledger).toMatchObject([{ kind: 'earn', pointsDelta: 6, dayKey: '2026-12-05',
      sourceKey: 'focus-daily:2026-12-05', title: '每日专注兑换', detail: '2 分钟 × 3 分/分钟' }])
    tick = Date.parse('2027-01-01T00:00:00Z')
    expect(await rpc.standaloneFocus({ action: 'stop' })).toMatchObject({ monthKey: '2027-01', monthSeconds: 0, todaySeconds: 0 })
    expect(svc.snapshot().docs.rewards.ledger).toHaveLength(1)
    await expect(rpc.standaloneFocus({ action: 'setRate', pointsPerMinute: -1 })).rejects.toThrow()
  }, undefined, () => tick)
})

it('presents committed focus sessions, hides without stopping, and recalls the same timer', async () => {
  const { ctx } = context(await scratch())
  const update = vi.fn(), show = vi.fn(), dispose = vi.fn()
  const attach = vi.fn<NonNullable<PluginHostContext['window']['attachFocusHud']>>(() => ({ update, show, dispose }))
  const service = new TodoService({ ...ctx, window: { ...ctx.window, attachFocusHud: attach } }, undefined, () => now, 'UTC')
  await service.start()
  try {
    const [controls] = attach.mock.calls[0]!
    await service.rpc.standaloneFocus({ action: 'start' })
    expect(update).toHaveBeenLastCalledWith({ startedAt: now, todaySeconds: 0 })
    controls.visibilityChanged(false)
    expect(service.snapshot()).toMatchObject({ focusHudHidden: true, settings: { focusTracker: { runningStartedAt: now } } })
    service.rpc.showFocusHud()
    expect(show).toHaveBeenCalledOnce()
    controls.visibilityChanged(true)
    expect(service.snapshot().focusHudHidden).toBe(false)
    await controls.stop()
    expect(update).toHaveBeenLastCalledWith(null)
    expect(service.snapshot().settings.focusTracker.runningStartedAt).toBeNull()
  } finally { await service.stop() }
  expect(dispose).toHaveBeenCalledOnce()
})

it('splits a persisted running focus session at midnight on startup and resets the month', async () => {
  const host = context(await scratch())
  let tick = Date.parse('2026-12-31T23:57:45Z')
  const first = new TodoService(host.ctx, undefined, () => tick, 'UTC')
  await first.start()
  await first.rpc.standaloneFocus({ action: 'start' })
  await first.stop()
  tick = Date.parse('2027-01-01T00:01:25Z')
  const second = new TodoService(host.ctx, undefined, () => tick, 'UTC')
  await second.start()
  try {
    expect(second.snapshot().settings.focusTracker.sessionStartedAt).toBe(Date.parse('2026-12-31T23:57:45Z'))
    expect(second.snapshot().settings.focusTracker).toMatchObject({ dayKey: '2027-01-01', monthKey: '2027-01',
      todaySeconds: 0, monthSeconds: 0, runningStartedAt: Date.parse('2027-01-01T00:00:00Z') })
    expect(second.snapshot().docs.rewards.ledger).toMatchObject([{ pointsDelta: 2, sourceKey: 'focus-daily:2026-12-31' }])
    expect(await second.rpc.standaloneFocus({ action: 'stop' })).toMatchObject({ todaySeconds: 85, monthSeconds: 85 })
  } finally { await second.stop() }
})

it('allows two manual journals on the same day', async () => {
  await withService(async (svc, rpc) => {
    const dateKey = svc.snapshot().today
    const first = await rpc.saveJournal({ dateKey, title: 'First journal' })
    const second = await rpc.saveJournal({ dateKey, title: 'Second journal' })
    expect(second.id).not.toBe(first.id)
    expect(svc.snapshot().docs.journals.entries.map(entry => entry.title).sort()).toEqual(['First journal', 'Second journal'])
    await rpc.saveJournal({ id: first.id, energyLevel: 5, upsertByDate: true })
    expect(svc.snapshot().docs.journals.entries.find(entry => entry.id === first.id)?.energyLevel).toBe(5)
    expect(svc.snapshot().docs.journals.entries.find(entry => entry.id === second.id)?.energyLevel).toBeNull()
  })
})

it.each([{ mood: 'calm' }, { energyLevel: 4 }, { tomorrowOneThing: 'Finish the draft' }])(
  'accepts bodyless journal creation and editing with %o', async reflection => {
    await withService(async (svc, rpc) => {
      const created = await rpc.saveJournal({ ...reflection, content: '' })
      expect(created).toMatchObject({ ...reflection, title: '', content: '' })
      await rpc.saveJournal({ id: created.id, content: 'A first draft' })
      const edited = await rpc.saveJournal({ id: created.id, content: '' })
      expect(edited).toMatchObject({ ...reflection, id: created.id, content: '' })
      expect(svc.snapshot().docs.journals.entries).toEqual([edited])
    })
  },
)

it('rejects an empty journal even when whitespace is supplied', async () => {
  await withService(async (svc, rpc) => {
    await expect(rpc.saveJournal({ title: ' ', content: '', tomorrowOneThing: '  ' })).rejects.toThrow('请填写至少一项日记内容')
    expect(svc.snapshot().docs.journals.entries).toEqual([])
  })
})

it('upserts a live journal by date only when rapid reflection writes opt in', async () => {
  await withService(async (svc, rpc) => {
    const date = svc.snapshot().today
    const deleted = await rpc.saveJournal({ dateKey: date, title: 'Removed entry' })
    await rpc.deleteJournal({ id: deleted.id })
    const other = await rpc.saveJournal({ dateKey: '2026-12-04', title: 'Yesterday' })
    const [initial, updated, final] = await Promise.all([
      rpc.saveJournal({ upsertByDate: true, dateKey: date, title: 'Reflection', content: 'Keep this body', tomorrowOneThing: 'A' }),
      rpc.saveJournal({ upsertByDate: true, energyLevel: 4, tomorrowOneThing: 'B' }),
      rpc.saveJournal({ upsertByDate: true, dateKey: date, mood: 'fulfilled' }),
    ])
    expect(initial.id).not.toBe(deleted.id)
    expect(updated.id).toBe(initial.id)
    expect(final).toMatchObject({ id: initial.id, title: 'Reflection', content: 'Keep this body', dateKey: date,
      tomorrowOneThing: 'B', energyLevel: 4, mood: 'fulfilled' })
    const liveEntries = svc.snapshot().docs.journals.entries.filter(item => item.deletedAt === null)
    expect(liveEntries.filter(item => item.dateKey === date).map(item => item.id)).toEqual([initial.id])
    expect(liveEntries.find(item => item.id === other.id)).toMatchObject({ title: 'Yesterday', energyLevel: null })
  })
})

it('seeds a minimal reward catalog and migrates completed legacy tasks', async () => {
  await withService(async (svc, rpc) => {
    const long = '完整标题'.repeat(200)
    const week = await rpc.saveTodo({ text: long, planScope: 'week', planTarget: '2026-W49' })
    await rpc.toggleTodo({ id: week.id })
    await rpc.migrate({ destination: 'plan' })
    expect(svc.snapshot().docs.todos.plans[0]).toMatchObject({ title: long, done: true, doneAt: now + 1, status: 'completed', periodKey: '2026-11-30' })
    const month = await rpc.saveTodo({ text: 'Month', planScope: 'month', planTarget: '2026-12' })
    await rpc.toggleTodo({ id: month.id })
    await rpc.migrate({ destination: 'backlog' })
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === month.id)).toMatchObject({ done: true, doneAt: now + 1, planTarget: null, planScope: 'backlog' })
    expect(await rpc.seed()).toBe(true)
    expect(svc.snapshot().docs.rewards.rules.map(row => row.name)).toEqual(['咬手指', '二郎腿'])
    expect(svc.snapshot().docs.rewards.rewards.map(item => item.createdAt)).toEqual([1, 2, 3, 4])
    const existing = svc.snapshot().docs.rewards.rules[0]!
    await rpc.saveRule({ id: existing.id, name: '自定义' })
    expect(await rpc.seed()).toBe(false)
    expect(svc.snapshot().docs.rewards.rules[0]?.name).toBe('自定义')
  })
})

it('defaults new and updated reminders and habit schedules to the device zone', async () => {
  let tick = Date.parse('2026-12-06T00:55:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    const date = '2026-12-05'
    const habit = await rpc.saveHabit({ name: 'Practice', frequencyKind: 'weekdays', weekdays: [6], reminderTime: '20:00' })
    const task = await rpc.saveTodo({ text: 'Local reminder', reminder: { date, time: '20:00' } })
    expect(svc.snapshot().today).toBe(date)
    expect(svc.snapshot().settings).not.toHaveProperty('reminderTimeZone')
    expect(task.reminder).toMatchObject({ timeZone: svc.zone, nextAt: Date.parse('2026-12-06T01:00:00Z') })

    await svc.reminderTick()
    expect(ctx.notify).not.toHaveBeenCalled()
    tick = Date.parse('2026-12-06T01:02:00Z')
    await svc.reminderTick()
    await svc.reminderTick()
    expect(ctx.notify.mock.calls.map(([value]) => value.body)).toEqual([task.text, habit.name])
    expect(svc.snapshot().settings.habitRemindedOn[habit.id]).toBe(date)

    const explicit = await rpc.saveTodo({ id: task.id, reminder: { date: '2026-12-06', time: '10:00', timeZone: 'UTC' } })
    expect(explicit.reminder).toMatchObject({ timeZone: 'UTC', nextAt: Date.parse('2026-12-06T10:00:00Z') })
    const updated = await rpc.saveTodo({ id: task.id, reminder: { date: '2026-12-06', time: '10:00' } })
    expect(updated.reminder).toMatchObject({ timeZone: svc.zone, nextAt: Date.parse('2026-12-06T15:00:00Z') })
    const invalidZone = await rpc.saveTodo({ text: 'Invalid timezone', reminder: { date, time: '20:00', timeZone: 'Mars/Olympus' } })
    expect(invalidZone.reminder?.timeZone).toBe('Asia/Shanghai')
  }, undefined, () => tick, 'America/New_York')
})

it('keeps recurrence delivery metadata on non-reminder drawer changes', async () => {
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Weekly reminder', planTarget: '2026-12-05', reminder: { date: '2026-12-20', time: '18:00', timeZone: 'UTC',
      repeat: { kind: 'weekly', interval: 2, weekdays: [0] } } })
    const form = new FormData()
    for (const [key, value] of Object.entries({ text: task.text, planTarget: '2026-12-05', reminderTime: '18:00', repeat: 'weekly', planId: '', rewardPoints: '-5' })) form.set(key, value)
    expect(taskForm(form, '2026-12-05', task)).toEqual({ rewardPoints: -5 })
    form.set('reminderTime', '19:00')
    await rpc.quickPatchTodo({ id: task.id, patch: taskForm(form, '2026-12-05', task) })
    expect(svc.snapshot().docs.todos.todos.find(row => row.id === task.id)).toMatchObject({ rewardPoints: -5,
      reminder: { date: '2026-12-20', time: '19:00', timeZone: 'UTC', repeat: { kind: 'weekly', interval: 2, weekdays: [0] } } })
  })
})

it('sends planScope and planTarget together when saving a schedule change over a concurrent backlog sync', async () => {
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Scheduled task', planScope: 'day', planTarget: '2026-12-05' })
    await svc.change(docs => {
      Object.assign(docs.todos.todos.find(item => item.id === task.id)!, { planScope: 'backlog', planTarget: null })
    }, false, 'cloud')
    const form = new FormData()
    form.set('text', task.text)
    form.set('planTarget', '2026-12-06')
    const patch = taskForm(form, '2026-12-05', task)
    expect(patch).toEqual({ planScope: 'day', planTarget: '2026-12-06' })
    await rpc.quickPatchTodo({ id: task.id, patch })
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === task.id)).toMatchObject(patch)
  })
})

it('normalizes CRLF and CR line endings to LF in formText and across all Todo RPC text fields', async () => {
  const data = new FormData()
  data.set('text', 'Line 1\r\nLine 2\rLine 3\nLine 4')
  expect(formText(data, 'text')).toBe('Line 1\nLine 2\nLine 3\nLine 4')

  await withService(async (svc, rpc) => {
    const t = await rpc.saveTodo({ text: 'Todo A\r\nTodo B\rTodo C' })
    expect(t.text).toBe('Todo A\nTodo B\nTodo C')

    const p = await rpc.savePlan({ title: 'Plan 1\r\nPlan 2', note: 'Note 1\r\nNote 2' })
    expect(p.title).toBe('Plan 1\nPlan 2')
    expect(p.note).toBe('Note 1\nNote 2')

    await rpc.saveFocus({ text: 'Focus 1\r\nFocus 2' })
    expect(svc.snapshot().docs.todos.stageFocus.text).toBe('Focus 1\nFocus 2')

    const th = await rpc.saveThought({ title: 'Thought 1\r\nLine 2', content: 'Body 1\r\nBody 2\rBody 3' })
    expect(th.title).toBe('Thought 1\nLine 2')
    expect(th.content).toBe('Body 1\nBody 2\nBody 3')

    const j = await rpc.saveJournal({ title: 'Journal 1\r\nSub', content: 'Para 1\r\n\r\nPara 2', dateKey: '2026-12-05' })
    expect(j.title).toBe('Journal 1\nSub')
    expect(j.content).toBe('Para 1\n\nPara 2')

    const rule = await rpc.saveRule({ name: 'Rule\r\nName', triggerKind: 'todo_complete', points: 5, keyword: 'k1,\r\nk2' })
    expect(rule.name).toBe('Rule\nName')
    expect(rule.keyword).toBe('k1,\nk2')

    const reward = await rpc.saveReward({ name: 'Reward\r\nName', cost: 10, note: 'Reward note 1\r\nReward note 2' })
    expect(reward.name).toBe('Reward\nName')
    expect(reward.note).toBe('Reward note 1\nReward note 2')
  })
})

it('brings a future-reminded subtask into today and toggles a today subtask back to backlog', async () => {
  const morning = Date.parse('2026-12-05T08:00:00Z')
  await withService(async (svc, rpc) => {
    const parent = await rpc.saveTodo({ text: 'Parent task' })
    const futureSub = await rpc.saveTodo({
      text: 'Future subtask', parentId: parent.id, planScope: 'day', planTarget: '2026-12-08',
      reminder: { date: '2026-12-08', time: '09:00', timeZone: 'UTC' },
    })
    const todaySub = await rpc.saveTodo({ text: 'Today subtask', parentId: parent.id, planScope: 'day', planTarget: '2026-12-05' })

    expect(isToday(futureSub, '2026-12-05', 'UTC', morning)).toBe(false)
    await rpc.postpone({ ids: [futureSub.id] })
    const promoted = svc.snapshot().docs.todos.todos.find(item => item.id === futureSub.id)!
    expect(promoted).toMatchObject({ planScope: 'day', planTarget: '2026-12-05', reminder: { date: '2026-12-05', time: '09:00' } })
    expect(isToday(promoted, '2026-12-05', 'UTC', morning)).toBe(true)

    expect(isToday(todaySub, '2026-12-05', 'UTC', morning)).toBe(true)
    await rpc.quickPatchTodo({ id: todaySub.id, patch: { planScope: 'backlog', reminder: null } })
    const demoted = svc.snapshot().docs.todos.todos.find(item => item.id === todaySub.id)!
    expect(demoted).toMatchObject({ planScope: 'backlog', planTarget: null })
    expect(isToday(demoted, '2026-12-05', 'UTC', morning)).toBe(false)
  }, undefined, () => morning, 'UTC')
})

it('fires a missed same-day habit reminder once after a sleep clock jump and does not re-fire', async () => {
  let tick = Date.parse('2026-12-06T08:00:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    const habit = await rpc.saveHabit({ name: 'Morning stretch', reminderTime: '08:20' })
    await svc.reminderTick()
    expect(ctx.notify).not.toHaveBeenCalled()

    tick = Date.parse('2026-12-06T08:35:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: '习惯提醒', body: habit.name }))
    expect(svc.snapshot().settings.habitRemindedOn[habit.id]).toBe('2026-12-06')

    await svc.reminderTick()
    tick = Date.parse('2026-12-06T09:00:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)
  }, undefined, () => tick, 'UTC')
})

it.each([false, true])('skips idle reminders and background sync without a token when sync enabled is %s', async githubSyncEnabled => {
  const host = context(await scratch())
  const disk = new Storage(host.ctx.dataDir)
  const { settings } = await disk.load()
  await disk.commit({ settings: { ...settings, githubSyncEnabled, githubSyncRepo: 'test/private' } })
  const fetcher = vi.fn<typeof fetch>()
  const svc = new TodoService(host.ctx, fetcher, () => now, 'UTC')
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const clone = vi.spyOn(globalThis, 'structuredClone')
  const commit = vi.spyOn(Storage.prototype, 'commit')
  try {
    await svc.start()
    clone.mockClear()
    commit.mockClear()
    host.ctx.emit.mockClear()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(clone).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(host.ctx.emit).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
    expect(await svc.syncNow()).toMatchObject({ today: '2026-12-05', hasPat: false, sync: { running: false } })
    expect(clone).toHaveBeenCalledTimes(1)
  } finally {
    await svc.stop()
    clone.mockRestore()
    commit.mockRestore()
    vi.useRealTimers()
  }
})

it('reschedules for a new reminder, the next habit, and midnight without waiting for a polling interval', async () => {
  const host = context(await scratch())
  const svc = new TodoService(host.ctx, undefined, () => Date.now(), 'UTC')
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-12-05T23:57:00Z'))
  try {
    await svc.start()
    // This test advances a fake clock by minutes while real disk I/O cannot advance with it.
    await svc.rpc.configure({ vaultEnabled: false })
    let notify!: () => void
    host.ctx.notify.mockImplementation(() => notify())
    const task = new Promise<void>(resolve => { notify = resolve })
    await svc.rpc.saveHabit({ name: 'Evening habit', reminderTime: '23:59' })
    await svc.rpc.saveTodo({ text: 'Evening todo', reminder: { date: '2026-12-05', time: '23:58' } })
    await vi.advanceTimersByTimeAsync(59_999)
    expect(host.ctx.notify).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await task
    expect(host.ctx.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Evening todo' }))

    const habit = new Promise<void>(resolve => { notify = resolve })
    await vi.advanceTimersByTimeAsync(60_000)
    await habit
    expect(host.ctx.notify.mock.calls.map(([value]) => value.body)).toEqual(['Evening todo', 'Evening habit'])

    const midnight = new Promise<void>(resolve => host.ctx.emit.mockImplementation((_, value) => {
      if ((value as { today: string }).today === '2026-12-06') resolve()
    }))
    await vi.advanceTimersByTimeAsync(60_000)
    await midnight
    expect(svc.snapshot().today).toBe('2026-12-06')
    expect(host.ctx.notify).toHaveBeenCalledTimes(2)
  } finally {
    await svc.stop()
    vi.useRealTimers()
  }
})

it('snoozes a recurring delivery without moving the original daily recurrence', async () => {
  let tick = Date.parse('2026-12-05T12:00:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    const task = await rpc.saveTodo({ text: 'Daily at 12:01', reminder: { date: '2026-12-05', time: '12:01', repeat: { kind: 'daily' } } })
    const current = () => svc.snapshot().docs.todos.todos.find(row => row.id === task.id)!
    const original = task.reminder!
    tick = original.nextAt!
    await svc.reminderTick()
    expect(current().reminder).toMatchObject({ lastFiredAt: tick, nextAt: Date.parse('2026-12-06T12:01:00Z') })
    const snoozed = await rpc.snoozeTodo({ id: task.id, mode: '15m' })
    tick += 15 * 60_000
    expect(snoozed.reminder).toEqual({ ...original, nextAt: tick, lastFiredAt: null })
    await svc.reminderTick()
    expect(current().reminder).toEqual({ ...original, lastFiredAt: tick, nextAt: Date.parse('2026-12-06T12:01:00Z') })
    expect(current().updatedAt).toBe(snoozed.updatedAt)
    expect(ctx.notify).toHaveBeenCalledTimes(2)
  }, undefined, () => tick)
})

it('normalizes CRLF and standalone CR in next steps and guardrails without discarding lines', async () => {
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Task', nextStep: 'A\r\nB\rC' })
    expect(task.nextStep).toBe('A\nB\nC')
    await rpc.quickPatchTodo({ id: task.id, patch: { nextStep: 'First\r\nSecond\rThird' } })
    await rpc.saveFocus({ text: 'Focus', guardrails: ['Start\r\nFinish', 'Pause\rResume'] })
    await rpc.saveFocus({ text: 'Updated' })
    expect(svc.snapshot().docs.todos.todos[0]?.nextStep).toBe('First\nSecond\nThird')
    expect(svc.snapshot().docs.todos.stageFocus.guardrails).toEqual(['Start\nFinish', 'Pause\nResume'])
  })
})

it('commits due reminders once, fires quick-add and reverses repeating parent and child rewards together', async () => {
  let tick = now
  await withService(async (svc, rpc, { ctx }) => {
    await rpc.seed()
    const parent = await rpc.saveTodo({ text: 'Habitual task', rewardPoints: 5, strongAlert: true, reminder: { date: '2026-12-06', time: '00:00', timeZone: 'UTC', repeat: { kind: 'daily' } } })
    const child = await rpc.saveTodo({ text: 'Child task', rewardPoints: 2, parentId: parent.id })
    tick = Date.parse('2026-12-06T00:01:00Z')
    await svc.reminderTick()
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: parent.text, silent: false }))
    const saved = JSON.parse(await readFile(join(ctx.dataDir, 'todos.json'), 'utf8'))
    expect(saved.todos.find((item: { id: string }) => item.id === parent.id)).toMatchObject({ updatedAt: parent.updatedAt,
      reminder: { lastFiredAt: parent.reminder?.nextAt, nextAt: Date.parse('2026-12-07T00:00:00Z') } })
    await rpc.toggleTodo({ id: child.id })
    expect(svc.snapshot().docs.rewards.ledger.filter(value => value.revokedAt === null)).toHaveLength(2)
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === child.id)?.done).toBe(false)
    await rpc.undoTodo()
    expect(svc.snapshot().docs.rewards.ledger.every(value => value.revokedAt !== null && value.revokedAt > value.createdAt)).toBe(true)
    const hotkey = ctx.registerHotkey.mock.calls.find(([name, keys]) => name === 'quick-add' && keys === 'Ctrl+Alt+N')
    hotkey?.[2]()
    expect(ctx.window.focusPlugin).toHaveBeenCalledWith('todo')
    expect(svc.snapshot().quickAdd).toBe(1)
  }, undefined, () => tick)
})

it('ignores a stale completion undo without consuming the latest action', async () => {
  await withService(async (svc, rpc) => {
    const first = await rpc.saveTodo({ text: 'First task' })
    const last = await rpc.saveTodo({ text: 'Latest task' })
    await rpc.toggleTodo({ id: first.id, done: true })
    await rpc.toggleTodo({ id: last.id, done: true })
    await rpc.undoTodo({ todoId: first.id })
    expect(svc.snapshot().docs.todos.todos.every(t => t.done)).toBe(true)
    expect(svc.snapshot().canUndo).toBe(true)
    await rpc.undoTodo({ todoId: last.id })
    expect(Object.fromEntries(svc.snapshot().docs.todos.todos.map(t => [t.id, t.done]))).toEqual({ [last.id]: false, [first.id]: true })
    expect(svc.snapshot().canUndo).toBe(false)
  })
})

it('applies a Todo edit patch to the latest synced row and keeps an explicit reminder removal', async () => {
  let tick = now
  await withService(async (svc, rpc) => {
    const original = await rpc.saveTodo({ text: 'Title at open' })
    const synced = reminder({ date: '2026-12-07', time: '10:00', timeZone: 'UTC',
      nextAt: Date.parse('2026-12-07T10:00:00Z'), syncedField: true })
    tick += 1_000
    await svc.change(docs => Object.assign(docs.todos.todos[0]!, { reminder: synced, strongAlert: true, pinned: true, updatedAt: tick }), false, 'cloud')
    tick += 1_000
    expect(await rpc.saveTodo({ id: original.id })).toMatchObject({ updatedAt: tick - 1_000 })
    expect(await rpc.saveTodo({ id: original.id, text: 'Edited title' })).toMatchObject({ text: 'Edited title', reminder: synced, strongAlert: true, pinned: true })
    expect(await rpc.saveTodo({ id: original.id, reminder: null })).toMatchObject({ text: 'Edited title', reminder: null, pinned: true })
  }, undefined, () => tick)
})

it('stamps edits above the effective time of future cloud records and preserves them on merge', async () => {
  const future = now + 300_000
  const remote = decodeDocument('todos', {
    todos: [{ id: 'x', text: 'Cloud', createdAt: future - 5, updatedAt: future - 1, doneAt: future }],
    habits: [{ id: 'h', name: 'Cloud habit', updatedAt: future, completedDates: ['2026-12-05'], checkUpdatedAt: { '2026-12-05': future + 7 } }],
    plans: [{ id: 'p', title: 'Cloud plan', updatedAt: future }],
    categories: [{ id: 'c', name: 'Cloud category', updatedAt: future }],
    stageFocus: { text: 'Cloud focus', updatedAt: future },
  })
  await withService(async (svc, rpc) => {
    await svc.change(docs => { docs.todos = remote }, false, 'cloud')
    expect(await rpc.saveTodo({ id: 'x', text: 'Desktop' })).toMatchObject({ updatedAt: future + 1 })
    expect(await rpc.toggleTodo({ id: 'x' })).toMatchObject({ doneAt: future + 2, updatedAt: future + 2 })
    await rpc.undoTodo()
    expect(await rpc.saveCategory({ id: 'c', name: 'Desktop category' })).toMatchObject({ updatedAt: future + 1 })
    expect(await rpc.savePlan({ id: 'p', title: 'Desktop plan', status: 'completed' })).toMatchObject({ doneAt: future + 1, updatedAt: future + 1 })
    await rpc.saveFocus({ text: 'Desktop focus' })
    await rpc.checkHabit({ id: 'h', day: '2026-12-05' })
    const merged = merge('todos', svc.snapshot().docs.todos, remote, now)
    expect(merged.todos[0]).toMatchObject({ text: 'Desktop', done: false, updatedAt: future + 3 })
    expect(merged.habits[0]).toMatchObject({ completedDates: [], checkUpdatedAt: { '2026-12-05': future + 8 }, updatedAt: future })
    expect(merged.stageFocus).toEqual({ text: 'Desktop focus', updatedAt: future + 1, guardrails: [] })
    await rpc.deleteTodo({ id: 'x' })
    expect(merge('todos', remote, svc.snapshot().docs.todos, now).todos[0]).toMatchObject({ deletedAt: future + 4, updatedAt: future + 4 })
  })
})

it('advances only matching due, live and unfinished reminders without changing the edit timestamp', () => {
  const triggerAt = now - 60_000
  const schedule = { date: '2026-12-05', time: '23:44', nextAt: triggerAt }
  const data = decodeDocument('todos', { todos: [
    { id: 'due', text: 'Due', updatedAt: now + 50, reminder: schedule },
    { id: 'future', text: 'Future', reminder: { ...schedule, nextAt: now + 1 } },
    { id: 'done', text: 'Done', done: true, reminder: schedule },
    { id: 'deleted', text: 'Deleted', deletedAt: now, reminder: schedule },
    { id: 'moved', text: 'Moved', reminder: { ...schedule, nextAt: triggerAt + 1 } },
  ] })
  const due = data.todos.map(todo => todo.id === 'moved' ? { ...todo, reminder: reminder(schedule) } : todo)
  const [advanced, ...untouched] = advanceReminders(data, due, now).todos
  expect(advanced).toMatchObject({ updatedAt: now + 50, reminder: { lastFiredAt: triggerAt, nextAt: null } })
  expect(untouched).toEqual(data.todos.slice(1))
})

it('revokes cross-time-zone points when unchecking a one-time child also reopens its parent', async () => {
  let tick = now
  await withService(async (svc, rpc) => {
    await rpc.seed()
    const parent = await rpc.saveTodo({ text: 'Parent', rewardPoints: 5 })
    const child = await rpc.saveTodo({ text: 'Child', parentId: parent.id, rewardPoints: 2 })
    await rpc.toggleTodo({ id: child.id, done: true })
    expect(rewardBalance(svc.snapshot().docs.rewards)).toBe(7)
    // The synced completion instant maps to December 5 locally, while the other device awarded on December 6.
    await svc.change(docs => {
      docs.rewards.ledger = docs.rewards.ledger.map(row => ({ ...row, dayKey: '2026-12-06',
        sourceKey: row.sourceKey!.replace(':2026-12-05:', ':2026-12-06:') }))
    }, false, 'cloud')
    tick += 2 * 86_400_000
    await rpc.toggleTodo({ id: child.id, done: false })
    const { todos, rewards } = svc.snapshot().docs
    expect(todos.todos.every(row => !row.done)).toBe(true)
    expect(rewardBalance(rewards)).toBe(0)
    expect(rewards.ledger.every(row => row.revokedAt === tick)).toBe(true)
    await rpc.toggleTodo({ id: child.id, done: true })
    expect(rewardBalance(svc.snapshot().docs.rewards)).toBe(7)
  }, undefined, () => tick)
})

it('keeps the first two daily Todo awards when a permanently ended third occurrence is unchecked', async () => {
  let tick = now
  await withService(async (svc, rpc) => {
    await rpc.seed()
    const task = await rpc.saveTodo({ text: 'Daily task', rewardPoints: 5, reminder: { date: '2026-12-05', time: '23:55',
      timeZone: 'UTC', repeat: { kind: 'daily' } } })
    for (let day = 0; day < 3; day++) {
      tick = now + day * 86_400_000
      const permanent = day === 2
      expect((await rpc.toggleTodo({ id: task.id, done: true, permanent })).done).toBe(permanent)
    }
    expect(rewardBalance(svc.snapshot().docs.rewards)).toBe(15)

    await rpc.toggleTodo({ id: task.id, done: false })
    const { rewards } = svc.snapshot().docs
    expect(rewardBalance(rewards)).toBe(10)
    expect(rewards.ledger.filter(row => row.revokedAt === null).map(row => row.dayKey)).toEqual(['2026-12-06', '2026-12-05'])
  }, undefined, () => tick)
})

const asMeta = (content: string, sha: string, blob = false) => ({ type: 'file', sha, size: Buffer.byteLength(content),
  content: blob ? '' : Buffer.from(content).toString('base64'), encoding: blob ? 'none' : 'base64' })
const json = (value: unknown, status = 200) => Response.json(value, { status })

function gate<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

it.each(['success', 'failed pull', 'failed push', 'exhausted conflicts', 'failed conflict retry'])('waits for the startup pull before evaluating overdue reminders (%s)', async result => {
  const host = context(await scratch())
  const disk = new Storage(host.ctx.dataDir)
  const { settings } = await disk.load()
  const local = decodeDocument('todos', { todos: [
    { id: 'due', text: 'Local reminder', updatedAt: now - 60_000, reminder: { date: '2026-12-05', time: '23:00', nextAt: now - 120_000 } },
    { id: 'unsynced', text: 'Local edit for upload' },
  ] })
  await disk.commit({ todos: local, settings: { ...settings, githubSyncEnabled: true, githubSyncRepo: 'test/private' } })
  await host.ctx.secrets.set('github_pat', 'fixture')
  const pull = gate<(attempt: number) => Response>()
  const requested = gate<void>()
  const uploadedShas: string[] = []
  let pulls = 0
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    if (path.endsWith('/sync-data.json')) {
      if (init?.method === 'PUT') {
        uploadedShas.push(JSON.parse(String(init.body)).sha)
        if (result === 'exhausted conflicts' || result === 'failed conflict retry') return json({}, 409)
        return json({}, result === 'failed push' ? 403 : 201)
      }
      requested.resolve()
      const respond = await pull.promise
      return respond(++pulls)
    }
    return json({}, init?.method === 'PUT' ? 201 : 404)
  }
  const svc = new TodoService(host.ctx, fetcher, () => now, 'UTC')
  try {
    await svc.start()
    await requested.promise
    await svc.reminderTick()
    expect(host.ctx.notify).not.toHaveBeenCalled()
    expect(svc.snapshot().docs.todos.todos[0]?.reminder?.lastFiredAt).toBeNull()

    pull.resolve(attempt => {
      if (result === 'failed pull') return json({}, 500)
      if (result === 'failed conflict retry' && attempt === 2) return json({}, 503)
      const removed = result !== 'exhausted conflicts' || attempt === 3
      const cloud = { ...local, todos: [removed ? { ...local.todos[0], updatedAt: now, reminder: null } : local.todos[0]] }
      return json(asMeta(JSON.stringify(cloud), 'cloud-' + attempt))
    })
    const { sync } = await svc.syncNow()
    if (result === 'failed push') expect(sync.warnings.todos).toContain('HTTP 403')
    if (result === 'exhausted conflicts') {
      expect(uploadedShas).toEqual(['cloud-1', 'cloud-2', 'cloud-3'])
      expect(sync.warnings.todos).toContain('三轮同步后文件仍在变更')
    }
    if (result === 'failed conflict retry') {
      expect(pulls).toBe(2)
      expect(uploadedShas).toEqual(['cloud-1'])
      expect(sync.warnings.todos).toContain('HTTP 503')
    }
    if (result === 'exhausted conflicts' || result === 'failed conflict retry') {
      const saved = decodeDocument('todos', JSON.parse(await readFile(join(host.ctx.dataDir, 'todos.json'), 'utf8')))
      expect(saved.todos.find(todo => todo.id === 'due')?.reminder).toBeNull()
    }
    if (result === 'failed pull') {
      await vi.waitFor(() => expect(host.ctx.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: 'Local reminder' })))
    } else {
      await svc.reminderTick()
      expect(svc.snapshot().docs.todos.todos[0]?.reminder).toBeNull()
      expect(host.ctx.notify).not.toHaveBeenCalled()
    }
  } finally {
    pull.resolve(() => json({}, 500))
    // Suppress the scheduled retry after the failure case.
    await svc.rpc.configure({ githubSyncEnabled: false })
    await svc.stop()
  }
})

it('pulls on focus and resume with a cooldown and holds reminders while suspended or refreshing', async () => {
  let tick = now
  let pulls = 0
  const resumedPull = gate<Response>()
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    if (init?.method === 'PUT') return json({}, 201)
    if (!path.endsWith('/sync-data.json')) return json({}, 404)
    if (++pulls === 3) return resumedPull.promise
    return json({}, 404)
  }
  await withService(async (svc, rpc, { ctx }) => {
    const task = await rpc.saveTodo({ text: 'Rings at midnight', reminder: { date: '2026-12-06', time: '00:00' } })
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'fixture' })
    try {
      await svc.syncNow()
      svc.hostActivity('focus')
      expect(pulls).toBe(1)
      tick += 16_000
      svc.hostActivity('focus')
      await svc.syncNow()
      expect(pulls).toBe(2)
      svc.hostActivity('suspend')
      tick = Date.parse('2026-12-06T00:05:00Z')
      await svc.reminderTick()
      expect(ctx.notify).not.toHaveBeenCalled()
      svc.hostActivity('resume')
      svc.hostActivity('focus')
      await svc.reminderTick()
      expect(ctx.notify).not.toHaveBeenCalled()
      const cloud = { ...svc.snapshot().docs.todos, todos: [{ ...task, reminder: null, updatedAt: tick }] }
      resumedPull.resolve(json(asMeta(JSON.stringify(cloud), 'cloud')))
      await svc.syncNow()
      expect(pulls).toBe(3)
      await svc.reminderTick()
      expect(ctx.notify).not.toHaveBeenCalled()
      expect(svc.snapshot().docs.todos.todos[0]?.reminder).toBeNull()
    } finally { resumedPull.resolve(json({}, 404)) }
  }, fetcher, () => tick)
})

it('rejects PAT control characters before storage or fetch and redacts network errors and sync warnings', async () => {
  const token = 'github_pat_regression_fixture'
  const malformed = 'github_pat_unsafe\r\nline'
  const formatError = 'Token 格式无效，不能包含换行或控制字符'
  let failConnection = true
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer ' + token)
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private' && !failConnection) return json({ private: true })
    if (path.endsWith('/journals.json')) return Object.assign(json({}), { json: async () => { throw new SyntaxError('Invalid response ' + token) } })
    throw new TypeError('Request failed for Bearer ' + token)
  })
  await withService(async (svc, rpc, { secrets, ctx }) => {
    for (const unsafe of [malformed, 'control\u0000inside', 'control\u007finside']) {
      await expect(rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: unsafe })).rejects.toThrow(formatError)
      await expect(rpc.testConnection({ repo: 'test/private', pat: unsafe })).rejects.toThrow(formatError)
    }
    expect(fetcher).not.toHaveBeenCalled()
    expect(secrets.has('github_pat')).toBe(false)
    expect(() => new GithubContents('test/private', malformed, undefined, fetcher)).toThrow(formatError)
    await expect(rpc.testConnection({ repo: 'test/private', pat: '  ' + token + '  ' })).rejects.toThrow('Request failed for Bearer [redacted]')
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: '  ' + token + '  ' })
    expect(secrets.get('github_pat')).toBe(token)
    expect((await svc.syncNow()).sync.warnings.connection).toBe('Request failed for Bearer [redacted]')
    failConnection = false
    const { sync } = await svc.syncNow()
    expect(sync.warnings.todos).toBe('sync-data.json · Request failed for Bearer [redacted]')
    expect(sync.warnings.journals).toBe('journals.json · Invalid response [redacted]')
    expect(JSON.stringify(ctx.emit.mock.calls)).not.toContain(token)
  }, fetcher)
})

it('round-trips a 5 MiB UTF-8 Contents payload through the blob API and Buffer base64', async () => {
  const chunk = '记录🙂'
  const content = chunk.repeat(Math.ceil(5 * 1024 * 1024 / Buffer.byteLength(chunk)))
  const expected = decodeDocument('journals', { entries: [{ id: 'large', dateKey: '2026-12-05', content }] })
  const text = JSON.stringify(expected)
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (init?.method === 'PUT') {
      const data = JSON.parse(String(init.body))
      expect(data.sha).toBe('large-blob')
      expect(Buffer.from(data.content, 'base64').toString('utf8') === text + '\n').toBe(true)
      return json({}, 200)
    }
    if (path.endsWith('/git/blobs/large-blob')) {
      const encoded = Buffer.from(text, 'utf8').toString('base64').replace(/.{76}/g, '$&\n')
      return json({ encoding: 'base64', content: encoded })
    }
    return json(asMeta(text, 'large-blob', true))
  })
  const client = new GithubContents('test/private', 'fixture', undefined, fetcher)
  const result = await client.pull('journals')
  expect(result?.sha).toBe('large-blob')
  expect(result?.document.entries[0]?.content === content).toBe(true)
  await expect(client.push('journals', result!.document, result!.sha)).resolves.toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('syncs four independent private Contents files, uses blobs, skips malformed files, and retries SHA conflicts', async () => {
  const syncData = JSON.stringify({ topExtension: { enabled: true }, todos: [{ id: 'cloud', text: 'Cloud', createdAt: now,
    extension: { future: true }, reminder: { date: '2026-12-06', time: '10:00', extension: 17 } }] })
  const pulled: string[] = [], pushed: string[] = []
  let puts = 0, blobReads = 0
  let uploaded: Record<string, unknown> | undefined
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.replace('/repos/test/private', '')
    if (!path) return json({ private: true })
    if (init?.method !== 'PUT') {
      const headers = new Headers(init?.headers)
      expect(init?.cache).toBe('no-store')
      expect(headers.get('Cache-Control')).toBe('no-cache')
      expect(headers.get('Pragma')).toBe('no-cache')
    }
    if (path.startsWith('/git/blobs/')) { blobReads++; return json({ content: Buffer.from(syncData).toString('base64'), encoding: 'base64' }) }
    const name = path.split('/').at(-1)!
    if (init?.method === 'PUT') {
      pushed.push(name)
      if (name !== 'sync-data.json') return json({}, 201)
      puts++
      const body = JSON.parse(String(init.body))
      expect(body.sha).toBe('sha-' + puts)
      uploaded = JSON.parse(Buffer.from(body.content, 'base64').toString())
      return puts === 1 ? json({}, 409) : puts === 2 ? json({ message: '"sha" was not supplied.' }, 422) : json({}, 200)
    }
    pulled.push(name)
    if (name === 'sync-data.json') return json(asMeta(syncData, 'sha-' + (puts + 1), true))
    if (name === 'thoughts.json') return json(asMeta('{ broken', 'bad'))
    if (name === 'journals.json') return json(asMeta('{"version":2}', 'future'))
    return json({}, 404)
  }
  await withService(async (svc, rpc, { secrets, ctx }) => {
    await rpc.saveTodo({ text: 'local' })
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'sample-secret' })
    expect(secrets.get('github_pat')).toBe('sample-secret')
    expect(svc.snapshot().canSeed).toBe(false)
    await svc.syncNow()
    expect(blobReads).toBe(3)
    expect(pulled).toEqual(['sync-data.json', 'sync-data.json', 'sync-data.json', 'thoughts.json', 'journals.json', 'rewards.json'])
    expect(pushed).toEqual(['sync-data.json', 'sync-data.json', 'sync-data.json', 'rewards.json'])
    expect(Object.keys(svc.snapshot().sync.warnings).sort()).toEqual(['journals', 'thoughts'])
    expect(uploaded).toMatchObject({ topExtension: { enabled: true }, todos: expect.arrayContaining([
      expect.objectContaining({ id: 'cloud', extension: { future: true }, reminder: expect.objectContaining({ extension: 17 }) }),
    ]) })
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === 'cloud')?.extension).toEqual({ future: true })
    expect(await readFile(join(ctx.dataDir, 'settings.json'), 'utf8')).not.toContain('sample-secret')
    expect(svc.snapshot().canSeed).toBe(true)
    await rpc.configure({ githubSyncEnabled: false, pat: null })
    expect(secrets.has('github_pat')).toBe(false)
  }, fetcher)
})

it('awards zero by default for both tree levels and habits even if legacy automatic rules are enabled', async () => {
  await withService(async (svc, rpc) => {
    for (const triggerKind of ['todo_complete', 'plan_complete', 'habit_checkin']) await rpc.saveRule({ name: triggerKind, points: 50, triggerKind })
    const task = await rpc.saveTodo({ text: 'Task' })
    const subtask = await rpc.saveTodo({ text: 'Subtask', parentId: task.id })
    const plan = await rpc.savePlan({ title: 'Plan' })
    const subplan = await rpc.savePlan({ title: 'Subplan', parentId: plan.id })
    const habit = await rpc.saveHabit({ name: 'Stretch' })
    expect([task, subtask, plan, subplan, habit].every(row => row.rewardPoints === 0)).toBe(true)
    await rpc.toggleTodo({ id: subtask.id })
    await rpc.togglePlan({ id: plan.id, done: true })
    await rpc.checkHabit({ id: habit.id })
    expect(svc.snapshot().docs.rewards.ledger).toEqual([])
  })
})

it('writes and reverses signed custom points on all item types with no duplicate active awards', async () => {
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Task', rewardPoints: 20 })
    const subtask = await rpc.saveTodo({ text: 'Subtask', parentId: task.id, rewardPoints: -5 })
    const plan = await rpc.savePlan({ title: 'Plan', rewardPoints: 10 })
    const subplan = await rpc.savePlan({ title: 'Subplan', parentId: plan.id, rewardPoints: -2 })
    const habit = await rpc.saveHabit({ name: 'Stretch', rewardPoints: 3 })
    const day = '2026-12-05'
    await rpc.toggleTodo({ id: subtask.id, done: true })
    await rpc.toggleTodo({ id: subtask.id, done: true })
    await rpc.togglePlan({ id: plan.id, done: true })
    await rpc.checkHabit({ id: habit.id, day })
    const rows = () => svc.snapshot().docs.rewards.ledger.filter(row => row.revokedAt === null)
    expect(rows().map(({ sourceKey, kind, pointsDelta, ruleId }) => [sourceKey, kind, pointsDelta, ruleId])).toEqual(expect.arrayContaining([
      ['todo:' + task.id + ':' + day + ':custom', 'earn', 20, null],
      ['todo:' + subtask.id + ':' + day + ':custom', 'adjust', -5, null],
      ['plan:' + plan.id + ':custom', 'earn', 10, null],
      ['plan:' + subplan.id + ':custom', 'adjust', -2, null],
      ['habit:' + habit.id + ':' + day + ':custom', 'earn', 3, null],
    ]))
    expect(rows()).toHaveLength(5)
    expect(rewardBalance(svc.snapshot().docs.rewards)).toBe(26)
    await rpc.toggleTodo({ id: subtask.id, done: false })
    await rpc.togglePlan({ id: subplan.id, done: false })
    await rpc.checkHabit({ id: habit.id, day })
    expect(rows()).toHaveLength(0)
    await rpc.toggleTodo({ id: task.id, done: true })
    expect(rows()).toHaveLength(2)
    expect(rewardBalance(svc.snapshot().docs.rewards)).toBe(15)
  })
})

it('records independent signed adjustments on the local day, validates them and supports revocation', async () => {
  await withService(async (svc, rpc) => {
    const rewards = () => svc.snapshot().docs.rewards
    const [credit, debit] = await Promise.all([
      rpc.adjustPoints({ points: 12, title: '  认真复盘  ' }),
      rpc.adjustPoints({ points: -5, title: '晚睡' }),
    ])
    expect(credit).not.toBe(debit)
    expect(rewards().ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: credit, kind: 'earn', title: '认真复盘', pointsDelta: 12, dayKey: '2026-12-06', ruleId: null, sourceKey: null }),
      expect.objectContaining({ id: debit, kind: 'adjust', title: '晚睡', pointsDelta: -5, dayKey: '2026-12-06', ruleId: null, sourceKey: null }),
    ]))
    for (const points of [0, 0.5, '10', Number.MAX_SAFE_INTEGER + 1]) {
      await expect(rpc.adjustPoints({ points, title: '无效分值' })).rejects.toThrow()
    }
    await expect(rpc.adjustPoints({ points: 1, title: '  ' })).rejects.toThrow('请填写记分事由')
    expect(rewards().ledger).toHaveLength(2)
    expect(rewardBalance(rewards())).toBe(7)
    await rpc.revoke({ id: credit })
    expect(rewardBalance(rewards())).toBe(0)
    expect(rewards().ledger.find(row => row.id === credit)?.revokedAt).toBeGreaterThan(now)
  }, undefined, () => now, 'Asia/Shanghai')
})

it('migrates legacy rules once without changing the 280-point ledger or existing manual and phone items', async () => {
  const host = context(await scratch()), disk = new Storage(host.ctx.dataDir)
  await disk.load()
  const original = decodeDocument('rewards', {
    rules: ['todo_complete', 'plan_complete', 'habit_checkin', 'phone_usage', 'manual_action'].map((triggerKind, index) => ({
      id: 'legacy-' + index, name: triggerKind, triggerKind, points: 5, createdAt: now - 100,
    })),
    ledger: [{ id: 'bank', kind: 'earn', title: 'Existing balance', pointsDelta: 280, dayKey: '2026-12-05', createdAt: now - 400 },
      { id: 'revoked', kind: 'earn', title: 'Revoked', pointsDelta: 10, dayKey: '2026-12-05', createdAt: now - 300, revokedAt: now - 250 }],
    rewards: [{ id: 'reward', name: 'Tea', cost: 30 }],
  })
  await disk.commit({ rewards: original })
  const first = new TodoService(host.ctx, undefined, () => now, 'UTC')
  await first.start()
  try {
    const { docs, settings } = first.snapshot()
    expect(settings.customPointsMigrated).toBe(true)
    expect(docs.rewards.ledger).toEqual(original.ledger)
    expect(docs.rewards.rewards).toEqual(original.rewards)
    expect(rewardBalance(docs.rewards)).toBe(280)
    for (const rule of original.rules.slice(0, 3)) expect(docs.rewards.rules.find(row => row.id === rule.id)).toMatchObject({ enabled: false, updatedAt: now })
    for (const rule of original.rules.slice(3)) expect(docs.rewards.rules).toContainEqual(rule)
    const penalties = docs.rewards.rules.filter(row => row.iconKey === 'alert')
    expect(penalties).toMatchObject(['咬手指', '二郎腿'].map(name => ({ name, points: -5, enabled: true, triggerKind: 'manual_action' })))
    const negative = await first.rpc.saveRule({ name: 'Penalty', points: -15, triggerKind: 'manual_action' })
    const positive = await first.rpc.saveRule({ name: 'Earn', points: 10, triggerKind: 'manual_action' })
    await expect(first.rpc.saveRule({ id: positive.id, points: 0 })).rejects.toThrow()
    await first.rpc.earn({ id: negative.id })
    await first.rpc.earn({ id: positive.id })
    expect(rewardBalance(first.snapshot().docs.rewards)).toBe(275)
    await first.rpc.deleteRule({ id: penalties[0]!.id })
  } finally { await first.stop() }
  const second = new TodoService(host.ctx, undefined, () => now + 1000, 'UTC')
  await second.start()
  try {
    expect(second.snapshot().docs.rewards.rules.filter(row => row.deletedAt === null && row.iconKey === 'alert').map(row => row.name)).toEqual(['二郎腿'])
    expect(second.snapshot().docs.rewards.rules.find(row => row.id === 'legacy-0')?.updatedAt).toBe(now)
    expect(rewardBalance(second.snapshot().docs.rewards)).toBe(275)
  } finally { await second.stop() }
})

it('disables legacy automatic rules first discovered in the cloud and preserves their prior ledger', async () => {
  const original = decodeDocument('rewards', {
    rules: [{ id: 'remote-auto', name: '完成待办', triggerKind: 'todo_complete', points: 5, createdAt: now - 10 }],
    ledger: [{ id: 'remote-ledger', kind: 'earn', pointsDelta: 280, title: 'Existing points', dayKey: '2026-12-05', createdAt: now - 10 }],
  })
  let cloud = original
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/repos/test/private')) return Response.json({ private: true })
    if (!path.endsWith('/rewards.json')) return init?.method === 'PUT' ? Response.json({}) : new Response(null, { status: 404 })
    if (init?.method === 'PUT') {
      cloud = decodeDocument('rewards', JSON.parse(Buffer.from(JSON.parse(String(init.body)).content, 'base64').toString('utf8')))
      return Response.json({})
    }
    return Response.json({ type: 'file', sha: 'remote-sha', encoding: 'base64', content: Buffer.from(JSON.stringify(cloud)).toString('base64') })
  }
  await withService(async (svc, rpc) => {
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'github_pat_test' })
    await rpc.sync()
    expect(cloud.rules.find(row => row.id === 'remote-auto')?.enabled).toBe(false)
    expect(cloud.ledger).toEqual(original.ledger)
    expect(svc.snapshot().docs.rewards).toEqual(cloud)
  }, fetcher)
})

it('upserts reflections by date and topic, settles only once, clears points, and retains history', async () => {
  await withService(async (svc, rpc) => {
    const dateKey = '2026-12-05'
    await rpc.saveJournal({ dateKey, title: 'Legacy entry' })
    const first = await rpc.saveReflectionTopic({ name: 'KC / 饮食', prompt: 'Lunch?', points: 12, order: 3 })
    const second = await rpc.saveReflectionTopic({ name: '活动', points: -3, order: 1 })
    const save = (content: string) => rpc.saveReflectionEntry({ dateKey, topicId: first.id, content })
    const entry = await save('Lunch notes')
    expect(await save('More notes')).toMatchObject({ id: entry.id, title: first.name, dateKey, topicId: first.id })
    const item = await rpc.markReflectionDone({ dateKey, topicId: second.id })
    expect(item.content).toBe('今日已复盘')
    expect((await rpc.markReflectionDone({ dateKey, topicId: second.id })).id).toBe(item.id)
    const active = () => svc.snapshot().docs.rewards.ledger.filter(row => row.revokedAt === null)
    expect(active()).toHaveLength(2)
    expect(active()).toContainEqual(expect.objectContaining({ sourceKey: 'reflection:' + first.id + ':' + dateKey + ':custom', title: '每日反思：KC / 饮食', pointsDelta: 12 }))
    await save('  \n ')
    expect(active().map(row => row.pointsDelta)).toEqual([-3])
    await rpc.saveReflectionTopic({ id: first.id, name: '饮食', archived: true })
    await save('Filled again')
    expect(active()).toHaveLength(2)
    await rpc.deleteReflectionTopic({ id: second.id })
    const { entries, reflectionTopics } = svc.snapshot().docs.journals
    expect(entries).toHaveLength(3)
    expect(reflectionTopics).toMatchObject([{ id: second.id, deletedAt: expect.any(Number) }, { id: first.id, archived: true }])
    expect(entries.find(row => row.id === entry.id)).toMatchObject({ title: '饮食', content: 'Filled again' })
  })
})

it('remerges with local edits made during a PUT and performs no writes after convergence', async () => {
  type File = { text: string; sha: string }
  const remote = new Map<string, File>()
  let release!: () => void
  let uploading!: () => void
  const paused = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { uploading = resolve })
  let putCount = 0, todoWrites = 0
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    const name = path.split('/').at(-1)!
    const file = remote.get(name)
    if (init?.method !== 'PUT') return file ? json(asMeta(file.text, file.sha)) : json({}, 404)
    const body = JSON.parse(String(init.body))
    expect(body.sha).toBe(file?.sha)
    if (name === 'sync-data.json' && ++todoWrites === 1) { uploading(); await paused }
    remote.set(name, { sha: 'version-' + ++putCount, text: Buffer.from(body.content, 'base64').toString() })
    return json({}, 201)
  }
  await withService(async (svc, rpc) => {
    await rpc.saveTodo({ text: 'Before PUT' })
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'fixture' })
    const finished = svc.syncNow()
    try {
      await started
      await rpc.saveTodo({ text: 'During PUT' })
    } finally { release() }
    await finished
    expect(todoWrites).toBe(2)
    expect(svc.snapshot().sync.warnings).toEqual({})
    expect(svc.snapshot().docs.todos.todos).toHaveLength(2)
    const text = remote.get('sync-data.json')?.text ?? ''
    expect(text).toContain('Before PUT')
    expect(text).toContain('During PUT')
    const before = putCount
    await svc.syncNow()
    expect(putCount).toBe(before)
  }, fetcher)
})

it.each(['syncNow', 'stop'] as const)('%s drains an edit queued after the Todo phase of an in-flight sync', async method => {
  const remote = new Map<string, { sha: string; text: string }>()
  const writes: string[] = []
  const firstPassPaused = gate<void>()
  const finishFirstPass = gate<void>()
  const queuedEditUploading = gate<void>()
  const finishQueuedEdit = gate<void>()
  let putsInFlight = 0
  let quitSignal: AbortSignal | null | undefined
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    const name = path.split('/').at(-1)!
    const file = remote.get(name)
    if (init?.method !== 'PUT') return file ? json(asMeta(file.text, file.sha)) : json({}, 404)
    expect(putsInFlight++).toBe(0)
    try {
      writes.push(name)
      if (name === 'rewards.json' && !file) {
        firstPassPaused.resolve()
        await finishFirstPass.promise
      }
      if (name === 'sync-data.json' && file) {
        quitSignal = init.signal
        queuedEditUploading.resolve()
        await finishQueuedEdit.promise
      }
      const body = JSON.parse(String(init.body))
      expect(body.sha).toBe(file?.sha)
      expect(init.signal?.aborted).toBe(false)
      remote.set(name, { sha: 'sha-' + writes.length, text: Buffer.from(body.content, 'base64').toString() })
      return json({}, 201)
    } finally { putsInFlight-- }
  }
  const { ctx } = context(await scratch())
  const svc = new TodoService(ctx, fetcher, () => now, 'UTC')
  await svc.start()
  try {
    await svc.rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'fixture' })
    const initial = svc.syncNow()
    await firstPassPaused.promise
    await svc.rpc.saveTodo({ text: 'Edit during rewards PUT' })
    let drained = false
    const requested = svc[method]().then(() => { drained = true })
    finishFirstPass.resolve()
    await queuedEditUploading.promise
    expect(drained).toBe(false)
    expect(quitSignal?.aborted).toBe(false)
    finishQueuedEdit.resolve()
    await Promise.all([initial, requested])
    expect(writes).toEqual(['sync-data.json', 'thoughts.json', 'journals.json', 'rewards.json', 'sync-data.json'])
    expect(remote.get('sync-data.json')?.text).toContain('Edit during rewards PUT')
    expect(quitSignal?.aborted).toBe(method === 'stop')
  } finally {
    finishFirstPass.resolve()
    finishQueuedEdit.resolve()
    await svc.stop()
  }
})

it.each(['shutdown deadline', 'takeover during journal replay'])('fences an in-flight Todo write on %s', async scenario => {
  const { ctx } = context(await scratch())
  const first = new TodoService(ctx), next = new TodoService(ctx)
  await first.start()
  const staged = gate<void>(), release = gate<void>()
  try {
    await first.rpc.configure({ vaultEnabled: false })
    const task = await first.rpc.saveTodo({ text: 'Original' })
    const file = join(ctx.dataDir, 'todos.json')
    diskRace.afterWrite = async path => {
      if (!path.startsWith(file + '.') || !path.endsWith('.tmp')) return
      diskRace.afterWrite = undefined
      staged.resolve()
      await release.promise
    }
    const write = first.change((docs, settings) => {
      docs.todos.todos[0]!.text = 'Older edit'
      if (scenario === 'takeover during journal replay') settings.showDone = !settings.showDone
    })
    await staged.promise
    if (scenario === 'shutdown deadline') {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const stopping = first.stop()
      await expect(first.rpc.saveTodo({ text: 'Too late' })).rejects.toThrow('已停止')
      await vi.advanceTimersByTimeAsync(2_500)
      await stopping
      vi.useRealTimers()
    }
    await next.start()
    await next.rpc.saveTodo({ id: task.id, text: 'New owner edit' })
    const saved = await readFile(file, 'utf8')
    expect(JSON.parse(saved).todos).toMatchObject([{ id: task.id, text: 'New owner edit' }])
    release.resolve()
    await expect(write).rejects.toThrow('存储实例已关闭')
    expect(await readFile(file, 'utf8')).toBe(saved)
    expect(await readdir(ctx.dataDir)).not.toContain('.pending-transaction.json')
  } finally {
    diskRace.afterWrite = undefined
    release.resolve()
    vi.useRealTimers()
    await first.stop()
    await next.stop()
  }
})

it('starts a quit flush from the debounce and aborts it at the shutdown deadline', async () => {
  const upload = gate<AbortSignal>()
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    if (init?.method !== 'PUT') return json({}, 404)
    const body = JSON.parse(String(init.body))
    expect(Buffer.from(body.content, 'base64').toString()).toContain('Last edit')
    upload.resolve(init.signal!)
    return new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }))
  }
  const { ctx } = context(await scratch())
  const svc = new TodoService(ctx, fetcher, () => now, 'UTC')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await svc.start()
    await svc.rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'fixture' })
    await svc.rpc.saveTodo({ text: 'Last edit' })
    const stopped = svc.stop()
    const signal = await upload.promise
    await vi.advanceTimersByTimeAsync(2_499)
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await stopped
    expect(signal.aborted).toBe(true)
  } finally { vi.useRealTimers() }
})

it('gives each GitHub request a fresh deadline and propagates the parent abort', async () => {
  const parent = new AbortController()
  const deadlines: AbortController[] = []
  const requests: AbortSignal[] = []
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const deadline = new AbortController()
    deadlines.push(deadline)
    return deadline.signal
  })
  const fetcher: typeof fetch = async (_input, init) => {
    const signal = init!.signal!
    signal.throwIfAborted()
    requests.push(signal)
    return requests.length === 1 ? json({ private: true }) : json({}, 404)
  }
  try {
    const client = new GithubContents('test/private', 'fixture', parent.signal, fetcher)
    await client.assertPrivate()
    deadlines[0]!.abort()
    await expect(client.pull('todos')).resolves.toBeNull()
    expect(timeout.mock.calls).toEqual([[60_000], [60_000]])
    expect(requests[1]?.aborted).toBe(false)
    parent.abort()
    expect(requests[1]?.aborted).toBe(true)
  } finally { timeout.mockRestore() }
})

it('starts a new sync after configuring and keeps it active when the previous run settles', async () => {
  let finishFirst!: (response: Response) => void
  let finishSecond!: (response: Response) => void
  const firstRepo = new Promise<Response>(resolve => { finishFirst = resolve })
  const secondRepo = new Promise<Response>(resolve => { finishSecond = resolve })
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/first') return firstRepo
    if (path === '/repos/test/second') return secondRepo
    return json({}, init?.method === 'PUT' ? 201 : 404)
  })
  await withService(async (svc, rpc) => {
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/first', pat: 'fixture' })
    const first = svc.syncNow()
    try {
      await Promise.resolve()
      await rpc.configure({ githubSyncRepo: 'test/second' })
      const second = svc.syncNow()
      await Promise.resolve()
      const repoCalls = () => fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname)
      expect(repoCalls()).toEqual(['/repos/test/first', '/repos/test/second'])
      expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)

      finishFirst(json({ private: true }))
      await first
      expect(svc.snapshot().sync.running).toBe(true)
      const duplicate = svc.syncNow()
      await Promise.resolve()
      expect(repoCalls()).toEqual(['/repos/test/first', '/repos/test/second'])
      finishSecond(json({ private: true }))
      await expect(second).resolves.toMatchObject({ sync: { running: false, warnings: {} }, settings: { lastSyncAt: now } })
      await duplicate
    } finally {
      finishFirst(json({ private: true }))
      finishSecond(json({ private: true }))
    }
  }, fetcher)
})

it('requires literal private true before touching files and preserves known type errors', async () => {
  const seePublic = vi.fn<typeof fetch>(async () => json({ private: 'true' }))
  await expect(new GithubContents('a/b', 'test', undefined, seePublic).assertPrivate()).rejects.toThrow('私有仓库')
  expect(seePublic).toHaveBeenCalledTimes(1)
  const malformed = vi.fn<typeof fetch>(async () => json(asMeta('{"entries":[{"id":"x","dateKey":"2026-12-01","mood":42}]}', 'bad')))
  await expect(new GithubContents('a/b', 'test', undefined, malformed).pull('journals')).rejects.toThrow('mood')
})

it('leaves canonical startup files and a recent identical backup alone and removes legacy settings', async () => {
  const directory = await scratch()
  const backups = join(directory, 'backups')
  const disk = new Storage(directory)
  const initial = await disk.load()
  expect(await readdir(backups)).toHaveLength(0)
  const commit = vi.spyOn(disk, 'commit')
  await expect(disk.load()).resolves.toEqual(initial)
  expect(await readdir(backups)).toHaveLength(1)
  const [backup] = await readdir(backups)
  await expect(disk.load()).resolves.toEqual(initial)
  expect(await readdir(backups)).toEqual([backup])
  expect(commit).not.toHaveBeenCalled()

  const settingsFile = join(directory, 'settings.json')
  await writeFile(settingsFile, JSON.stringify({ ...initial.settings, reminderTimeZone: 'UTC' }))
  await expect(disk.load()).resolves.toEqual(initial)
  expect(commit).toHaveBeenCalledExactlyOnceWith({ settings: initial.settings })
  expect(JSON.parse(await readFile(settingsFile, 'utf8'))).toEqual(initial.settings)
  expect(await readdir(backups)).toHaveLength(2)

  await writeFile(join(directory, '.pending-transaction.json'), JSON.stringify({ settings: initial.settings, todos: initial.todos }))
  await expect(disk.load()).resolves.toEqual(initial)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(await readdir(backups)).toHaveLength(3)
  expect(await readdir(directory)).not.toContain('.pending-transaction.json')
})

it('rotates distinct startup backups and recovers a corrupt document without overwriting other files', async () => {
  const directory = await scratch()
  const disk = new Storage(directory)
  const initial = await disk.load()
  const journals = decodeDocument('journals', { entries: [{ id: 'local', dateKey: '2026-12-05', content: 'Keep this' }] })
  await disk.commit({ journals })
  for (let index = 0; index < 11; index++) {
    await disk.commit({ todos: { ...initial.todos, stageFocus: { ...initial.todos.stageFocus, text: 'Focus ' + index, updatedAt: now + index } } })
    await disk.load()
  }
  await writeFile(join(directory, 'todos.json'), '{"partial":')
  const commit = vi.spyOn(disk, 'commit')
  const recovered = await disk.load()
  expect(recovered.todos.stageFocus.text).toBe('Focus 10')
  expect(recovered.journals).toEqual(journals)
  expect(commit).toHaveBeenCalledExactlyOnceWith({ todos: recovered.todos })
  expect(await readdir(join(directory, 'backups'))).toHaveLength(10)
  expect((await readdir(directory)).some(name => name.startsWith('todos.json.corrupt-'))).toBe(true)
})

it('starts the built-in Todo plugin, executes actions from another plugin and keeps data when disabled', async () => {
  const directory = await scratch()
  const { ctx } = context(directory)
  const registry = [...builtinPlugins, { manifest: sampleManifest, load: async () => ({ default: {
    onActivate() {}, rpc: { add: (payload, caller) => caller.actions.execute('todo_add_task', payload) },
  } satisfies DesktopPluginMain }) }]
  const manager = () => new PluginManager({ root: directory, plugins: registry, services: () => ctx })
  const host = manager()
  await host.start()
  try {
    const todo = host.list().find(item => item.id === 'todo')!
    expect(todo.status).toBe('active')
    expect(host.actions.listEnabledActions().map(item => item.id).sort()).toEqual([
      'journal_list', 'journal_save', 'plan_list', 'thought_list', 'todo_add_task', 'todo_complete_task', 'todo_list_today',
    ])
    const item = host.list().find(item => item.id === 'sample')!
    const created = await host.invoke('sample', item.revision, 'add', { text: 'From a different plugin', scope: 'day' }) as { id: string; text: string }
    expect(created.text).toBe('From a different plugin')
    await expect(host.actions.execute('todo_list_today', {})).resolves.toMatchObject({ pending_count: 1, todos: [{ id: created.id }] })
    await expect(host.actions.execute('todo_complete_task', { todo_id: created.id })).resolves.toMatchObject({ done: true, points_awarded: 0 })
    const journal = await host.actions.execute('journal_save', { content: 'Cross-plugin journal', mood: '平静' })
    expect(journal).toMatchObject({ mood: '平静' })
    await expect(host.actions.execute('journal_list', { include_content: false })).resolves.toMatchObject({ total: 1, entries: [{ preview: 'Cross-plugin journal' }] })
    expect(await readFile(join(directory, 'plugins', 'todo', 'data', 'todos.json'), 'utf8')).toContain(created.text)
    await host.setEnabled('todo', false)
  } finally { await host.stop() }
  const restarted = manager()
  try {
    await restarted.start()
    expect(restarted.list().find(value => value.id === 'todo')?.status).toBe('disabled')
    await expect(restarted.actions.execute('todo_list_today', {})).rejects.toThrow('unavailable')
    await restarted.setEnabled('todo', true)
    await expect(restarted.actions.execute('todo_list_today', { include_done: true })).resolves.toMatchObject({ todos: [{ text: 'From a different plugin', done: true }] })
  } finally { await restarted.stop() }
})

it('reorders todos, plans, habits and reflection topics, persists across restart, cloud merge and vault round-trip', async () => {
  const root = await scratch()
  const dataDir = join(root, 'data')
  const vaultDir = join(root, 'vault')
  let clock = now
  const start = async (dir = dataDir) => {
    const svc = new TodoService(context(dir).ctx, undefined, () => clock++, 'UTC', vaultDir)
    await svc.start()
    return svc
  }

  let ids!: { t1: string; t2: string; t3: string; cat1: string; cat2: string; p1: string; p2: string; h1: string; h2: string; top1: string; top2: string }
  const first = await start()
  try {
    const t1 = await first.rpc.saveTodo({ text: 'Task 1', planScope: 'day', planTarget: '2026-12-05' })
    const t2 = await first.rpc.saveTodo({ text: 'Task 2', planScope: 'day', planTarget: '2026-12-05' })
    const t3 = await first.rpc.saveTodo({ text: 'Task 3', planScope: 'day', planTarget: '2026-12-05' })
    const cat1 = await first.rpc.savePlan({ title: 'Cat 1' })
    const cat2 = await first.rpc.savePlan({ title: 'Cat 2' })
    const p1 = await first.rpc.savePlan({ title: 'Plan 1', parentId: cat1.id })
    const p2 = await first.rpc.savePlan({ title: 'Plan 2', parentId: cat1.id })
    const h1 = await first.rpc.saveHabit({ name: 'Habit 1' })
    const h2 = await first.rpc.saveHabit({ name: 'Habit 2' })
    const top1 = await first.rpc.saveReflectionTopic({ name: 'Topic 1' })
    const top2 = await first.rpc.saveReflectionTopic({ name: 'Topic 2' })
    ids = { t1: t1.id, t2: t2.id, t3: t3.id, cat1: cat1.id, cat2: cat2.id, p1: p1.id, p2: p2.id, h1: h1.id, h2: h2.id, top1: top1.id, top2: top2.id }

    await first.rpc.reorder({ kind: 'todo', ids: [t3.id, t1.id, t2.id] })
    await first.rpc.reorder({ kind: 'plan', ids: [cat2.id, cat1.id] })
    await first.rpc.reorder({ kind: 'plan', ids: [p2.id, p1.id] })
    await first.rpc.reorder({ kind: 'habit', ids: [h2.id, h1.id] })
    await first.rpc.reorder({ kind: 'topic', ids: [top2.id, top1.id] })

    // A newly created item in an already-reordered sibling group leads the list.
    const t4 = await first.rpc.saveTodo({ text: 'Task 4', planScope: 'day', planTarget: '2026-12-05' })
    expect(t4.sortOrder).toBe(-1)
    await first.rpc.deleteTodo({ id: t4.id })

    await first.rpc.syncVault()
    expect(first.snapshot().vault.warning).toBeNull()
  } finally {
    await first.stop()
  }

  // Restart on the same dataDir preserves custom order.
  const restarted = await start()
  try {
    const snap = restarted.snapshot()
    expect(sortByOrder(snap.docs.todos.todos.filter(row => row.deletedAt === null)).map(row => row.id)).toEqual([ids.t3, ids.t1, ids.t2])
    expect(sortByOrder(snap.docs.todos.plans.filter(row => row.parentId === null)).map(row => row.id)).toEqual([ids.cat2, ids.cat1])
    expect(sortByOrder(snap.docs.todos.plans.filter(row => row.parentId === ids.cat1)).map(row => row.id)).toEqual([ids.p2, ids.p1])
    expect(sortByOrder(snap.docs.todos.habits).map(row => row.id)).toEqual([ids.h2, ids.h1])
    expect(snap.docs.journals.reflectionTopics.map(row => row.id)).toEqual([ids.top2, ids.top1])

    // Cloud merge & forCloud keep newer local sortOrder instead of letting stale remote clobber it.
    const localTodos = snap.docs.todos
    const staleRemote = structuredClone(localTodos)
    for (const row of staleRemote.todos) {
      row.sortOrder = 99
      row.updatedAt -= 10
    }
    const merged = merge('todos', localTodos, staleRemote, clock)
    const uploaded = forCloud('todos', merged, staleRemote)
    expect(sortByOrder(uploaded.todos.filter(row => row.deletedAt === null)).map(row => row.id)).toEqual([ids.t3, ids.t1, ids.t2])
  } finally {
    await restarted.stop()
  }

  // Fresh profile adopting the Markdown Vault preserves sortOrder and topic order.
  const adopted = await start(join(root, 'adopted'))
  try {
    const snap = adopted.snapshot()
    expect(snap.vault.warning).toBeNull()
    expect(sortByOrder(snap.docs.todos.todos.filter(row => row.deletedAt === null)).map(row => row.id)).toEqual([ids.t3, ids.t1, ids.t2])
    expect(sortByOrder(snap.docs.todos.plans.filter(row => row.parentId === null)).map(row => row.id)).toEqual([ids.cat2, ids.cat1])
    expect(sortByOrder(snap.docs.todos.plans.filter(row => row.parentId === ids.cat1)).map(row => row.id)).toEqual([ids.p2, ids.p1])
    expect(sortByOrder(snap.docs.todos.habits).map(row => row.id)).toEqual([ids.h2, ids.h1])
    expect(snap.docs.journals.reflectionTopics.map(row => row.id)).toEqual([ids.top2, ids.top1])
  } finally {
    await adopted.stop()
  }

  // Pure reorderIds helper edge cases.
  expect(reorderIds(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
  expect(reorderIds(['a', 'b', 'c'], 'a', 'b', 'after')).toEqual(['b', 'a', 'c'])
  expect(reorderIds(['a', 'b', 'c'], 'a', 'b', 'before')).toBeNull()
})

it('decodes legacy settings.json without reflection reminder fields while preserving existing preferences', async () => {
  const dir = await scratch()
  const legacy = {
    githubSyncEnabled: false,
    githubSyncRepo: 'owner/private',
    showDone: false,
    lastSyncAt: 12345,
    collapsedTasks: ['t1'],
    habitRemindedOn: { h1: '2026-12-05' },
    vaultEnabled: true,
    vaultPath: 'C:/custom/vault',
    morningResetDate: '2026-12-05',
    customPointsMigrated: true,
    focusTracker: { dayKey: '2026-12-05', todaySeconds: 600, monthKey: '2026-12', monthSeconds: 3600, runningStartedAt: null, pointsPerMinute: 2, settledDays: [] },
  }
  await writeFile(join(dir, 'settings.json'), JSON.stringify(legacy))
  const loaded = await new Storage(dir).load()
  expect(loaded.settings).toEqual({
    ...legacy,
    reflectionReminderTime: null,
    reflectionRemindedOn: null,
  })
})

it('manages evening reflection reminders: save, clear, fire once, DND when complete, and re-arm when rescheduled later', async () => {
  let tick = Date.parse('2026-12-06T21:00:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    const today = '2026-12-06'
    await expect(rpc.configure({ reflectionReminderTime: '25:99' })).rejects.toThrow('提醒时间无效')
    await rpc.configure({ reflectionReminderTime: '21:30' })
    expect(svc.snapshot().docs.journals).toMatchObject({ reflectionReminderTime: '21:30', reflectionReminderUpdatedAt: tick })
    expect(svc.snapshot().settings.reflectionRemindedOn).toBeNull()

    const t1 = await rpc.saveReflectionTopic({ name: '饮食' })
    const t2 = await rpc.saveReflectionTopic({ name: '效率' })

    // Before reminder time: silent.
    await svc.reminderTick()
    expect(ctx.notify).not.toHaveBeenCalled()
    expect(svc.snapshot().dueAlerts.reflection).toBeNull()

    // At/after reminder time with 2 unfinished topics: fires once and enqueues in-app alert.
    tick = Date.parse('2026-12-06T21:30:00Z')
    await svc.reminderTick()
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)
    expect(ctx.notify).toHaveBeenCalledWith(expect.objectContaining({ title: '今晚反思提醒', body: expect.stringContaining('2 个反思主题') }))
    expect(svc.snapshot().settings.reflectionRemindedOn).toBe(today)
    expect(svc.snapshot().dueAlerts.reflection).toMatchObject({ date: today, time: '21:30', pendingCount: 2, totalCount: 2 })

    // Filling one topic updates pendingCount; dismissing clears alert without re-firing.
    await rpc.saveReflectionEntry({ dateKey: today, topicId: t1.id, content: '吃得很清淡' })
    expect(svc.snapshot().dueAlerts.reflection).toMatchObject({ pendingCount: 1, totalCount: 2 })
    rpc.dismissAlert({ kind: 'reflection' })
    expect(svc.snapshot().dueAlerts.reflection).toBeNull()
    tick = Date.parse('2026-12-06T21:40:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)

    // Rescheduling to an earlier/past time on the same day keeps reflectionRemindedOn and does NOT re-fire.
    await rpc.configure({ reflectionReminderTime: '21:15' })
    expect(svc.snapshot().settings.reflectionRemindedOn).toBe(today)
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)

    // Rescheduling to a later time today clears reflectionRemindedOn so it fires again at the new time.
    await rpc.configure({ reflectionReminderTime: '22:00' })
    expect(svc.snapshot().docs.journals.reflectionReminderTime).toBe('22:00')
    expect(svc.snapshot().settings.reflectionRemindedOn).toBeNull()
    tick = Date.parse('2026-12-06T21:59:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)
    tick = Date.parse('2026-12-06T22:00:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(2)
    expect(svc.snapshot().dueAlerts.reflection).toMatchObject({ date: today, time: '22:00', pendingCount: 1, totalCount: 2 })

    // Completing the remaining topic automatically clears the active reflection alert.
    await rpc.saveReflectionEntry({ dateKey: today, topicId: t2.id, content: '完成了核心功能' })
    expect(svc.snapshot().dueAlerts.reflection).toBeNull()

    // DND when all active topics are already completed before the reminder time.
    tick = Date.parse('2026-12-06T22:10:00Z')
    await rpc.configure({ reflectionReminderTime: '22:30' })
    expect(svc.snapshot().settings.reflectionRemindedOn).toBeNull()
    tick = Date.parse('2026-12-06T22:35:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(2)
    expect(svc.snapshot().dueAlerts.reflection).toBeNull()

    // Clearing removes reminder time cleanly.
    const beforeClear = svc.snapshot().docs.journals.reflectionReminderUpdatedAt
    await rpc.configure({ reflectionReminderTime: null })
    expect(svc.snapshot().docs.journals.reflectionReminderTime).toBeNull()
    expect(svc.snapshot().docs.journals.reflectionReminderUpdatedAt).toBe(tick)
    expect(svc.snapshot().docs.journals.reflectionReminderUpdatedAt).toBeGreaterThan(beforeClear)
  }, undefined, () => tick, 'UTC')
})

it('applies reflection reminder DND when no active topics exist if today already has a journal record', async () => {
  let tick = Date.parse('2026-12-06T21:00:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    await rpc.configure({ reflectionReminderTime: '21:30' })
    tick = Date.parse('2026-12-06T21:35:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)
    expect(svc.snapshot().dueAlerts.reflection).toMatchObject({ date: '2026-12-06', time: '21:30', pendingCount: 0, totalCount: 0 })

    // Adding a journal record auto-clears the alert and prevents re-firing if rescheduled later today.
    await rpc.saveJournal({ dateKey: '2026-12-06', content: '今天的自由记录' })
    expect(svc.snapshot().dueAlerts.reflection).toBeNull()
    await rpc.configure({ reflectionReminderTime: '22:00' })
    tick = Date.parse('2026-12-06T22:05:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(1)
    expect(svc.snapshot().dueAlerts.reflection).toBeNull()
  }, undefined, () => tick, 'UTC')
})

it('handles habit reminders by frequency, DND on check-in or weekly target, alert check-in clearing, and same-day reschedule', async () => {
  // 2026-12-09 is Wednesday (UTC day = 3; week starts Monday 2026-12-07).
  let tick = Date.parse('2026-12-09T08:00:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    const today = '2026-12-09'
    await expect(rpc.saveHabit({ name: 'Invalid time', reminderTime: '24:00' })).rejects.toThrow('提醒时间无效')

    const daily = await rpc.saveHabit({ name: 'Daily water', reminderTime: '08:30', frequencyKind: 'daily' })
    const checkedAlready = await rpc.saveHabit({ name: 'Early run', reminderTime: '08:30', frequencyKind: 'daily' })
    await rpc.checkHabit({ id: checkedAlready.id, day: today })

    const wedHit = await rpc.saveHabit({ name: 'Wed review', reminderTime: '08:30', frequencyKind: 'weekdays', weekdays: [1, 3, 5] })
    const tueMiss = await rpc.saveHabit({ name: 'Tue stretch', reminderTime: '08:30', frequencyKind: 'weekdays', weekdays: [2, 4] })

    const weeklyPending = await rpc.saveHabit({ name: 'Gym pending', reminderTime: '08:30', frequencyKind: 'weeklyCount', weeklyTarget: 3 })
    await rpc.checkHabit({ id: weeklyPending.id, day: '2026-12-07' })

    const weeklyMet = await rpc.saveHabit({ name: 'Gym met', reminderTime: '08:30', frequencyKind: 'weeklyCount', weeklyTarget: 2 })
    await rpc.checkHabit({ id: weeklyMet.id, day: '2026-12-07' })
    await rpc.checkHabit({ id: weeklyMet.id, day: '2026-12-08' })

    // Trigger at 08:30 -> only daily, wedHit, weeklyPending should fire.
    tick = Date.parse('2026-12-09T08:30:00Z')
    await svc.reminderTick()
    expect(ctx.notify.mock.calls.map(([n]) => n.body).sort()).toEqual(['Daily water', 'Gym pending', 'Wed review'])
    expect(svc.snapshot().dueAlerts.habits.map(h => h.id).sort()).toEqual([daily.id, wedHit.id, weeklyPending.id].sort())
    expect(svc.snapshot().settings.habitRemindedOn[checkedAlready.id]).toBeUndefined()
    expect(svc.snapshot().settings.habitRemindedOn[tueMiss.id]).toBeUndefined()
    expect(svc.snapshot().settings.habitRemindedOn[weeklyMet.id]).toBeUndefined()

    // Checking in a due habit clears it from dueAlerts.habits.
    await rpc.checkHabit({ id: wedHit.id, day: today })
    expect(svc.snapshot().dueAlerts.habits.map(h => h.id).sort()).toEqual([daily.id, weeklyPending.id].sort())

    // Dismissing a habit alert removes it from dueAlerts without clearing habitRemindedOn.
    rpc.dismissAlert({ kind: 'habit', id: weeklyPending.id })
    expect(svc.snapshot().dueAlerts.habits.map(h => h.id)).toEqual([daily.id])
    expect(svc.snapshot().settings.habitRemindedOn[weeklyPending.id]).toBe(today)

    // Rescheduling daily to a past time (08:40 at 09:00) keeps habitRemindedOn and does NOT re-fire.
    tick = Date.parse('2026-12-09T09:00:00Z')
    await rpc.saveHabit({ id: daily.id, reminderTime: '08:40' })
    expect(svc.snapshot().settings.habitRemindedOn[daily.id]).toBe(today)
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(3)

    // Rescheduling daily to a later time today (10:00 at 09:00) clears habitRemindedOn & old alert and re-fires at 10:00.
    await rpc.saveHabit({ id: daily.id, reminderTime: '10:00' })
    expect(svc.snapshot().settings.habitRemindedOn[daily.id]).toBeUndefined()
    expect(svc.snapshot().dueAlerts.habits).toEqual([])
    tick = Date.parse('2026-12-09T09:59:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(3)
    tick = Date.parse('2026-12-09T10:00:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(4)
    expect(ctx.notify.mock.calls[3]?.[0]).toMatchObject({ title: '习惯提醒', body: 'Daily water' })
    expect(svc.snapshot().dueAlerts.habits.map(h => h.id)).toEqual([daily.id])

    // Clearing reminderTime clears active alert and persists null.
    await rpc.saveHabit({ id: daily.id, reminderTime: null })
    expect(svc.snapshot().docs.todos.habits.find(h => h.id === daily.id)?.reminderTime).toBeNull()
    expect(svc.snapshot().dueAlerts.habits).toEqual([])
  }, undefined, () => tick, 'UTC')
})

it('sends audible notifications, keeps reflection body private, and emits navigate events on click', async () => {
  let tick = Date.parse('2026-12-06T21:00:00Z')
  await withService(async (svc, rpc, { ctx }) => {
    const task = await rpc.saveTodo({ text: 'Normal reminder', reminder: { date: '2026-12-06', time: '21:30', timeZone: 'UTC' } })
    const habit = await rpc.saveHabit({ name: 'Drink water', reminderTime: '21:30' })
    await rpc.saveReflectionTopic({ name: '私密情绪记录' })
    await rpc.saveReflectionTopic({ name: '个人财务复盘' })
    await rpc.configure({ reflectionReminderTime: '21:30' })

    tick = Date.parse('2026-12-06T21:30:00Z')
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledTimes(3)
    const [todoCall, habitCall, reflectionCall] = ctx.notify.mock.calls.map(([arg]) => arg)
    expect(todoCall).toMatchObject({ title: '待办提醒', body: task.text, silent: false })
    expect(habitCall).toMatchObject({ title: '习惯提醒', body: habit.name, silent: false })
    expect(reflectionCall).toMatchObject({ title: '今晚反思提醒', silent: false })
    expect(reflectionCall?.body).toContain('2 个反思主题')
    expect(reflectionCall?.body).not.toContain('私密情绪记录')
    expect(reflectionCall?.body).not.toContain('个人财务复盘')
    expect(reflectionCall?.title).not.toContain('私密情绪记录')

    ctx.emit.mockClear()
    reflectionCall?.onClick?.()
    expect(ctx.window.focusPlugin).toHaveBeenCalledWith('todo')
    expect(ctx.emit).toHaveBeenCalledWith('navigate', { domain: 'reflections' })

    ctx.emit.mockClear()
    habitCall?.onClick?.()
    expect(ctx.emit).toHaveBeenCalledWith('navigate', { domain: 'tasks', range: 'today' })

    ctx.emit.mockClear()
    todoCall?.onClick?.()
    expect(ctx.emit).toHaveBeenCalledWith('navigate', { domain: 'tasks' })
  }, undefined, () => tick, 'UTC')
})

it('migrates legacy local reflectionReminderTime into journals.json, preserves local reflectionRemindedOn, and syncs edits/clears to GitHub', async () => {
  let tick = Date.parse('2026-12-06T20:00:00Z')
  const host = context(await scratch())
  const disk = new Storage(host.ctx.dataDir)
  const loaded = await disk.load()
  await disk.commit({
    settings: { ...loaded.settings, reflectionReminderTime: '21:30', reflectionRemindedOn: '2026-12-06' },
  })
  const remote = new Map<string, { sha: string; text: string }>()
  let seq = 0
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    const name = path.split('/').at(-1)!
    const file = remote.get(name)
    if (init?.method !== 'PUT') return file ? json(asMeta(file.text, file.sha)) : json({}, 404)
    const body = JSON.parse(String(init.body))
    remote.set(name, { sha: 'sha-' + ++seq, text: Buffer.from(body.content, 'base64').toString() })
    return json({}, 201)
  }

  const svc = new TodoService(host.ctx, fetcher, () => tick, 'UTC')
  await svc.start()
  try {
    expect(svc.snapshot().docs.journals).toMatchObject({ reflectionReminderTime: '21:30', reflectionReminderUpdatedAt: tick })
    expect(svc.snapshot().settings).toMatchObject({ reflectionReminderTime: null, reflectionRemindedOn: '2026-12-06' })

    await svc.rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'fixture' })
    await svc.syncNow()
    expect(JSON.parse(remote.get('journals.json')!.text)).toMatchObject({
      version: 1, reflectionReminderTime: '21:30', reflectionReminderUpdatedAt: tick,
    })

    // Simulate mobile updating reminder time to 22:15 on the same day -> desktop pulls and re-arms today's reminder.
    const remoteJournals = JSON.parse(remote.get('journals.json')!.text)
    remoteJournals.reflectionReminderTime = '22:15'
    remoteJournals.reflectionReminderUpdatedAt = tick + 500
    remote.set('journals.json', { sha: 'sha-mobile-1', text: JSON.stringify(remoteJournals) })
    await svc.syncNow()
    expect(svc.snapshot().docs.journals).toMatchObject({ reflectionReminderTime: '22:15', reflectionReminderUpdatedAt: tick + 500 })
    expect(svc.snapshot().settings.reflectionRemindedOn).toBeNull()

    // Clearing on desktop uses monotonic timestamp above remote and syncs null to cloud.
    await svc.rpc.configure({ reflectionReminderTime: null })
    expect(svc.snapshot().docs.journals).toMatchObject({ reflectionReminderTime: null, reflectionReminderUpdatedAt: tick + 501 })
    await svc.syncNow()
    expect(JSON.parse(remote.get('journals.json')!.text)).toMatchObject({
      reflectionReminderTime: null, reflectionReminderUpdatedAt: tick + 501,
    })
  } finally {
    await svc.stop()
  }
})

it('preserves all daily habit fields across storage, merge, GitHub sync, and Vault adoption', async () => {
  const root = await scratch()
  const dataDir = join(root, 'data')
  const vaultDir = join(root, 'vault')
  let tick = Date.parse('2026-12-09T08:00:00Z')
  const remote = new Map<string, { sha: string; text: string }>()
  let seq = 0
  const fetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/repos/test/private') return json({ private: true })
    const name = path.split('/').at(-1)!
    const file = remote.get(name)
    if (init?.method !== 'PUT') return file ? json(asMeta(file.text, file.sha)) : json({}, 404)
    const body = JSON.parse(String(init.body))
    remote.set(name, { sha: 'sha-' + ++seq, text: Buffer.from(body.content, 'base64').toString() })
    return json({}, 201)
  }

  const first = new TodoService(context(dataDir).ctx, fetcher, () => tick++, 'UTC', vaultDir)
  await first.start()
  let habitId!: string
  let planId!: string
  try {
    const plan = await first.rpc.savePlan({ title: 'Health' })
    planId = plan.id
    const created = await first.rpc.saveHabit({
      name: 'Morning stretch',
      frequencyKind: 'weekdays',
      weekdays: [1, 3, 5],
      weeklyTarget: 4,
      reminderTime: '08:30',
      color: 'ocean',
      planId: plan.id,
      rewardPoints: 15,
    })
    habitId = created.id
    await first.rpc.reorder({ kind: 'habit', ids: [created.id] })
    await first.rpc.checkHabit({ id: created.id, day: '2026-12-09' })
    await first.rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'fixture' })
    await first.syncNow()
    await first.rpc.syncVault()

    const cloudTodos = decodeDocument('todos', JSON.parse(remote.get('sync-data.json')!.text))
    const cloudHabit = cloudTodos.habits.find(row => row.id === habitId)!
    expect(cloudHabit).toMatchObject({
      id: habitId,
      name: 'Morning stretch',
      frequencyKind: 'weekdays',
      weekdays: [1, 3, 5],
      weeklyTarget: 4,
      reminderTime: '08:30',
      color: 'ocean',
      planId,
      rewardPoints: 15,
      sortOrder: 0,
      archived: false,
      deletedAt: null,
      completedDates: ['2026-12-09'],
    })
    expect(cloudHabit.checkUpdatedAt['2026-12-09']).toBeGreaterThan(0)

    // Concurrent remote edit to metadata + different day check-in merges cleanly with local uncheck.
    const remoteEdited = structuredClone(cloudTodos)
    const rh = remoteEdited.habits[0]!
    rh.reminderTime = '09:15'
    rh.rewardPoints = 20
    rh.archived = true
    rh.updatedAt = tick + 100
    rh.completedDates = ['2026-12-08', '2026-12-09']
    rh.checkUpdatedAt['2026-12-08'] = tick + 100
    remote.set('sync-data.json', { sha: 'sha-remote-edit', text: JSON.stringify(remoteEdited) })
    await first.rpc.checkHabit({ id: habitId, day: '2026-12-09' }) // uncheck 12-09
    tick += 200
    await first.rpc.checkHabit({ id: habitId, day: '2026-12-09' }) // re-check 12-09 at newer stamp
    await first.syncNow()
    const mergedHabit = first.snapshot().docs.todos.habits.find(row => row.id === habitId)!
    expect(mergedHabit).toMatchObject({
      reminderTime: '09:15',
      rewardPoints: 20,
      archived: true,
      sortOrder: 0,
      planId,
      completedDates: ['2026-12-08', '2026-12-09'],
    })
    await first.rpc.syncVault()
  } finally {
    await first.stop()
  }

  // Foreign profile with stale check-ins adopting the Vault merges check-ins instead of dropping them.
  const staleDir = join(root, 'stale-profile')
  const staleDisk = new Storage(staleDir)
  await staleDisk.load()
  await staleDisk.commit({
    todos: decodeDocument('todos', {
      habits: [{
        id: habitId, name: 'Local name', reminderTime: '07:00', rewardPoints: 5,
        completedDates: ['2026-12-07'], checkUpdatedAt: { '2026-12-07': tick + 500 },
        createdAt: 1, updatedAt: tick + 500,
      }],
    }),
  })
  const adopted = new TodoService(context(staleDir).ctx, undefined, () => tick + 600, 'UTC', vaultDir)
  await adopted.start()
  try {
    const adoptedHabit = adopted.snapshot().docs.todos.habits.find(row => row.id === habitId)!
    expect(adoptedHabit.name).toBe('Local name')
    expect(adoptedHabit.completedDates).toEqual(['2026-12-07', '2026-12-08', '2026-12-09'])
  } finally {
    await adopted.stop()
  }
})

it('sorts same-day todos by reminder time ascending with reminded items before unreminded, and clears sortOrder when editing reminder', async () => {
  const mk = (overrides: Record<string, unknown>) => decodeTodo({ id: 'id', text: 'T', planScope: 'day', planTarget: '2026-12-10', ...overrides })
  const late = mk({ id: 'late', text: '08:40', createdAt: 300, reminder: { date: '2026-12-10', time: '08:40', timeZone: 'UTC' } })
  const early = mk({ id: 'early', text: '08:30', createdAt: 100, reminder: { date: '2026-12-10', time: '08:30', timeZone: 'UTC' } })
  const noRemNew = mk({ id: 'no-rem-new', text: 'No rem new', createdAt: 500, reminder: null })
  const noRemOld = mk({ id: 'no-rem-old', text: 'No rem old', createdAt: 200, reminder: null })
  const nextDay = mk({ id: 'next-day', text: 'Next day 07:00', planTarget: '2026-12-11', createdAt: 600, reminder: { date: '2026-12-11', time: '07:00', timeZone: 'UTC' } })

  const items = [nextDay, noRemOld, late, noRemNew, early]
  const byId = new Map(items.map(row => [row.id, row]))
  expect(sortTasks(items, byId, true, 'UTC').map(row => row.id)).toEqual(['early', 'late', 'no-rem-new', 'no-rem-old', 'next-day'])

  // When both items were manually reordered, sortOrder is respected.
  const draggedA = { ...late, sortOrder: 0 }
  const draggedB = { ...early, sortOrder: 1 }
  expect(sortTasks([draggedB, draggedA], byId, true, 'UTC').map(row => row.id)).toEqual(['late', 'early'])

  // Editing a manually reordered todo's reminder clears its sortOrder so it returns to its natural time slot,
  // and cloud merge does not resurrect the stale sortOrder.
  let tick = Date.parse('2026-12-10T07:00:00Z')
  await withService(async (svc, rpc) => {
    const a = await rpc.saveTodo({ text: 'A', planScope: 'day', planTarget: '2026-12-10', reminder: { date: '2026-12-10', time: '09:00' } })
    const b = await rpc.saveTodo({ text: 'B', planScope: 'day', planTarget: '2026-12-10', reminder: { date: '2026-12-10', time: '10:00' } })
    await rpc.reorder({ kind: 'todo', ids: [b.id, a.id] })
    const beforeRemote = structuredClone(svc.snapshot().docs.todos)
    expect(svc.snapshot().docs.todos.todos.find(row => row.id === b.id)?.sortOrder).toBe(0)

    tick += 1_000
    const edited = await rpc.quickPatchTodo({ id: b.id, patch: { reminder: { date: '2026-12-10', time: '08:30' } } })
    expect(edited.sortOrder).toBeUndefined()
    const current = svc.snapshot().docs.todos.todos
    expect(sortTasks(current, new Map(current.map(row => [row.id, row])), true, 'UTC').map(row => row.id)).toEqual([b.id, a.id])

    const merged = merge('todos', svc.snapshot().docs.todos, beforeRemote, tick)
    expect(merged.todos.find(row => row.id === b.id)?.sortOrder).toBeUndefined()
    expect(forCloud('todos', merged, beforeRemote).todos.find(row => row.id === b.id)?.sortOrder).toBeUndefined()
  }, undefined, () => tick, 'UTC')
})
