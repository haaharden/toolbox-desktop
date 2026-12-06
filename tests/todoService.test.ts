import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import { PluginActionBus } from '@toolbox/sdk'
import type { PluginHostContext } from '@toolbox/sdk'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import { dayKey, isToday } from '../plugins/todo/src/dates'
import { GithubContents } from '../plugins/todo/src/main/githubSync'
import { rewardBalance } from '../plugins/todo/src/main/rewards'
import { decodeDocument, reminder } from '../plugins/todo/src/model'
import { TodoService } from '../plugins/todo/src/main/service'
import { Storage } from '../plugins/todo/src/main/storage'
import { Edit, toggleSubtaskToday } from '../plugins/todo/src/ui/editors'
import { bundle, keys, manifest, scratch } from './support'
import { signBundle } from '../tools/pack-plugin.mjs'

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
    expect(svc.snapshot().docs.todos.plans.every(item => item.done && item.doneAt === now && item.status === 'completed')).toBe(true)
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
    expect(added).toMatchObject({ reused: false, task: { planTarget: '2026-12-06', parentId: null, planId: null,
      reminder: { date: '2026-12-06', time: '00:16', timeZone: 'UTC', nextAt: Date.parse('2026-12-06T00:16:00Z') } } })
    expect(duplicate).toMatchObject({ reused: true, task: { id: added.task.id } })
    await rpc.saveHabit({ name: 'Practice', planId: parent.id })
    await rpc.deletePlan({ id: parent.id })
    expect(svc.snapshot().docs.todos.habits[0]?.planId).toBe(parent.id)
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === legacy.id)?.planId).toBe(parent.id)
  })
})

it('seeds deterministic mobile rules only in an empty catalog and migrates completed legacy tasks', async () => {
  await withService(async (svc, rpc) => {
    const long = '完整标题'.repeat(200)
    const week = await rpc.saveTodo({ text: long, planScope: 'week', planTarget: '2026-W49' })
    await rpc.toggleTodo({ id: week.id })
    await rpc.migrate({ destination: 'plan' })
    expect(svc.snapshot().docs.todos.plans[0]).toMatchObject({ title: long, done: true, doneAt: now, status: 'completed', periodKey: '2026-11-30' })
    const month = await rpc.saveTodo({ text: 'Month', planScope: 'month', planTarget: '2026-12' })
    await rpc.toggleTodo({ id: month.id })
    await rpc.migrate({ destination: 'backlog' })
    expect(svc.snapshot().docs.todos.todos.find(item => item.id === month.id)).toMatchObject({ done: true, doneAt: now, planTarget: null, planScope: 'backlog' })
    expect(await rpc.seed()).toBe(true)
    expect(svc.snapshot().docs.rewards.rules).toHaveLength(15)
    expect(svc.snapshot().docs.rewards.rules.find(item => item.id === 'rule_manual_study')).toMatchObject({ createdAt: 1, updatedAt: 1, points: 20 })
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

it.each([false, true])('saves a rebased weekly interval from the editor with or without a live reminder (removed: %s)', async removed => {
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Weekly reminder', reminder: { date: '2026-12-20', time: '18:00', timeZone: 'UTC',
      repeat: { kind: 'weekly', interval: 1, weekdays: [0] } } })
    expect(task.reminder?.nextAt).toBe(Date.parse('2026-12-27T18:00:00Z'))

    // The open form displays Sunday 18:00 UTC as Monday 02:00 in Shanghai.
    function form(text: string, interval: string) {
      const data = new FormData()
      for (const [key, value] of Object.entries({ text, hasReminder: 'yes', reminderDate: '2026-12-21', time: '02:00',
        repeat: 'weekly', interval, weekday: '1' })) data.set(key, value)
      return data
    }
    const title = removed ? 'Edited after sync' : task.text
    const opened = form(task.text, '1')
    if (removed) {
      await svc.change(docs => { docs.todos.todos.find(item => item.id === task.id)!.reminder = null }, false, 'cloud')
      expect(svc.snapshot().docs.todos.todos.find(item => item.id === task.id)?.reminder).toBeNull()
    }
    const editor = Edit({ editor: { type: 'todo', id: task.id }, state: svc.snapshot(), close() {},
      call: (method, payload) => { expect(method).toBe('saveTodo'); return rpc.saveTodo(payload) } })
    await editor.props.save(form(title, '2'), opened)

    const updated = svc.snapshot().docs.todos.todos.find(item => item.id === task.id)!
    expect(updated).toMatchObject({ text: title, reminder: { date: '2026-12-21', time: '02:00', timeZone: 'Asia/Shanghai',
      repeat: { kind: 'weekly', interval: 2, weekdays: [1] }, nextAt: Date.parse('2027-01-03T18:00:00Z') } })
    expect(dayKey(updated.reminder!.nextAt!, svc.zone)).toBe('2027-01-04')
  }, undefined, () => Date.parse('2026-12-21T00:00:00Z'), 'Asia/Shanghai')
})

it('sends planScope and planTarget together when saving a schedule change over a concurrent backlog sync', async () => {
  await withService(async (svc, rpc) => {
    const task = await rpc.saveTodo({ text: 'Scheduled task', planScope: 'day', planTarget: '2026-12-05' })
    function form(planScope: string, planTarget: string) {
      const data = new FormData()
      for (const [key, value] of Object.entries({ text: task.text, planScope, planTarget })) data.set(key, value)
      return data
    }
    const opened = form('day', '2026-12-05')
    await svc.change(docs => {
      Object.assign(docs.todos.todos.find(item => item.id === task.id)!, { planScope: 'backlog', planTarget: null })
    }, false, 'cloud')

    const editor = Edit({ editor: { type: 'todo', id: task.id }, state: svc.snapshot(), close() {},
      call: (method, payload) => { expect(method).toBe('saveTodo'); return rpc.saveTodo(payload) } })
    await editor.props.save(form('day', '2026-12-06'), opened)

    const updated = svc.snapshot().docs.todos.todos.find(item => item.id === task.id)!
    expect(updated).toMatchObject({ planScope: 'day', planTarget: '2026-12-06' })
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
    const call = (method: string, payload?: unknown): Promise<unknown> => method === 'postpone' ? rpc.postpone(payload) : rpc.saveTodo(payload)

    expect(isToday(futureSub, '2026-12-05', 'UTC', morning)).toBe(false)
    await toggleSubtaskToday(futureSub, '2026-12-05', call, 'UTC')
    const promoted = svc.snapshot().docs.todos.todos.find(item => item.id === futureSub.id)!
    expect(promoted).toMatchObject({ planScope: 'day', planTarget: '2026-12-05', reminder: { date: '2026-12-05', time: '09:00' } })
    expect(isToday(promoted, '2026-12-05', 'UTC', morning)).toBe(true)

    expect(isToday(todaySub, '2026-12-05', 'UTC', morning)).toBe(true)
    await toggleSubtaskToday(todaySub, '2026-12-05', call, 'UTC')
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

    await vi.advanceTimersByTimeAsync(60_000)
    expect(svc.snapshot().today).toBe('2026-12-06')
    expect(host.ctx.notify).toHaveBeenCalledTimes(2)
  } finally {
    await svc.stop()
    vi.useRealTimers()
  }
})

it('commits due reminders once, fires quick-add and reverses repeating parent and child rewards together', async () => {
  let tick = now
  await withService(async (svc, rpc, { ctx }) => {
    await rpc.seed()
    const parent = await rpc.saveTodo({ text: 'Habitual task', strongAlert: true, reminder: { date: '2026-12-06', time: '00:00', timeZone: 'UTC', repeat: { kind: 'daily' } } })
    const child = await rpc.saveTodo({ text: 'Child task', parentId: parent.id })
    tick = Date.parse('2026-12-06T00:01:00Z')
    await svc.reminderTick()
    await svc.reminderTick()
    expect(ctx.notify).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body: parent.text, silent: false }))
    const saved = JSON.parse(await readFile(join(ctx.dataDir, 'todos.json'), 'utf8'))
    expect(saved.todos.find((item: { id: string }) => item.id === parent.id)?.reminder).toMatchObject({ lastFiredAt: tick, nextAt: Date.parse('2026-12-07T00:00:00Z') })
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

it('revokes cross-time-zone points when unchecking a one-time child also reopens its parent', async () => {
  let tick = now
  await withService(async (svc, rpc) => {
    await rpc.seed()
    const parent = await rpc.saveTodo({ text: 'Parent' })
    const child = await rpc.saveTodo({ text: 'Child', parentId: parent.id })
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
    const task = await rpc.saveTodo({ text: 'Daily task', reminder: { date: '2026-12-05', time: '23:55',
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
    expect(pulled.toSorted()).toEqual(['journals.json', 'rewards.json', 'sync-data.json', 'sync-data.json', 'sync-data.json', 'thoughts.json'])
    expect(pushed.toSorted()).toEqual(['rewards.json', 'sync-data.json', 'sync-data.json', 'sync-data.json'])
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
    await disk.commit({ todos: { ...initial.todos, stageFocus: { text: 'Focus ' + index, updatedAt: now + index } } })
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

it('packs the real Todo plugin, verifies baseline installation, executes actions from another plugin and honors uninstall', async () => {
  const { privateKey, publicKey } = keys()
  const directory = await scratch()
  const keyPath = join(directory, 'test-signing.pem')
  const out = join(directory, 'baseline_plugins')
  await writeFile(keyPath, privateKey)
  const { stdout } = await promisify(execFile)(process.execPath, [resolve('tools/pack-plugin.mjs'), resolve('plugins/todo'), '--key', keyPath, '--out', out])
  expect(stdout).toContain('Packaged todo')
  expect((await readdir(out)).sort()).toEqual(['todo-1.2.0.tbdx', 'todo-1.2.0.tbdx.manifest.json', 'todo.tbdx', 'todo.tbdx.manifest.json'])
  const { ctx } = context(directory)
  const caller = await bundle('1.0.0', `export default { onActivate() {}, rpc: { add(payload, ctx) { return ctx.actions.execute('todo_add_task',payload) } } }`)
  const manager = () => new PluginManager({ root: directory, publicKey, baselineDir: out, services: () => ctx })
  const host = manager()
  await host.start()
  try {
    const todo = host.list().find(item => item.id === 'todo')!
    expect(todo.status).toBe('active')
    expect(host.actions.listEnabledActions().map(item => item.id).sort()).toEqual([
      'journal_list', 'journal_save', 'plan_list', 'thought_list', 'todo_add_task', 'todo_complete_task', 'todo_list_today',
    ])
    await host.install(caller.bytes, signBundle(caller.bytes, manifest, privateKey))
    const item = host.list().find(item => item.id === 'sample')!
    const created = await host.invoke('sample', item.revision, 'add', { text: 'From a different plugin', scope: 'day' }) as { id: string; text: string }
    expect(created.text).toBe('From a different plugin')
    await expect(host.actions.execute('todo_list_today', {})).resolves.toMatchObject({ pending_count: 1, todos: [{ id: created.id }] })
    await expect(host.actions.execute('todo_complete_task', { todo_id: created.id })).resolves.toMatchObject({ done: true, points_awarded: 0 })
    const journal = await host.actions.execute('journal_save', { content: 'Cross-plugin journal', mood: '平静' })
    expect(journal).toMatchObject({ mood: '平静' })
    await expect(host.actions.execute('journal_list', { include_content: false })).resolves.toMatchObject({ total: 1, entries: [{ preview: 'Cross-plugin journal' }] })
    expect(await readFile(join(directory, 'plugins', 'todo', 'data', 'todos.json'), 'utf8')).toContain(created.text)
    await host.uninstall('todo')
  } finally { await host.stop() }
  const restarted = manager()
  try {
    await restarted.start()
    expect(restarted.list().map(value => value.id)).not.toContain('todo')
    await restarted.installFiles(join(out, 'todo.tbdx'))
    expect(restarted.list().some(value => value.id === 'todo')).toBe(true)
    await expect(restarted.actions.execute('todo_list_today', { include_done: true })).resolves.toMatchObject({ todos: [{ text: 'From a different plugin', done: true }] })
  } finally { await restarted.stop() }
}, 20_000)
