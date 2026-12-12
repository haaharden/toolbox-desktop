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
import { Replica } from '../apps/host/src/main/replica'
import { TodoService } from '../plugins/todo/src/main/service'
import { todoScope } from '../plugins/todo/src/main/cloud'
import { scratch } from './support'
import reader from '../plugins/reader/src/main'
import meals from '../plugins/meals/src/main'
import { deliver } from '../plugins/reader/src/main/delivery'
import { png } from './fixtures/readerSamples'
import { Storage } from '../plugins/todo/src/main/storage'

vi.mock('../apps/host/src/main/google', () => ({
  authorize: async () => ({ refreshToken: 'synthetic-new' }),
  refreshToken: async () => ({ access_token: 'synthetic' }),
}))

import { privateDrive } from './fixtures/privateDrive'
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
    notify: vi.fn(), emit: vi.fn(), registerHotkey: vi.fn() } as unknown as PluginHostContext, Date.now, 'UTC', '')
  await service.start()
  return { service, todo: new Replica(join(root, 'cloud'), todoScope('todo', service)),
    habits: new Replica(join(root, 'cloud'), todoScope('habits', service)) }
}

it('merges all three groups without reading root metadata or recreating an existing Android folder', async () => {
  const records: Parameters<typeof privateDrive>[0] = []
  const server = privateDrive(records)
  const device = await windows(await scratch())
  const ctx = { dataDir: await scratch(), secrets: { get: async () => null } } as unknown as PluginHostContext
  const scope = reader.cloud!(ctx)[0]!
  const details = vi.spyOn(scope, 'details')
  const account = await scratch()
  const library = new Replica(join(account,'v2'),scope)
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
    await library.run(drive)
    await device.todo.run(drive)
    await device.habits.run(drive)
    for (const replica of [library,device.todo,device.habits]) {
      expect((await replica.status()).success).toBeGreaterThan(0)
      await replica.run(drive)
    }
    expect(details).toHaveBeenCalledTimes(1)
    expect(server.catalog.filter(f=>f.name==='Toolbox').map(f=>f.id)).toEqual([root])
    expect(server.catalog.filter(f=>f.name==='_系统')).toHaveLength(1)
    expect(records).toHaveLength(2)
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

it('refuses a missing original and damaged backup, then recovers the offline edition from verified bytes',async()=>{
  const cloud = await mockDrive(), root = await scratch()
  const ctx = {dataDir:root,secrets:{get:async()=>null}} as unknown as PluginHostContext
  const bytes = Buffer.from('离线原件'), key='b-'+hash(bytes)
  const scope=reader.cloud!(ctx)[0]!, replica=new Replica(join(root,'profile'),scope)
  try {
    await deliver(ctx,{documentId:'missing',edition:1,title:'校验',source:'',category:'文章'},'md',bytes)
    const {rm,mkdir} = await import('node:fs/promises')
    await rm(join(root,key))
    await expect(replica.run(cloud.drive)).rejects.toThrow()
    const folder=join(root,'profile','reader-backup','source')
    await mkdir(folder,{recursive:true})
    await writeFile(join(folder,key),'broken')
    await expect(replica.run(cloud.drive)).rejects.toThrow()
    expect(cloud.records).toHaveLength(0)
    expect((await replica.status()).success).toBeUndefined()
    await writeFile(join(folder,key),bytes)
    await replica.run(cloud.drive)
    expect(cloud.records[0]?.bytes).toEqual(bytes)
    expect((await replica.status()).success).toBeGreaterThan(0)
  } finally { cloud.close() }
})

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
  const ctx = { dataDir: await scratch(), secrets: secure } as unknown as PluginHostContext
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const u = new URL(url)
    requests.push(u.pathname)
    if (u.pathname.endsWith('/about')) return Response.json({ user: { permissionId: owner } })
    if (u.pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: '1' })
    if (u.pathname === '/drive/v3/files' && u.searchParams.get('q')?.includes('ToolboxReader-v1-')) return Response.json({ files: [] })
    throw Error('unexpected Drive operation')
  })
  const controller = new Cloud(root, secure, () => [todoScope('todo', desktop.service), ...reader.cloud!(ctx)],
    () => {}, () => {}, async () => { throw Error('no live authorization') })
  try {
    await controller.load()
    await controller.start()
    expect(controller.view.connected).toBe(false)
    expect(controller.active('reader')).toBe(false)
    await controller.sync()
    expect(requests).toEqual([])
    const settings = join(root, 'settings.json'), before = JSON.stringify({enabled:[]})
    expect(before).not.toContain('synthetic')
    refuse = true
    await controller.command('login')
    expect(await readFile(settings, 'utf8')).toEqual(before)
    expect(controller.active('reader')).toBe(false)
    refuse = false
    await controller.command('login')
    expect(controller.view.consent).toBe(true)
    expect(controller.active('reader')).toBe(false)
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
it('uses a private Sheet by ID and receives only after opt-in and a complete version',async()=>{
  const cloud=await mockDrive(),root=await scratch()
  const vault=new Map<string,string>()
  const ctx={dataDir:root,cloud:{owner:()=>cloud.owner,edited:vi.fn()},secrets:{get:async(k:string)=>vault.get(k),set:async(k:string,v:string)=>vault.set(k,v)}} as unknown as PluginHostContext
  try {
    const replica=new Replica(join(root,'drive'),reader.cloud!(ctx)[0]!)
    await replica.run(cloud.drive);await replica.run(cloud.drive)
    expect(cloud.sheets.size).toBe(0)
    vault.set('reader-inbox',cloud.owner)
    await replica.run(cloud.drive)
    const rows=cloud.sheets.get(vault.get('inbox-'+cloud.owner)!)!
    rows.push(['lake','1','文章','湖面','-','1','1','原文','潮位'])
    await replica.run(cloud.drive)
    expect(cloud.records).toHaveLength(0)
    rows.push(['lake','1','文章','湖面','-','0','1','完成','END'])
    await replica.run(cloud.drive);await replica.run(cloud.drive)
    expect(cloud.records).toHaveLength(2)
    expect(cloud.records[0]!.bytes.toString()).toBe('## 原文\n\n潮位')
    expect(cloud.sheets.size).toBe(1)
  } finally {cloud.close()}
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
    await meals.onActivate(ctx)
    const replica = new Replica(join(ctx.dataDir, 'checkpoints'), meals.cloud!(ctx)[0]!)
    return {
      sync: () => replica.run(server.drive),
      call: (method: string, payload?: unknown) => meals.rpc![method]!(payload, ctx),
    }
  }
  try {
    const a = await device(), b = await device()
    const jpeg = Buffer.from([255,216,1,255,217]).toString('base64')
    await a.call('save',{mealType:'lunch',capturedAt:Date.now(),note:'记录',jpeg})
    await a.sync()
    const photo = server.records.find(r => r.name.startsWith('Toolbox-v1-meals-b-'))!
    const folder = server.catalog.find(f => f.name === '照片')!
    expect(photo).toMatchObject({parent:folder.id,mimeType:'image/jpeg'})
    await b.sync()
    const [row] = await b.call('list') as { id: string; updatedAt: number; hash: string }[]
    expect(await b.call('photo',row!.hash)).toBe(jpeg)
    await b.call('save',{id:row!.id,updatedAt:row!.updatedAt,mealType:'lunch',note:'修改'})
    await b.sync()
    await a.sync()
    expect(await a.call('list')).toMatchObject([{note:'修改'}])
    expect(server.records.filter(r=>r.name.startsWith('Toolbox-v1-meals-b-'))).toHaveLength(1)
  } finally {server.close()}
})
it('does not lose a committed shelf if the optional inbox fails', async () => {
  const server = await mockDrive()
  const ctx = { dataDir: await scratch(), secrets: {get:async()=>null} } as unknown as PluginHostContext
  const adapter = reader.cloud!(ctx)[0]!
  const replica = new Replica(await scratch(),adapter)
  try {
    await replica.run(server.drive)
    adapter.receive = async () => {throw Error('inbox failed')}
    await replica.run(server.drive)
    expect(await replica.status()).toMatchObject({inboxPending:true,success:expect.any(Number)})
    adapter.receive = async () => {}
    await replica.run(server.drive)
    expect((await replica.status()).inboxPending).toBe(false)
  } finally {server.close()}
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
    const options = { cwd: resolve(mobile!), env: { ...process.env, TOOLBOX_TEST_DRIVE: cloud.target,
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
    await a.service.rpc.saveTodo({ text: '桌面发起', rewardPoints: 8 })
    await a.service.rpc.saveHabit({ name: '晨读' })
    await a.todo.run(cloud.drive)
    await a.habits.run(cloud.drive)
    const libraryRoot=await scratch()
    const ctx={dataDir:libraryRoot,secrets:{get:async()=>null}} as unknown as PluginHostContext
    const library=new Replica(join(libraryRoot,'drive'),reader.cloud!(ctx)[0]!)
    const body=Buffer.from('# 潮位\n![实测插图](data:image/png;base64,'+png+')\n~~~js\nconst tide=3\n~~~')
    await deliver(ctx,{documentId:'tide',edition:1,category:'文章',title:'潮位',source:'https://example.org/tide'},'md',body)
    await library.run(cloud.drive)
    const inbox=await cloud.drive.inbox({files:{}})
    cloud.sheets.get(inbox.id)!.push(['guide','1','文章','海岸观察','-','1','1','原文','观察潮位'],['guide','1','文章','海岸观察','-','0','1','完成','END'])
    await android('edit')
    await library.run(cloud.drive)
    const shelf=JSON.parse(await readFile(join(libraryRoot,'shelf'),'utf8'))
    expect(shelf.books[hash(body)].position.paragraph).toBe(2)
    expect(shelf.books[hash(body)].device).toBe('android-test')
    expect(cloud.catalog.filter(f=>f.name==='Toolbox')).toHaveLength(1)
    expect(cloud.catalog.filter(f=>f.name==='阅读收件')).toHaveLength(1)
    const privateFiles = cloud.records.filter(r => /^Toolbox-v1-meals-/.test(r.name))
    expect(privateFiles).toHaveLength(2)
    const pending=cloud.sheets.get(cloud.catalog.find(f=>f.name==='待分析')!.id)!
    const results=cloud.sheets.get(cloud.catalog.find(f=>f.name==='分析结果')!.id)!
    expect(pending).toHaveLength(1)
    expect(pending[0]![5]).toMatch(/^https:\/\/drive.google.com\/file\/d\//)
    const good=[...pending[0]!.slice(0,4),'已看图','样例餐','100–140g','中','合成标记','份量','按需核实','A7',String(Date.now())]
    results.push([...good.slice(0,3),'错号',...good.slice(4)], [...good.slice(0,4),'未取得图片',...good.slice(5)],good,good)
    await android('reconnect')
    expect(pending).toHaveLength(1)
    cloud.requests.length = 0
    await a.service.stop()
    a = await windows(join(root, 'desktop'))
    await a.todo.run(cloud.drive)
    await a.habits.run(cloud.drive)
    const docs = a.service.snapshot().docs
    expect(docs.todos.todos.find(t => t.text === '桌面发起')?.done).toBe(true)
    expect(docs.todos.completions.filter(c=>!c.revokedAt)).toHaveLength(1)
    expect(docs.todos.habits[0]?.completedDates).toContain('2026-12-01')
    const fromPhone = docs.thoughts.thoughts.find(t => t.title === '手机发起')!
    expect(fromPhone).toBeTruthy()
    await a.service.rpc.saveThought({ ...fromPhone, title: '桌面回写' })
    await a.todo.run(cloud.drive)
    for (const item of privateFiles) expect(cloud.requests).not.toContain('/drive/v3/files/' + item.id)
    const mealCtx = {dataDir:await scratch(),emit:vi.fn(),cloud:{edited:vi.fn(),active:()=>true}} as unknown as PluginHostContext
    await meals.onActivate(mealCtx)
    const mealReplica=new Replica(join(root,'meals'),meals.cloud!(mealCtx)[0]!)
    await mealReplica.run(cloud.drive)
    const phonePhoto = privateFiles.find(r => r.name.startsWith('Toolbox-v1-meals-b-'))!.bytes
    expect(await meals.rpc!.list!(undefined,mealCtx)).toMatchObject([
      {mealType:'dinner', note:'换机晚餐', hash:hash(phonePhoto)},
    ])
    expect(await meals.rpc!.photo!(hash(phonePhoto),mealCtx)).toBe(phonePhoto.toString('base64'))
    const desktopPhoto = await readFile(join(root, 'phone', 'desktop-photo.jpg'))
    expect(hash(desktopPhoto)).not.toBe(hash(phonePhoto))
    await meals.rpc!.save!({mealType:'lunch', capturedAt:Date.now(), note:'桌面午餐',
      jpeg:desktopPhoto.toString('base64')},mealCtx)
    await mealReplica.run(cloud.drive)
    const photos = cloud.records.filter(r => r.name.startsWith('Toolbox-v1-meals-b-'))
    expect(photos).toHaveLength(2)
    expect(photos.find(r => r.name === 'Toolbox-v1-meals-b-' + hash(desktopPhoto))?.bytes).toEqual(desktopPhoto)
    const writes = cloud.records.length
    await android('verify')
    await a.todo.run(cloud.drive)
    expect(cloud.records).toHaveLength(writes)
    if (process.env.TOOLBOX_INTEROP_REPORT) await writeFile(process.env.TOOLBOX_INTEROP_REPORT,
      JSON.stringify({ requests: cloud.requests, files: cloud.records.map(r => r.name) }, null, 2))
  } finally { cloud.close(); await a.service.stop() }
}, 360000)
