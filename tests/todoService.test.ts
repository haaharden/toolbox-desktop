import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import { PluginActionBus } from '@toolbox/sdk'
import type { PluginHostContext } from '@toolbox/sdk'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import { handlers } from '../plugins/todo/src/main/commands'
import { GithubContents } from '../plugins/todo/src/main/github'
import { TodoService } from '../plugins/todo/src/main/service'
import { Storage } from '../plugins/todo/src/main/storage'
import { bundle, keys, manifest, scratch } from './support'
import { signBundle } from '../tools/pack-plugin.mjs'

const now = Date.parse('2026-12-05T23:45:01.012Z')
function context(dataDir: string) {
  const secrets = new Map<string, string>()
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir, actions: new PluginActionBus(),
    secrets: { get: async (key: string) => secrets.get(key), set: async (key: string, value: string) => { secrets.set(key, value) },
      delete: async (key: string) => { secrets.delete(key) } },
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), setPinned: vi.fn(), focusPlugin: vi.fn() },
    registerHotkey: vi.fn<PluginHostContext['registerHotkey']>(() => true), unregisterHotkeys: vi.fn(),
    emit: vi.fn<PluginHostContext['emit']>(), notify: vi.fn<PluginHostContext['notify']>(),
  } satisfies PluginHostContext
  return { ctx, secrets }
}
async function withService(run: (service: TodoService, rpc: ReturnType<typeof handlers>, host: ReturnType<typeof context>) => Promise<void>, fetcher?: typeof fetch, clock = () => now) {
  const host = context(await scratch())
  const service = new TodoService(host.ctx, fetcher, clock, 'UTC')
  await service.start()
  try { await run(service, handlers(service), host) }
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
    await rpc.configure({ reminderTimeZone: 'UTC' })
    await rpc.saveTodo({ text: 'Move a Plan', planScope: 'day', planTarget: '2026-12-06',
      reminder: { date: '2026-12-08', time: '09:00', timeZone: 'UTC' } })
    const [added, duplicate] = await Promise.all([rpc.sendPlan({ id: parent.id }), rpc.sendPlan({ id: parent.id })])
    expect(added).toMatchObject({ reused: false, task: { planTarget: '2026-12-06', parentId: null, planId: null,
      reminder: { date: '2026-12-06', time: '00:16', nextAt: Date.parse('2026-12-06T00:16:00Z') } } })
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
    await rpc.configure({ reminderTimeZone: 'Mars/Olympus' })
    expect(svc.snapshot().settings.reminderTimeZone).toBe('Asia/Shanghai')
  })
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

const asMeta = (content: string, sha: string, blob = false) => ({ type: 'file', sha, size: Buffer.byteLength(content),
  content: blob ? '' : Buffer.from(content).toString('base64'), encoding: blob ? 'none' : 'base64' })
const json = (value: unknown, status = 200) => Response.json(value, { status })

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

it('requires literal private true before touching files and preserves known type errors', async () => {
  const seePublic = vi.fn<typeof fetch>(async () => json({ private: 'true' }))
  await expect(new GithubContents('a/b', 'test', undefined, seePublic).assertPrivate()).rejects.toThrow('私有仓库')
  expect(seePublic).toHaveBeenCalledTimes(1)
  const malformed = vi.fn<typeof fetch>(async () => json(asMeta('{"entries":[{"id":"x","dateKey":"2026-12-01","mood":42}]}', 'bad')))
  await expect(new GithubContents('a/b', 'test', undefined, malformed).pull('journals')).rejects.toThrow('mood')
})

it('rotates startup backups and recovers a corrupt document without overwriting other files', async () => {
  const directory = await scratch()
  const disk = new Storage(directory)
  const initial = await disk.load()
  await disk.commit({ todos: { ...initial.todos, stageFocus: { text: 'Preserved', updatedAt: now } } })
  for (let index = 0; index < 11; index++) await disk.load()
  await writeFile(join(directory, 'todos.json'), '{"partial":')
  expect((await disk.load()).todos.stageFocus.text).toBe('Preserved')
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
  expect((await readdir(out)).sort()).toEqual(['todo-1.0.0.tbdx', 'todo-1.0.0.tbdx.manifest.json', 'todo.tbdx', 'todo.tbdx.manifest.json'])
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
