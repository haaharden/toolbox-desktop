import { mkdir, readFile, rmdir, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { PluginActionBus, type PluginHostContext } from '@toolbox/sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { todayThoughtProgress } from '../plugins/todo/src/contracts/dailyThought'
import { TodoService } from '../plugins/todo/src/main/service'
import { live } from '../plugins/todo/src/model'
import { scratch } from './support'

let service: TodoService
const now = Date.parse('2026-12-05T09:00:00+08:00')
const today = '2026-12-05'
afterEach(async () => { await service?.stop() })

async function launch(directory: string, cloud?: PluginHostContext['cloud']) {
  const dataDir = join(directory, 'data')
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir, actions: new PluginActionBus(), cloud,
    secrets: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    registerHotkey: vi.fn(() => true), unregisterHotkeys: vi.fn(), notify: vi.fn(),
    emit: vi.fn(), dismissNotifications: vi.fn(),
  } satisfies PluginHostContext
  service = new TodoService(ctx, () => now, 'Asia/Shanghai')
  await service.start()
  return { dataDir, instance: join(directory, 'dot-instance.json') }
}

async function start(directory: string) {
  const { dataDir, instance } = await launch(directory)
  await service.rpc.configure({ dotEnabled: true })
  const { port, token } = JSON.parse(await readFile(instance, 'utf8'))
  const post = async (body: unknown, headers: Record<string, string> = {}, status = 200) => {
    const result = await new Promise<{ code: number | undefined; raw: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/dot/v1',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
      }, res => {
        let raw = ''
        res.setEncoding('utf8').on('data', value => { raw += value })
        res.on('end', () => resolve({ code: res.statusCode, raw }))
      })
      req.on('error', reject)
      req.end(JSON.stringify(body))
    })
    expect(result.code, result.raw).toBe(status)
    const parsed = JSON.parse(result.raw)
    expect(parsed.ok).toBe(status === 200)
    return parsed
  }
  return { post, token, dataDir, instance }
}
const undo = (targetRequestId: string) => ({ action: 'undo', requestId: 'undo.' + targetRequestId, targetRequestId })

it('requires separate opt-ins and keeps the cloud inbox available without a local listener', async () => {
  const directory = await scratch()
  const { instance } = await launch(directory)
  expect(service.dotDriveEnabled).toBe(false)
  expect(service.rpc.state().dotConnected).toBe(false)
  await expect(readFile(instance)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(service.rpc.configure({ dotDriveEnabled: 'yes' })).rejects.toThrow()
  const on = await service.rpc.configure({ dotDriveEnabled: true })
  expect(on).toMatchObject({ dotConnected: false, settings: { dotDriveEnabled: true } })
  expect(on.settings).not.toHaveProperty('dotEnabled')
  await service.stop()
  await launch(directory)
  expect(service.dotDriveEnabled).toBe(true)
  await expect(readFile(instance)).rejects.toMatchObject({ code: 'ENOENT' })
  await service.rpc.configure({ dotEnabled: true })
  const off = await service.rpc.configure({ dotDriveEnabled: false })
  expect(off).toMatchObject({ dotConnected: true, settings: { dotDriveEnabled: false, dotEnabled: true } })
  await service.stop()
  await launch(directory)
  expect(service.dotDriveEnabled).toBe(false)
  expect(service.rpc.state().dotConnected).toBe(true)
})

it.each(['todo', 'habits', 'meals', 'diet'])('queues inbox setup only for opted-in groups in the full view (%s)', async group => {
  const active = (id: string) => id === group
  const edited = vi.fn()
  await launch(await scratch(), { active, owns: active, edited, sync: async () => {}, open: vi.fn() })
  edited.mockClear()
  const expected = group === 'diet' ? 0 : 1
  await service.rpc.configure({ dotDriveEnabled: true })
  await service.rpc.configure({ dotDriveEnabled: true })
  expect(edited).toHaveBeenCalledTimes(expected)
  await service.rpc.configure({ tasksFolded: true })
  await service.rpc.configure({ lifeOnly: true })
  expect(edited).toHaveBeenCalledTimes(expected)
  await service.rpc.configure({ lifeOnly: false })
  expect(edited).toHaveBeenCalledTimes(2 * expected)
  await service.rpc.configure({ dotDriveEnabled: false })
  await service.rpc.configure({ tasksFolded: true })
  await service.rpc.configure({ tasksFolded: false })
  expect(edited).toHaveBeenCalledTimes(2 * expected)
})

it('turns local access off immediately, persists the choice and rotates the token on re-enable', async () => {
  const directory = await scratch()
  const { instance, token } = await start(directory)
  expect(service.rpc.state().dotConnected).toBe(true)
  const off = await service.rpc.configure({ dotEnabled: false })
  expect(off).toMatchObject({ dotConnected: false, settings: { dotEnabled: false } })
  await expect(readFile(instance)).rejects.toMatchObject({ code: 'ENOENT' })
  await service.stop()
  await launch(directory)
  expect(service.rpc.state().dotConnected).toBe(false)
  await expect(readFile(instance)).rejects.toMatchObject({ code: 'ENOENT' })
  const on = await service.rpc.configure({ dotEnabled: true })
  expect(on).toMatchObject({ dotConnected: true, settings: { dotEnabled: true } })
  expect(JSON.parse(await readFile(instance, 'utf8')).token).not.toBe(token)
})

it('leaves manual work available if the local connection fails and can retry without restarting', async () => {
  const directory = await scratch()
  const instance = join(directory, 'dot-instance.json')
  await mkdir(instance)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await launch(directory)
    await service.rpc.configure({ dotEnabled: true })
    expect(warn).toHaveBeenCalledOnce()
  } finally { warn.mockRestore() }
  expect(service.rpc.state().dotConnected).toBe(false)
  const todo = await service.rpc.saveTodo({ text: '手动待办' })
  await rmdir(instance)
  expect((await service.rpc.configure({ dotEnabled: true })).dotConnected).toBe(true)
  expect(service.rpc.state().docs.todos.todos).toContainEqual(todo)
})

it('accepts only authenticated, bounded, same-machine JSON commands and retires the instance token', async () => {
  const { post, token, instance, dataDir } = await start(await scratch())
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  await expect(readFile(join(dataDir, 'dot-instance.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await post({ action: 'status' })).toEqual({ ok: true, version: 1 })
  await post({ action: 'today' }, { Authorization: 'Bearer unknown' }, 403)
  await post({ action: 'today' }, { Origin: 'http://example.test' }, 403)
  await post({ action: 'today' }, { Host: 'localhost' }, 403)
  await post({ action: 'today' }, { 'Content-Type': 'text/plain' }, 415)
  await post({ action: 'today', data: 'x'.repeat(66000) }, {}, 413)
  await post([{ action: 'today' }], {}, 400)
  await post({ action: 'saveReward' }, {}, 400)
  await post({ action: 'todo_add', text: 'missing id' }, {}, 400)
  await post({ action: 'todo_add', text: 'bad', rewardPoints: 1, requestId: 'a' }, {}, 400)
  await post({ action: 'todo_add', text: 'bad', date: '2026-11-31', requestId: 'a' }, {}, 400)
  await post({ action: 'todo_add', text: 'bad', time: '08:50', requestId: 'a' }, {}, 400)
  expect(service.snapshot().docs.todos.todos).toEqual([])
  await service.stop()
  await expect(readFile(instance)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('commits receipts with the write, deduplicates concurrent retries and refuses to undo manual edits', async () => {
  const directory = await scratch()
  const { post, dataDir, token } = await start(directory)
  const add = { action: 'todo_add', requestId: 'add.1', text: '接车', time: '16:00' }
  const results = await Promise.all([post(add), post(add)])
  expect(results.filter(item => item.duplicate)).toHaveLength(1)
  const id = results[0].id
  expect((await post({ action: 'today' })).todos).toEqual([
    { id, text: '接车', date: today, time: '16:00', done: false, updatedAt: now },
  ])
  await post({ ...add, text: '不同操作' }, {}, 409)
  expect(service.view().settings).not.toHaveProperty('dotReceipts')
  await service.configure({ dotReceipts: [] })
  await service.stop()
  const read = async (name: string) => JSON.parse(await readFile(join(dataDir, name), 'utf8'))
  const pending = { settings: await read('settings.json'), todos: await read('todos.json') }
  expect(JSON.stringify(pending.settings)).not.toContain('接车')
  await writeFile(join(dataDir, '.pending-transaction.json'), JSON.stringify(pending))
  await writeFile(join(dataDir, 'settings.json'), '{}')
  const second = await start(directory)
  expect(second.token).not.toBe(token)
  expect(await second.post(add)).toMatchObject({ duplicate: true, id })
  await service.rpc.saveTodo({ id, text: '自己修改' })
  await second.post(undo('add.1'), {}, 409)
  await second.post({ action: 'todo_done', expected: now, requestId: 'done', id }, {}, 409)
  expect(await second.post(add)).toMatchObject({ duplicate: true, id })
  expect(service.snapshot().docs.todos.todos).toMatchObject([{ text: '自己修改', done: false }])
})

it('reschedules a reminder, completes once and safely reverses each change without touching another task', async () => {
  const { post } = await start(await scratch())
  const original = await service.rpc.saveTodo({ text: '锻炼', reminder: { date: today, time: '18:00' } })
  const { id } = original
  const edit = { action: 'todo_reschedule', requestId: 'move', id, date: '2026-12-06', expected: original.updatedAt }
  await post(edit)
  const row = () => service.snapshot().docs.todos.todos.find(r => r.id === id)!
  expect(row().reminder).toMatchObject({ date: edit.date, time: '18:00' })
  await post(undo('move'))
  expect(row()).toEqual({ ...original, updatedAt: now + 2 })
  expect(await post(edit)).toMatchObject({ duplicate: true, undone: true })
  await post({ ...edit, time: null, expected: row().updatedAt, requestId: 'clear' })
  expect(row().reminder).toBeNull()
  const done = { action: 'todo_done', requestId: 'finish', id, expected: row().updatedAt }
  await post(done)
  expect(row().done).toBe(true)
  expect(await post(done)).toMatchObject({ duplicate: true })
  await post(undo('finish'))
  expect(row().done).toBe(false)
  expect(service.snapshot().docs.todos.completions[0]?.revokedAt).toBeGreaterThan(0)
  expect(await post(undo('finish'))).toMatchObject({ duplicate: true })
  await post(undo('undo.finish'), {}, 409)
  const child = await service.rpc.saveTodo({ text: '子任务', parentId: id })
  await post({ ...done, requestId: 'cascade', expected: row().updatedAt }, {}, 409)
  expect(service.snapshot().docs.todos.todos.find(r => r.id === child.id)?.done).toBe(false)
  expect(row().done).toBe(false)
})

it('keeps Dot conclusions and reflections separate from manual content, check-ins and points', async () => {
  const { post } = await start(await scratch())
  const todo = await post({ action: 'todo_add', requestId: 'task', text: '联系教练' })
  const manual = await service.rpc.saveJournal({ dateKey: today, content: '我的记录' })
  const before = service.snapshot().docs
  const topic = await post({ action: 'thought_create', requestId: 'topic', title: '运动选择', content: '先试游泳' })
  const append = { action: 'thought_append', requestId: 'idea', id: topic.id, content: '周末去', todoId: todo.id }
  const idea = await post(append)
  expect(idea.ideaId).toMatch(/^dot:/)
  expect(idea.ideaId.endsWith(':' + encodeURIComponent(todo.id))).toBe(true)
  expect(await post(append)).toMatchObject({ duplicate: true })
  expect((await post({ action: 'thought_search', query: '运动' })).thoughts).toEqual([
    { id: topic.id, title: '运动选择', updatedAt: now },
  ])
  const get = () => post({ action: 'thought_get', id: topic.id })
  expect((await get()).ideas).toHaveLength(2)
  const journal = await post({ action: 'reflection_add', requestId: 'log', content: '今天做了选择' })
  const after = service.snapshot().docs
  expect(after.journals.entries).toHaveLength(2)
  expect(after.journals.entries).toContainEqual(manual)
  expect(after.journals.entries.find(e => e.id === journal.id)).toMatchObject({ topicId: null, id: expect.stringMatching(/^dot:/) })
  expect(after.journals.dailyCheckins).toEqual(before.journals.dailyCheckins)
  expect(after.rewards.ledger).toEqual(before.rewards.ledger)
  expect(todayThoughtProgress(after, today, 'Asia/Shanghai').progressed).toBe(true)
  await post(undo('topic'), {}, 409)
  await post(undo('task'), {}, 409)
  await post(undo('idea'))
  expect((await get()).ideas).toMatchObject([{ content: '先试游泳' }])
  await post(undo('task'))
  expect(service.snapshot().docs.todos.todos.filter(live)).toHaveLength(0)
  await post(undo('log'))
  expect(service.snapshot().docs.journals.entries.filter(live)).toEqual([manual])
})

it('finds only pending, visible future tasks by keyword or date for a subsequent reschedule', async () => {
  const { post } = await start(await scratch())
  const date = '2026-12-06'
  const search = { action: 'todo_search' }
  for (const invalid of [{}, { query: ' ' }, { date: '2026-02-30' }, { date, query: '' }]) {
    await post({ ...search, ...invalid }, {}, 400)
  }
  const future = await post({ action: 'todo_add', requestId: 'book', text: '预订 SPA', date, time: '14:00' })
  const done = await service.rpc.saveTodo({ text: 'SPA 已完成', planTarget: date, planScope: 'day' })
  await service.rpc.toggleTodo({ id: done.id })
  await service.rpc.saveTodo({ text: 'SPA 私人', planTarget: date, planScope: 'day', hideable: true })
  await service.rpc.saveTodo({ text: '其他安排', planTarget: date, planScope: 'day' })
  await service.configure({ tasksFolded: true })
  expect((await post({ action: 'today' })).todos.map((t: { id: string }) => t.id)).not.toContain(future.id)
  const result = await post({ ...search, query: 'spa' })
  expect(result.todos).toEqual([{ id: future.id, text: '预订 SPA', date, time: '14:00', done: false, updatedAt: future.updatedAt }])
  expect(result.truncated).toBe(false)
  expect((await post({ ...search, date })).todos).toHaveLength(2)
  expect((await post({ ...search, date: today, query: 'SPA' })).todos).toHaveLength(0)
  const { id, updatedAt } = result.todos[0]
  await post({ action: 'todo_reschedule', requestId: 'move', id, expected: updatedAt, date: today })
  expect((await post({ ...search, date: today, query: 'SPA' })).todos).toMatchObject([{ id, date: today, time: '14:00' }])
  await service.configure({ lifeOnly: true })
  expect((await post({ ...search, query: 'SPA' })).todos).toMatchObject([{ text: 'SPA 私人' }])
  await service.change(docs => {
    const sample = docs.todos.todos.find(t => t.hideable)!
    for (let index = 0; index < 20; index++) docs.todos.todos.push({ ...sample, id: 'row-' + index })
  })
  const page = await post({ ...search, date })
  expect(page.todos).toHaveLength(20)
  expect(page.truncated).toBe(true)
})

it('checks the active privacy view for reads, writes, replay and undo', async () => {
  const { post } = await start(await scratch())
  const company = await service.rpc.saveTodo({ text: '工作' })
  const topic = await post({ action: 'thought_create', requestId: 'topic', title: '个人选择', content: '先看看' })
  await service.configure({ lifeOnly: true })
  const add = { action: 'todo_add', requestId: 'life', text: '个人' }
  const life = await post(add)
  expect((await post({ action: 'today' })).todos).toMatchObject([{ text: '个人' }])
  await post({ action: 'thought_get', id: topic.id }, {}, 403)
  await post({ action: 'thought_search', query: '个人' }, {}, 403)
  await post({ action: 'todo_done', requestId: 'done', id: company.id, expected: company.updatedAt }, {}, 404)
  await service.configure({ tasksFolded: true })
  expect((await post({ action: 'today' })).todos).toMatchObject([{ text: '工作' }])
  await post(add, {}, 404)
  await post(undo('life'), {}, 404)
  await post(undo('topic'), {}, 403)
  await post({ action: 'todo_done', requestId: 'done', id: life.id, expected: life.updatedAt }, {}, 404)
  await post({ action: 'reflection_add', requestId: 'log', content: '这是个人内容' }, {}, 403)
  expect(JSON.stringify(service.view())).not.toContain(life.id)
  await service.configure({ tasksFolded: false })
  await post(undo('topic'))
  expect(service.snapshot().docs.thoughts.thoughts.filter(live)).toHaveLength(0)
})
