import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import type { PluginHostContext, SecretAccess } from '@toolbox/sdk'
import { Cloud } from '../apps/host/src/main/cloud'
import { Drive, DriveIssue, hash, InvalidData, NeedsLogin } from '../apps/host/src/main/drive'
import { WorkspaceReplica } from '../apps/host/src/main/workspaceCloud'
import { readLegacyCloud } from '../apps/host/src/main/workspaceLegacy'
import { Replica } from '../apps/host/src/main/replica'
import { TodoService } from '../plugins/todo/src/main/service'
import { planColumn } from '../plugins/todo/src/contracts/planMoves'
import { todoScope } from '../plugins/todo/src/main/cloud'
import { scratch } from './support'
import { SymptomStore } from '../plugins/todo/src/symptoms/main'
import dietExample from '../contract/drive/diet.json'
import { DietGuideStore } from '../plugins/todo/src/diet/main'
import { MealStore } from '../plugins/todo/src/meals/main'
import { Storage } from '../plugins/todo/src/main/storage'

vi.mock('../apps/host/src/main/google', () => ({
  authorize: async () => ({ refreshToken: 'synthetic-new' }),
  refreshToken: async () => ({ access_token: 'synthetic' }),
}))

import { privateDrive } from './fixtures/privateDrive'
import { invoke as invokeDot } from './fixtures/dotCli'
const classpath = process.env.TOOLBOX_INTEROP_CLASSPATH
async function mockDrive() {
  const records: { id: string; name: string; bytes: Buffer }[] = []
  const requests: string[] = []
  const status: number[] = []
  const space = privateDrive(records)
  const dispatch = async (url: URL, method: string, body: Buffer, ifMatch?: string | null) => {
    requests.push(url.pathname)
    if (status.length) return new Response(null, {status: status.shift()!})
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'test-device'}})
    return space.send(url, method, body, ifMatch)
  }
  if (!process.env.TOOLBOX_INTEROP_MOBILE || classpath) {
    const controller = new AbortController()
    const drive = new Drive(async () => 'synthetic', controller.signal, async (input, init) => {
      return dispatch(new URL(String(input)),init?.method ?? 'GET',Buffer.from((init?.body as Uint8Array) ?? []),new Headers(init?.headers).get('If-Match'))
    })
    const owner = await drive.identify()
    return { ...space, drive, owner, controller, dispatch, target: classpath ? 'fixture-pipe' : '', records, requests, status, close() { controller.abort() } }
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost')
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const result = await dispatch(url,req.method!,Buffer.concat(chunks),req.headers['if-match'])
    res.writeHead(result.status,Object.fromEntries(result.headers)).end(Buffer.from(await result.arrayBuffer()))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('listen')
  const target = 'http://127.0.0.1:' + address.port
  const controller = new AbortController()
  const drive = new Drive(async () => 'synthetic', controller.signal, (url, init) => fetch(String(url).replace('https://www.googleapis.com', target).replace('https://sheets.googleapis.com',target), init))
  const owner = await drive.identify()
  return { ...space, drive, owner, controller, dispatch, target, records, requests, status,
    close() { controller.abort(); server.closeAllConnections(); server.close() } }
}
async function windows(root: string) {
  const service = new TodoService({ dataDir: root, secrets: { get: async () => undefined }, window: {},
    notify: vi.fn(), emit: vi.fn(), registerHotkey: vi.fn() } as unknown as PluginHostContext, Date.now, 'UTC')
  await service.start()
  return { service, todo: new Replica(join(root, 'cloud'), todoScope('todo', service)),
    habits: new Replica(join(root, 'cloud'), todoScope('habits', service)) }
}

it('merges all three groups without reading root metadata or recreating an existing Android folder', async () => {
  const records: Parameters<typeof privateDrive>[0] = []
  const server = privateDrive(records)
  const device = await windows(await scratch())
  const ctx = { dataDir: await scratch(), emit: vi.fn(), cloud: { edited: vi.fn(), active: () => true } } as unknown as PluginHostContext
  const store = new MealStore(ctx, ctx.dataDir)
  await store.start()
  const scope = store.adapter()
  const details = vi.spyOn(scope, 'details')
  const account = await scratch()
  const mealReplica = new Replica(join(account,'v2'),scope)
  let delayed = true
  const drive = new Drive(async () => 'synthetic', new AbortController().signal, async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'device'}})
    expect(url.searchParams.get('spaces')).not.toBe('appDataFolder')
    expect(url.pathname).not.toMatch(/files\/root$/)
    const res = await server.send(url,init?.method ?? 'GET',Buffer.from((init?.body as Uint8Array) ?? []),new Headers(init?.headers).get('If-Match'))
    if (init?.method !== 'GET' || !url.searchParams.has('q')) return res
    const data = await res.json()
    for (const f of data.files) if (f.name === 'Toolbox') {
      if (delayed) { delayed = false; return Response.json({files:[]}) }
      delete f.parents
    }
    return Response.json(data)
  })
  try {
    await drive.identify()
    const root = await drive.directory({files:{}})
    await mealReplica.run(drive)
    await device.todo.run(drive)
    await device.habits.run(drive)
    for (const replica of [mealReplica,device.todo,device.habits]) {
      expect((await replica.status()).success).toBeGreaterThan(0)
      await replica.run(drive)
    }
    expect(details).toHaveBeenCalledTimes(1)
    expect(server.catalog.filter(f=>f.name==='Toolbox').map(f=>f.id)).toEqual([root])
    expect(server.catalog.filter(f=>f.name==='_系统')).toHaveLength(1)
    expect(records.map(r => JSON.parse(r.bytes.toString()).scope).sort()).toEqual(['habits', 'meals', 'todo'])
    server.catalog.find(f=>f.id===root)!.parents = ['moved']
    await expect(drive.directory({files:{}})).rejects.toThrow('根目录')
  } finally { await device.service.stop() }
})

it('distinguishes quota, authorization and concurrent detail updates without exposing provider messages', async () => {
  for (const [status,reason,expected] of [[403,'storageQuotaExceeded','空间不足'],[403,'forbidden','授权'],[412,'conditionNotMet','发生变化']] as const) {
    const drive = new Drive(async () => 'synthetic', new AbortController().signal,
      async () => Response.json({error:{message:'private',errors:[{reason}]}},{status}))
    const error = await drive.identify().catch(e=>e)
    expect(error).toBeInstanceOf(DriveIssue)
    expect(error.message).toContain(expected)
    expect(error.message).not.toContain('private')
  }
})

async function detailUpdate(overrides: Record<string, unknown> = {}, concurrentEdit = false) {
  const server = privateDrive([])
  const index = { files: {} }
  const requests: string[] = []
  const drive = new Drive(async () => 'synthetic', new AbortController().signal, async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET'
    if (url.pathname.endsWith('/about')) return Response.json({ user: { permissionId: 'device' } })
    if (!url.searchParams.has('q')) requests.push(method + ' ' + url.pathname + (url.searchParams.has('alt') ? '?alt=media' : ''))
    if (method === 'PUT' && concurrentEdit) {
      const file = server.catalog.find(f => f.appProperties.tb === 'todo.current')!
      file.bytes = Buffer.from('外部编辑')
      file.sha256Checksum = hash(file.bytes)
    }
    const result = await server.send(url, method, Buffer.from((init?.body as Uint8Array) ?? []), new Headers(init?.headers).get('If-Match'))
    if (!url.pathname.startsWith('/drive/v2/files/')) return result
    expect(url.searchParams.get('fields')).toContain('etag')
    expect(result.headers.has('etag')).toBe(false)
    return Response.json({ ...await result.json(), ...overrides })
  })
  await drive.identify()
  const write = (text: string) => drive.detail(index, ['待办'], 'todo.current', '当前任务', text)
  await write('原内容')
  const file = server.catalog.find(f => f.appProperties.tb === 'todo.current')!
  requests.length = 0
  return { file, requests, update: () => write('新内容') }
}

it('updates an existing detail using the v2 JSON ETag without an HTTP ETag and verifies it via v3', async () => {
  const { file, requests, update } = await detailUpdate()
  await update()
  expect(requests).toEqual([`GET /drive/v2/files/${file.id}`, `PUT /upload/drive/v2/files/${file.id}`, `GET /drive/v3/files/${file.id}?alt=media`])
  expect(file.bytes.toString()).toBe('新内容')
  requests.length = 0
  await update()
  expect(requests).toEqual([])
})

it.each([
  { etag: undefined }, { etag: 'W/"weak"' }, { etag: '*' }, { etag: '"one", "two"' },
  { shared: true }, { sha256Checksum: hash('changed') }, { properties: [] },
])('refuses to overwrite when the v2 detail metadata is unsafe (%j)', async overrides => {
  const { file, requests, update } = await detailUpdate(overrides)
  await expect(update()).rejects.toThrow()
  expect(requests).toEqual([`GET /drive/v2/files/${file.id}`])
  expect(file.bytes.toString()).toBe('原内容')
})

it('keeps a concurrent edit and never retries a rejected conditional PUT unconditionally', async () => {
  const { file, requests, update } = await detailUpdate({}, true)
  await expect(update()).rejects.toThrow('发生变化')
  expect(requests).toEqual([`GET /drive/v2/files/${file.id}`, `PUT /upload/drive/v2/files/${file.id}`])
  expect(file.bytes.toString()).toBe('外部编辑')
})

it('merges concurrent heads, retains disabled scopes and restores over later clocks', async () => {
  const cloud = await mockDrive()
  const a = await windows(await scratch()), b = await windows(await scratch())
  try {
    await a.service.rpc.saveTodo({ text: '甲' })
    await b.service.rpc.saveTodo({ text: '乙' })
    await a.service.rpc.saveHabit({ name: '私人习惯' })
    await Promise.all([a.todo.run(cloud.drive), b.todo.run(cloud.drive)])
    await a.todo.run(cloud.drive)
    await b.todo.run(cloud.drive)
    expect(a.service.snapshot().docs.todos.todos).toEqual(b.service.snapshot().docs.todos.todos)
    expect(a.service.snapshot().docs.todos.todos).toHaveLength(2)
    expect(cloud.records.every(r => !r.bytes.includes('私人习惯') && !r.bytes.includes('"habits"'))).toBe(true)
    const stable = cloud.records.length
    await b.todo.run(cloud.drive)
    expect(cloud.records.length).toBe(stable)
    const version = (await a.todo.status()).history[0]!
    await b.service.rpc.saveTodo({ text: '撤销这条' })
    await b.todo.run(cloud.drive)
    await a.todo.run(cloud.drive, version.digest)
    await b.todo.run(cloud.drive)
    expect(b.service.snapshot().docs.todos.todos).toHaveLength(2)
    expect(a.service.snapshot().docs.todos.habits[0]?.name).toBe('私人习惯')
  } finally { cloud.close(); await a.service.stop(); await b.service.stop() }
})

it('retains cursor on bad hashes, retries transient requests, rejects identity drift and abort', async () => {
  const cloud = await mockDrive(), root = await scratch(), a = await windows(root)
  try {
    cloud.status.push(401, 429, 503)
    await a.todo.run(cloud.drive)
    const file = join(root, 'cloud', 'todo.json'), before = await readFile(file, 'utf8')
    cloud.records.push({ id: '2', name: 'Toolbox-v1-todo-r-' + '0'.repeat(64), bytes: Buffer.from('broken') })
    await expect(a.todo.run(cloud.drive)).rejects.toBeInstanceOf(InvalidData)
    expect(await readFile(file, 'utf8')).toBe(before)
    await expect(cloud.drive.identify('other')).rejects.toBeInstanceOf(NeedsLogin)
    cloud.controller.abort()
    await expect(a.todo.run(cloud.drive)).rejects.toThrow()
  } finally { cloud.close(); await a.service.stop() }
}, 15000)

it('imports the shared Drive samples and preserves unknown fields through an edit', async () => {
  const cloud = await mockDrive(), a = await windows(await scratch())
  try {
    for (const scope of ['todo', 'habits']) {
      const bytes = await readFile('contract/drive/' + scope + '.json')
      cloud.records.push({ bytes, name: 'Toolbox-v1-' + scope + '-r-' + hash(bytes), id: String(cloud.records.length + 1) })
    }
    await a.todo.run(cloud.drive)
    expect(a.service.snapshot().docs.todos.habits).toEqual([])
    await a.habits.run(cloud.drive)
    expect(a.service.snapshot().docs.todos.habits[0]?.name).toBe('早读')
    expect(a.service.snapshot().docs.journals.reflectionReminderTime).toBe('20:15')
    await a.service.rpc.saveTodo({ text: '本机新增' })
    await a.todo.run(cloud.drive)
    const last = JSON.parse(cloud.records.at(-1)!.bytes.toString())
    expect(last.data.todos.todos.find((t: {id:string}) => t.id === 't1').extensionV1).toBe('保留')
    expect(last.data.todos).not.toHaveProperty('habits')
  } finally { cloud.close(); await a.service.stop() }
})

it('starts disconnected, rolls back a failed credential replacement and isolates the next account', async () => {
  const root = await scratch(), desktop = await windows(await scratch())
  let owner = 'A', refuse = false
  const vault = new Map<string, string>()
  const secure: SecretAccess = {
    get: async k => vault.get(k), set: async (k, v) => { if (refuse) throw Error('unavailable'); vault.set(k, v) },
    delete: async k => { vault.delete(k) },
  }
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const u = new URL(url)
    requests.push(u.pathname)
    if (u.pathname.endsWith('/about')) return Response.json({ user: { permissionId: owner } })
    if (u.pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: '1' })
    throw Error('unexpected Drive operation')
  })
  const controller = new Cloud(root, secure, () => [todoScope('todo', desktop.service), todoScope('habits', desktop.service)],
    () => {}, () => {}, async () => { throw Error('no live authorization') })
  try {
    await controller.load()
    await controller.start()
    expect(controller.view.connected).toBe(false)
    expect(controller.active('habits')).toBe(false)
    await controller.sync()
    expect(requests).toEqual([])
    const settings = join(root, 'settings.json'), before = JSON.stringify({enabled:[]})
    expect(before).not.toContain('synthetic')
    refuse = true
    await controller.command('login')
    expect(await readFile(settings, 'utf8')).toEqual(before)
    expect(controller.active('habits')).toBe(false)
    refuse = false
    await controller.command('login')
    expect(controller.view.consent).toBe(true)
    expect(controller.active('habits')).toBe(false)
    expect(controller.active('todo')).toBe(false)
    expect(vault.get('google')).toContain('synthetic-new')
    owner = 'B'
    await controller.command('login')
    expect(controller.view.switching).toBe(true)
    expect(controller.view.accountTag).toBe(hash(owner).slice(0, 10))
    expect(controller.view.rows.every(r => !r.enabled && !r.history.length)).toBe(true)
    expect(JSON.stringify(controller.view)).not.toContain('synthetic')
    requests.length = 0
    await controller.sync()
    expect(requests).toHaveLength(0)
  } finally { controller.stop(); vi.unstubAllGlobals(); await desktop.service.stop() }
})

it('keeps both projections recoverable when materialization fails and refuses a damaged backup before restore', async () => {
  const cloud = await mockDrive(), root = await scratch(), local = await windows(await scratch())
  const other = await windows(await scratch())
  const scope = todoScope('todo', local.service)
  const apply = scope.apply
  scope.apply = async (...args) => { await apply(...args); throw Error('interrupted') }
  const replica = new Replica(root, scope)
  try {
    await other.service.rpc.saveTodo({ text: '远端新增' })
    await other.todo.run(cloud.drive)
    await expect(replica.run(cloud.drive)).rejects.toThrow('interrupted')
    const { history, success } = await replica.status()
    expect(success).toBeUndefined()
    expect(history.length).toBeGreaterThanOrEqual(2)
    scope.apply = apply
    await replica.run(cloud.drive)
    expect(local.service.snapshot().docs.todos.todos[0]?.text).toBe('远端新增')
    const count = cloud.records.length
    await writeFile(join(root, 'todo-versions.json'), '[{"json":"{}","digest":"bad"}]')
    await expect(replica.run(cloud.drive, history.at(-1)!.digest)).rejects.toThrow()
    expect(cloud.records).toHaveLength(count)
    expect(local.service.snapshot().docs.todos.todos[0]?.text).toBe('远端新增')
  } finally { cloud.close(); await other.service.stop(); await local.service.stop() }
})

it('stops exporting offline and resumes only missing documents without replaying business writes', async () => {
  const cloud = await mockDrive(), local = await windows(await scratch())
  try {
    await local.todo.run(cloud.drive, undefined, true)
    const uploads = cloud.records.length
    const detail = vi.spyOn(cloud.drive, 'detail').mockResolvedValueOnce().mockRejectedValueOnce(new TypeError('fetch failed'))
    await local.todo.exportDetails(cloud.drive)
    expect(detail).toHaveBeenCalledTimes(2)
    expect((await local.todo.status()).detailPending).toBe(true)
    const done = detail.mock.calls[0]![2], retry = detail.mock.calls[1]![2]
    detail.mockClear()
    await local.todo.run(cloud.drive)
    const keys = detail.mock.calls.map(call => call[2])
    expect(keys).not.toContain(done)
    expect(keys).toContain(retry)
    expect(keys.length).toBeGreaterThan(1)
    expect((await local.todo.status()).detailPending).toBe(false)
    expect(cloud.records).toHaveLength(uploads)
  } finally { cloud.close(); await local.service.stop() }
})

it('blocks unsafe roots but commits core data independently of externally edited details',async()=>{
  const cloud=await mockDrive(),root=await scratch(),a=await windows(root)
  try {
    await a.todo.run(cloud.drive)
    const checkpoint=join(root,'cloud','todo.json')
    const original=await readFile(checkpoint,'utf8')
    const folder=cloud.catalog.find(f=>f.name==='Toolbox')!
    folder.shared=true
    await expect(a.todo.run(cloud.drive)).rejects.toThrow()
    folder.shared=false
    cloud.catalog.push({...folder,id:'other'})
    await expect(a.todo.run(cloud.drive)).rejects.toThrow()
    cloud.catalog.pop()
    const edited=cloud.catalog.find(f=>f.appProperties.tb==='todo.current')!
    edited.sha256Checksum=hash('user edit')
    await a.service.rpc.saveTodo({text:'保留手改'})
    const previous = edited.sha256Checksum
    await a.todo.run(cloud.drive)
    expect(await readFile(checkpoint,'utf8')).not.toBe(original)
    expect((await a.todo.status()).detailPending).toBe(true)
    expect(edited.sha256Checksum).toBe(hash('user edit'))
    const uploads = cloud.records.length
    edited.sha256Checksum = hash(edited.bytes)
    await a.todo.run(cloud.drive)
    expect((await a.todo.status()).detailPending).toBe(false)
    expect(cloud.records).toHaveLength(uploads)
    expect(edited.sha256Checksum).not.toBe(previous)
  } finally {cloud.close();await a.service.stop()}
})
it('exports one effective event after duplicate sync and retains the revocation and cleared habit day',async()=>{
  const cloud=await mockDrive(),a=await windows(await scratch())
  try {
    const api=a.service.rpc
    await api.saveTodo({text:'记录'})
    await api.saveHabit({name:'早读'})
    const records=a.service.snapshot().docs.todos
    const id=records.todos[0]!.id, habit=records.habits[0]!.id
    const day=new Date().toISOString().slice(0,10)
    await api.toggleTodo({id,done:true});await api.checkHabit({id:habit,day})
    const sync=async()=>{await a.todo.run(cloud.drive);await a.habits.run(cloud.drive)}
    const rows=(key:string)=>cloud.catalog.find(f=>f.appProperties.tb===key)!.bytes.toString().trim().split('\n').slice(1).map(row=>JSON.parse(row))
    await sync();await sync()
    expect(rows('todo.events').filter(e=>!e.revokedAt)).toHaveLength(1)
    expect(rows('habit.days').filter(e=>e.done)).toHaveLength(1)
    await api.toggleTodo({id,done:false});await api.checkHabit({id:habit,day})
    await sync();await sync()
    expect(rows('todo.events')).toHaveLength(1)
    expect(rows('todo.events').filter(e=>!e.revokedAt)).toHaveLength(0)
    expect(rows('habit.days')).toMatchObject([{day,done:false}])
  } finally {cloud.close();await a.service.stop()}
},20000)
it('exchanges photos, metadata and offline meal changes through the same Drive without duplicating the original', async () => {
  const server = await mockDrive()
  const device = async () => {
    const ctx = { dataDir: await scratch(), emit: vi.fn(), cloud: { edited: vi.fn(), active: () => true } } as unknown as PluginHostContext
    const store = new MealStore(ctx, ctx.dataDir)
    await store.start()
    const replica = new Replica(join(ctx.dataDir, 'checkpoints'), store.adapter())
    return {
      sync: () => replica.run(server.drive),
      store,
    }
  }
  try {
    const a = await device(), b = await device()
    const jpeg = Buffer.from([255,216,1,255,217]).toString('base64')
    await a.store.save({mealType:'lunch',capturedAt:Date.now(),note:'记录',jpeg})
    await a.sync()
    const photo = server.records.find(r => r.name.startsWith('Toolbox-v1-meals-b-'))!
    const folder = server.catalog.find(f => f.name === '照片')!
    expect(photo).toMatchObject({parent:folder.id,mimeType:'image/jpeg'})
    await b.sync()
    const [row] = await b.store.list() as { id: string; updatedAt: number; hash: string }[]
    expect(await b.store.photo(row!.hash)).toBe(jpeg)
    await b.store.save({id:row!.id,updatedAt:row!.updatedAt,mealType:'lunch',note:'修改'})
    await b.sync()
    await a.sync()
    expect(await a.store.list()).toMatchObject([{note:'修改'}])
    expect(server.records.filter(r=>r.name.startsWith('Toolbox-v1-meals-b-'))).toHaveLength(1)
  } finally {server.close()}
})
it('preserves diet associations, personal edits, checks and tombstones through paginated replica replay', async () => {
  const cloud = await mockDrive()
  async function device() {
    const root = await scratch()
    const store = new DietGuideStore({ emit: vi.fn() } as unknown as PluginHostContext, root)
    await store.start()
    const scope = store.adapter(), replica = new Replica(join(root, 'cloud'),scope)
    return { store, scope, sync: () => replica.run(cloud.drive) }
  }
  const a = await device(), b = await device()
  try {
    const exchange = process.env.TOOLBOX_DIET_EXCHANGE
    const example = exchange ? JSON.parse(await readFile(join(exchange, 'mobile-export.json'),'utf8')) : dietExample
    await a.scope.apply(await a.scope.snapshot(), example, () => {})
    await a.sync(); await b.sync()
    expect(await b.scope.snapshot()).toEqual(example)
    const left = await a.store.get(), right = await b.store.get()
    await a.store.saveRecipe({...left.recipes[0], note: '端 A 修改'})
    await b.store.deleteItem(right.items.find(it => it.id === 's1'))
    await b.store.saveItem({...right.items.find(it => it.id === 'i2'), pinned:false, safety:'avoid'})
    await b.sync(); await a.sync(); await b.sync()
    const merged = await b.scope.snapshot()
    expect(merged).toEqual(await a.scope.snapshot())
    expect(merged).toMatchObject({checks:example.checks, manuals:example.manuals, notices:example.notices,
      recipes:[{note:'端 A 修改',extra:example.recipes[0].extra}]})
    expect((await a.store.get()).items.map(i => i.id)).not.toContain('s1')
    expect((await a.store.get()).items.find(i => i.id === 'i2')).toMatchObject({safety:'avoid',pinned:false})
    await a.sync()
    expect(await a.scope.snapshot()).toEqual(merged)
  } finally { await Promise.all([a.store.stop(),b.store.stop()]); cloud.close() }
})

const mobile = process.env.TOOLBOX_INTEROP_MOBILE
// Opt-in direct JUnit execution. Stream synthetic requests through the same
// fixture as loopback HTTP, without opening a listener or forwarding credentials.
async function androidPipe(argfile: string, cwd: string, env: NodeJS.ProcessEnv,
  dispatch: Awaited<ReturnType<typeof mockDrive>>['dispatch']) {
  const child = spawn('java', ['@' + argfile, 'org.junit.runner.JUnitCore', 'com.self.toolbox.DriveInteropTest'],
    { cwd: join(cwd, 'app'), env, windowsHide: true, timeout: 100_000 })
  let log = '', count = 0
  const done = once(child, 'close').then(([code]) => code, e => { log += String(e); return -1 })
  child.stderr.on('data', chunk => { log += chunk })
  child.stdin.on('error', e => { log += e.message })
  const prefix = 'DRIVE_REQUEST '
  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      if (!line.startsWith(prefix)) { log += line + '\n'; continue }
      const packet = JSON.parse(line.slice(prefix.length))
      const result = await dispatch(new URL(packet.path, 'http://localhost'), packet.method,
        Buffer.from(packet.body, 'base64'), packet.ifMatch)
      const body = Buffer.from(await result.arrayBuffer()).toString('base64')
      child.stdin.write(JSON.stringify({status: result.status, body}) + '\n')
      count++
    }
    const code = await done
    expect(code, log).toBe(0)
    expect(count, log).toBeGreaterThan(0)
  } finally {
    if (child.exitCode == null) child.kill()
  }
}
it.runIf(mobile)('round trips desktop and Android production replicas through the same paginated Drive', async () => {
  const cloud = await mockDrive(), root = await scratch()
  let a = await windows(join(root, 'desktop'))
  const android = async (step: string) => {
    const args = ['--offline', '--max-workers=4', ':app:testDebugUnitTest', '--tests', '*DriveInteropTest', '--rerun']
    const options = { cwd: resolve(mobile!), windowsHide: true, env: { ...process.env, TOOLBOX_TEST_DRIVE: cloud.target,
      TOOLBOX_TEST_STEP: step, TOOLBOX_TEST_PROFILE: join(root, 'phone') }, maxBuffer: 2 ** 24 }
    if (classpath) await androidPipe(classpath, options.cwd, options.env, cloud.dispatch)
    else {
      const result = process.platform === 'win32' ? await promisify(execFile)('cmd.exe', ['/d','/c','gradlew.bat', ...args], options)
        : await promisify(execFile)('./gradlew', args, options)
      expect(result.stdout).toContain('BUILD SUCCESSFUL')
    }
    console.log('Android ' + step + ' passed, immutable files = ' + cloud.records.length)
  }
  try {
    await a.service.rpc.savePlan({ title: '跨端规划', stage: 'next', planGroup: 'personal' })
    const rootTheme = await a.service.rpc.savePlan({ title: '联合测试' })
    const sub = await a.service.rpc.savePlan({ title: '跨栏主题', parentId: rootTheme.id })
    const future = await a.service.rpc.savePlan({ title: '未来目标', themeStage: 'later' })
    const leaf = await a.service.rpc.savePlan({ title: '桌面节点', stage: 'now', parentId: sub.id })
    expect(await a.service.rpc.movePlan({
      id: sub.id, from: 'now', to: 'later', group: 'company', keepPath: true,
    })).toMatchObject({ count: 1 })
    await a.service.rpc.saveTodo({ text: '桌面发起', hideable: true, rewardPoints: 8, strongAlert: true,
      reminder: { date: '2031-01-02', time: '08:30', timeZone: 'UTC' } })
    await a.service.rpc.saveHabit({ name: '晨读' })
    const shared = await a.service.rpc.saveThought({ title: '共同主题', content: '原稿', firstIdea: '旧想法' })
    // Use the same local client as Dot. Only the isolated profile talks to the simulated Drive.
    await a.service.configure({ dotEnabled: true, dotDriveEnabled: true })
    const dot = (input: object) => invokeDot(join(root, 'desktop'), JSON.stringify(input))
    const add = { action: 'todo_add', requestId: 'return-book', text: '归还借书', date: '2031-01-05', time: '09:00' }
    const task = await dot(add)
    expect(task).toMatchObject({ ok: true, id: expect.any(String) })
    expect(await dot({ action: 'thought_create', requestId: 'book-note', title: '图书馆计划',
      content: '还完再借', todoId: task.id })).toMatchObject({ ok: true })
    expect(await dot({ action: 'reflection_add', requestId: 'book-review', content: '每天读两页就好' }))
      .toMatchObject({ ok: true })
    await a.todo.run(cloud.drive)
    await a.habits.run(cloud.drive)
    // Close the desktop service and its local bridge before Dot edits the native
    // document. Android must process it independently, including duplicate lines.
    await a.service.stop()
    const dotFile = (key: string) => {
      const files = cloud.catalog.filter(file => file.appProperties.tb === key)
      expect(files).toHaveLength(1)
      return files[0]!
    }
    const inbox = dotFile('dot.inbox.v1')
    const dotFolder = cloud.catalog.find(file => file.name === 'Dot')!
    expect(dotFolder.parents).toEqual([cloud.catalog.find(file => file.name === 'Toolbox')!.id])
    expect(inbox).toMatchObject({ name: 'Toolbox Dot 收件箱', mimeType: 'application/vnd.google-apps.document',
      parents: [dotFolder.id] })
    const cloudTask = { action: 'todo_add', requestId: 'cloud-task', text: '预约自习室', date: '2031-01-06', time: '10:15' }
    const lines = [
      cloudTask, cloudTask,
      { action: 'thought_create', requestId: 'cloud-note', title: '读书安排', content: '每次读一章', todoId: 'dot-task:cloud-task' },
      { action: 'plan_create', requestId: 'cloud-plan', title: '读完一本书', summary: '每周去一次图书馆', links: ['dot-task:cloud-task'] },
      { action: 'reflection_add', requestId: 'cloud-review', content: '周末留出阅读时间' },
      { action: 'todo_add', requestId: 'cloud-invalid', text: '无效日期', date: '2031-02-30' },
    ].map(input => JSON.stringify(input))
    inbox.bytes = Buffer.from(lines.join('\n') + '\n')
    const receipts = (scope: 'todo' | 'habits' | 'meals') => {
      const file = dotFile('dot.receipts.' + scope)
      expect(file).toMatchObject({ name: 'Toolbox Dot 回执-' + scope + '.txt', parents: [dotFolder.id] })
      return file.bytes.toString().trim().split('\n').map(line => JSON.parse(line))
    }
    const phoneReceipts = [
      { requestId: 'cloud-invalid', action: 'todo_add', status: 'rejected', code: 'invalid' },
      { requestId: 'cloud-note', action: 'thought_create', status: 'applied', id: 'dot-topic:cloud-note',
        ideaId: 'dot:cloud-note:dot-task%3Acloud-task' },
      { requestId: 'cloud-plan', action: 'plan_create', status: 'applied', id: 'dot-plan:cloud-plan' },
      { requestId: 'cloud-task', action: 'todo_add', status: 'applied', id: 'dot-task:cloud-task' },
    ]
    const reviewReceipts = [
      { requestId: 'cloud-review', action: 'reflection_add', status: 'applied', id: 'dot:cloud-review' },
    ]
    const symptoms = new SymptomStore({ emit: vi.fn() } as unknown as PluginHostContext, join(root, 'symptoms'))
    await symptoms.start()
    const replica = new Replica(join(root, 'cloud'), symptoms.adapter())
    const create = (note: string) => symptoms.edit({ id: crypto.randomUUID(), labels: ['腹胀'], note,
      severity: '轻', occurredAt: '2026-10-09T23:59', updatedAt: 0 })
    const first = await create('desk A')
    await create('desk B')
    await replica.run(cloud.drive)
    // Use the same paginated private Drive and the production v2 implementations.
    const notes = new WorkspaceReplica('notes'), tasks = new WorkspaceReplica('todos')
    const path = (scope:string) => join(root,'workspace',scope)
    const image = 'data:image/png;base64,aGVsbG8='
    const html = '<p>桌面初稿</p><img src="' + image + '">'
    const meta = {created:1,updated:1,deleted:false,order:1,clock:{}}
    const note = {...meta,id:'draft',title:'图文',folder:null,html,history:[],attachments:[]}
    const checkItem = {...meta,id:'checkItem',text:'跨端验证',done:false}
    for (const [transport, scope, payload] of [
      [notes, 'notes', {folders:[],notes:[note]}],
      [tasks, 'todos', {todos:[checkItem]}],
    ] as const) {
      expect(await transport.transfer(cloud.drive,path(scope),'pull',null)).toEqual([])
      await transport.transfer(cloud.drive,path(scope),'push',{schema:2,scope,...payload})
    }
    await android('edit')
    expect(await notes.transfer(cloud.drive,path('notes'),'pull',null)).toEqual([
      {schema:2,scope:'notes',folders:[],notes:[{...note,title:'手机改稿',updated:2}]},
    ])
    expect(await tasks.transfer(cloud.drive,path('todos'),'pull',null)).toEqual([
      {schema:2,scope:'todos',todos:[{...checkItem,done:true,updated:2}]},
    ])
    expect(cloud.records.filter(row=>row.name.startsWith('Toolbox-v2-notes-b-'))).toHaveLength(1)
    expect(receipts('todo')).toEqual(phoneReceipts)
    expect(receipts('habits')).toEqual(reviewReceipts)
    // Offline phone moved this item. Edit its text on desktop before reconnecting.
    a = await windows(join(root, 'desktop'))
    await a.service.rpc.savePlan({ id: leaf.id, note: '并发备注' })
    await a.service.rpc.saveThought({ id: shared.id, content: '修订稿' })
    await a.service.rpc.saveThoughtIdea({ thoughtId: shared.id, content: '电脑离线记录' })
    const privateFiles = cloud.records.filter(r => /^Toolbox-v1-meals-/.test(r.name))
    expect(privateFiles).toHaveLength(2)
    // Android exports one daily text file per meal date in the current Drive protocol.
    const mealDetails = () => cloud.catalog.filter(file => /^meal\.\d{4}-\d{2}-\d{2}$/.test(file.appProperties.tb ?? ''))
    expect(mealDetails()).toHaveLength(1)
    const daily = mealDetails()[0]!
    const dinner = JSON.parse(daily.bytes.toString().trim().split('\n')[1]!)
    expect(dinner).toMatchObject({
      note: '换机晚餐', hash: hash(privateFiles.find(file => file.name.startsWith('Toolbox-v1-meals-b-'))!.bytes),
    })
    const result = { action: 'meal_analysis', requestId: 'dinner-test', id: dinner.id, expected: dinner.updatedAt,
      hash: dinner.hash, summary: '晚餐示例', foods: ['米饭'], riskLevel: 'unknown', siboNotes: '配料不确定' }
    lines.push(JSON.stringify(result), JSON.stringify(result))
    inbox.bytes = Buffer.from(lines.join('\n') + '\n')
    await android('reconnect')
    const dinnerReceipt = { action: 'meal_analysis', requestId: result.requestId, status: 'applied', id: dinner.id }
    expect(receipts('meals')).toEqual([dinnerReceipt])
    expect(receipts('todo')).toEqual(phoneReceipts)
    expect(receipts('habits')).toEqual(reviewReceipts)
    await replica.run(cloud.drive)
    const active = await symptoms.list()
    expect(active).toHaveLength(2)
    expect(active.find(r => r.id === first.id)).toMatchObject({
      occurredAt: first.occurredAt, createdAt: first.createdAt, note: 'phone edit',
    })
    await symptoms.edit(active.find(r => r.id === first.id), true)
    await symptoms.edit({ ...active.find(r => r.id !== first.id), occurredAt: '2026-10-11T07:30' })
    await replica.run(cloud.drive)
    expect(cloud.catalog.some(row => row.bytes.toString().includes('phone edit'))).toBe(false)
    expect(mealDetails().map(file => file.id)).toEqual([daily.id])
    cloud.requests.length = 0
    await a.service.stop()
    a = await windows(join(root, 'desktop'))
    // Use the same preconditions Dot would read from the phone's detail files.
    const exported = (name: string, id: string) => dotFile(name).bytes.toString().trim().split('\n').slice(1)
      .map(line => JSON.parse(line)).find(row => row.id === id)
    lines.push(JSON.stringify({ action: 'thought_update', requestId: 'cloud-brief', id: 'dot-topic:cloud-note',
      expected: exported('todo.ideas', 'dot-topic:cloud-note').readingVersion, summary: '读完再写', detail: '每次读一章' }))
    lines.push(JSON.stringify({ action: 'plan_update', requestId: 'cloud-goal', id: 'dot-plan:cloud-plan',
      expected: exported('todo.plans', 'dot-plan:cloud-plan').readingVersion, summary: '本周读两章', next: '借书' }))
    lines.push(JSON.stringify({ action: 'thought_append', requestId: 'cloud-extra',
      id: 'dot-topic:cloud-note', content: '记下读后感' }))
    inbox.bytes = Buffer.from(lines.join('\n') + '\n')
    await a.todo.run(cloud.drive)
    await a.habits.run(cloud.drive)
    const docs = a.service.snapshot().docs
    const mergedReceipts = [
      { requestId: 'cloud-brief', action: 'thought_update', status: 'applied', id: 'dot-topic:cloud-note' },
      { requestId: 'cloud-extra', action: 'thought_append', status: 'applied', id: 'dot-topic:cloud-note', ideaId: 'dot:cloud-extra' },
      { requestId: 'cloud-goal', action: 'plan_update', status: 'applied', id: 'dot-plan:cloud-plan' },
      ...phoneReceipts,
    ]
    expect(receipts('todo')).toEqual(mergedReceipts)
    expect(receipts('habits')).toEqual(reviewReceipts)
    expect(docs.todos.todos.filter(t => t.text === cloudTask.text)).toMatchObject([
      { id: 'dot-task:cloud-task', reminder: { date: cloudTask.date, time: cloudTask.time } },
    ])
    expect(docs.todos.todos.some(t => t.text === '无效日期')).toBe(false)
    const topic = docs.thoughts.thoughts.find(t => t.id === 'dot-topic:cloud-note')!
    expect(topic.ideas.map(idea => idea.content).sort()).toEqual(['每次读一章', '记下读后感'])
    expect(docs.journals.entries.filter(e => e.id === 'dot:cloud-review')).toMatchObject([{ content: '周末留出阅读时间' }])
    const plans = docs.todos.plans
    expect(await dot(add)).toMatchObject({ ok: true, id: task.id, duplicate: true })
    expect(docs.todos.todos.filter(t => t.text === add.text)).toHaveLength(1)
    expect(docs.journals.entries.filter(e => e.id.startsWith('dot:') && e.content === '每天读两页就好')).toHaveLength(1)
    expect(plans).toHaveLength(7)
    expect(plans.find(p => p.id === 'dot-plan:cloud-plan')?.readings).toMatchObject([
      { id: 'cloud-goal', next: '借书', links: ['dot-task:cloud-task'] }, { id: 'cloud-plan' }])
    expect(topic.readings?.[0]?.summary).toBe('读完再写')
    const phoneLeaf = plans.find(p => p.title === '手机节点')!
    expect(phoneLeaf).toMatchObject({ parentId: sub.id, stage: 'later' })
    expect(plans.find(p => p.id === leaf.id)).toMatchObject({ parentId: future.id, note: '并发备注', stage: 'later' })
    const later = planColumn(plans, 'later', 'company')
    expect(later.find(p => p.id === sub.id)?.parentId).toBe(future.id)
    const siblings = later.filter(p => p.parentId === future.id)
    expect(siblings.map(p => p.id)).toEqual([sub.id, leaf.id])
    expect(await a.service.rpc.movePlan({
      id: leaf.id, from: 'later', to: 'later', group: 'company', parentId: future.id, beforeId: sub.id,
    })).toBeTruthy()
    const marked = docs.todos.todos.find(t => t.text === '桌面发起')!
    expect(marked).toMatchObject({ done: true, strongAlert: true, hideable: true })
    const moved = docs.todos.plans.find(p => p.title === '跨端规划')!
    expect(moved).toMatchObject({ stage: 'now', planGroup: 'personal' })
    await a.service.rpc.quickPatchTodo({ id: marked.id, patch: { hideable: false } })
    await a.service.rpc.savePlan({ id: moved.id, planGroup: 'company' })
    expect(docs.todos.completions.filter(c=>!c.revokedAt)).toHaveLength(1)
    expect(docs.todos.habits[0]?.completedDates).toContain('2026-12-01')
    const fromPhone = docs.thoughts.thoughts.find(t => t.title === '手机发起')!
    expect(fromPhone).toBeTruthy()
    const combined = docs.thoughts.thoughts.find(t => t.id === shared.id)!
    expect(combined.content).toBe('修订稿')
    expect(combined.ideas.filter(i => !i.deletedAt).map(i => i.content).sort()).toEqual(['手机离线记录', '电脑离线记录'])
    expect(combined.ideas.find(i => i.content === '旧想法')?.deletedAt).toBeGreaterThan(0)
    await a.service.rpc.saveThought({ ...fromPhone, title: '桌面回写' })
    await a.todo.run(cloud.drive)
    // Neither a Dot summary nor a local title correction should generate a check-in.
    expect(a.service.snapshot().docs.journals.dailyCheckins).toEqual([])
    // Publish both scopes before counting writes on a no-edit pass.
    await a.habits.run(cloud.drive)
    for (const item of privateFiles) expect(cloud.requests).not.toContain('/drive/v3/files/' + item.id)
    const mealCtx = {dataDir:await scratch(),emit:vi.fn(),cloud:{edited:vi.fn(),active:()=>true}} as unknown as PluginHostContext
    const meals = new MealStore(mealCtx, mealCtx.dataDir)
    await meals.start()
    lines.push(JSON.stringify({ ...result, requestId: 'dinner-wrong', summary: '不应覆盖' }))
    inbox.bytes = Buffer.from(lines.join('\n') + '\n')
    const mealReplica=new Replica(join(root,'meals'),meals.adapter(() => true))
    await mealReplica.run(cloud.drive)
    const mealReceipts = [dinnerReceipt, { action: 'meal_analysis', requestId: 'dinner-wrong', status: 'rejected', code: 'conflict' }]
    expect(receipts('meals')).toEqual(mealReceipts)
    const phonePhoto = privateFiles.find(r => r.name.startsWith('Toolbox-v1-meals-b-'))!.bytes
    expect(await meals.list()).toMatchObject([
      {mealType:'dinner', note:'换机晚餐', hash:hash(phonePhoto), updatedAt: dinner.updatedAt,
        analysis: { summary: result.summary, foods: result.foods, confirmed: false, inputVersion: expect.stringMatching(/^[a-f0-9]{64}$/) } },
    ])
    expect(await meals.pendingIds()).toEqual([])
    expect(await meals.photo(hash(phonePhoto))).toBe(phonePhoto.toString('base64'))
    const desktopPhoto = await readFile(join(root, 'phone', 'desktop-photo.jpg'))
    expect(hash(desktopPhoto)).not.toBe(hash(phonePhoto))
    await meals.save({mealType:'lunch', capturedAt:Date.now(), note:'桌面午餐',
      jpeg:desktopPhoto.toString('base64')})
    await mealReplica.run(cloud.drive)
    const photos = cloud.records.filter(r => r.name.startsWith('Toolbox-v1-meals-b-'))
    expect(photos).toHaveLength(2)
    expect(photos.find(r => r.name === 'Toolbox-v1-meals-b-' + hash(desktopPhoto))?.bytes).toEqual(desktopPhoto)
    const writes = cloud.records.length
    await android('verify')
    const v1 = await readLegacyCloud(cloud.drive, join(root,'legacy'), ['todo','meals'])
    expect(Object.keys(v1).some(key=>key.startsWith('Toolbox-v1-todo-r-'))).toBe(true)
    expect(Object.keys(v1).some(key=>key.startsWith('Toolbox-v1-meals-r-'))).toBe(true)
    await mealReplica.run(cloud.drive)
    expect(receipts('meals')).toEqual(mealReceipts)
    await a.todo.run(cloud.drive)
    await a.habits.run(cloud.drive)
    expect(receipts('todo')).toEqual(mergedReceipts)
    expect(receipts('habits')).toEqual(reviewReceipts)
    expect(dotFile('dot.inbox.v1').bytes.toString()).toBe(lines.join('\n') + '\n')
    expect(cloud.records).toHaveLength(writes)
    if (process.env.TOOLBOX_INTEROP_REPORT) await writeFile(process.env.TOOLBOX_INTEROP_REPORT,
      JSON.stringify({ requests: cloud.requests, files: cloud.records.map(r => r.name) }, null, 2))
  } finally { cloud.close(); await a.service.stop() }
}, 360000)

it('restores an isolated symptom backup to a new Drive epoch without resurrecting stale heads', async () => {
  const cloud = await mockDrive()
  try {
    const open = async () => {
      const root = await scratch()
      const store = new SymptomStore({ emit: vi.fn() } as unknown as PluginHostContext, join(root, 'symptoms'))
      await store.start()
      return { store, replica: new Replica(join(root, 'cloud'), store.adapter()) }
    }
    const left = await open(), right = await open()
    const row = await left.store.edit({ id: crypto.randomUUID(), labels: ['腹胀'], note: 'demo',
      severity: '', occurredAt: '2026-12-10T17:41', updatedAt: 0 })
    await left.replica.run(cloud.drive)
    const version = (await left.replica.status()).history[0]!
    expect(version.detail).not.toContain('腹胀')
    await right.replica.run(cloud.drive)
    await right.store.edit(row, true)
    await right.replica.run(cloud.drive)
    await left.replica.run(cloud.drive)
    expect(await left.store.list()).toEqual([])
    await left.replica.run(cloud.drive, version.digest)
    await right.replica.run(cloud.drive)
    expect(await right.store.list()).toEqual([row])
  } finally { cloud.close() }
})
