import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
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
import { deliver } from '../plugins/reader/src/main/delivery'
import { png } from './fixtures/readerSamples'
import { Storage } from '../plugins/todo/src/main/storage'

vi.mock('../apps/host/src/main/google', () => ({
  authorize: async () => ({ refreshToken: 'synthetic-new' }),
  refreshToken: async () => ({ access_token: 'synthetic' }),
}))

import { privateDrive } from './fixtures/privateDrive'
async function mockDrive() {
  const records: { id: string; name: string; bytes: Buffer }[] = []
  const requests: string[] = []
  const status: number[] = []
  const space = privateDrive(records)
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost')
    const q = url.searchParams, path = url.pathname
    requests.push(path)
    const reply = (data: unknown) => res.end(JSON.stringify(data))
    if (status.length) { res.writeHead(status.shift()!).end(); return }
    if (path.endsWith('/about')) return reply({ user: { permissionId: 'test-device' } })
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const result = await space.send(url,req.method!,Buffer.concat(chunks))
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
  return { ...space, drive, owner, controller, target, records, requests, status,
    close() { controller.abort(); server.closeAllConnections(); server.close() } }
}
async function windows(root: string) {
  const service = new TodoService({ dataDir: root, secrets: { get: async () => undefined }, window: {},
    notify: vi.fn(), emit: vi.fn(), registerHotkey: vi.fn() } as unknown as PluginHostContext, fetch, Date.now, 'UTC', '')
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
    if (url.searchParams.get('spaces') === 'appDataFolder') return Response.json({files:[]})
    expect(url.pathname).not.toMatch(/files\/root$/)
    const res = await server.send(url,init?.method ?? 'GET',Buffer.from((init?.body as Uint8Array) ?? []))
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
    await writeFile(join(account,'reader.json'), JSON.stringify({success:10,files:{}}))
    await library.run(drive,undefined,true)
    await device.todo.run(drive,undefined,true)
    await device.habits.run(drive,undefined,true)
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
    await writeFile(join(account,'reader.json'), JSON.stringify({success:10,files:{old:'b-'+hash('missing')}}))
    server.catalog.find(f=>f.id===root)!.parents = ['root']
    const fresh = new Replica(join(account,'new'),scope)
    await expect(fresh.run(drive,undefined,true)).rejects.toThrow('旧隐藏区缺少')
    expect((await fresh.status()).success).toBeUndefined()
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

it('imports the old mixed GitHub document read-only, retries 403 and excludes the unselected partition', async () => {
  const root = await scratch(), cloud = await mockDrive()
  const disk = new Storage(root)
  const { settings } = await disk.load()
  await disk.commit({ settings: { ...settings, githubSyncRepo: 'fixture/old' } })
  const ctx = { dataDir: root, cloud: { owns: () => true, edited() {}, async sync() {} }, secrets: { get: async () => 'synthetic' },
    window: {}, notify: vi.fn(), emit: vi.fn(), registerHotkey: vi.fn() } as unknown as PluginHostContext
  let denied = true
  const fetcher: typeof fetch = async (url, init) => {
    expect(init?.method || 'GET').toBe('GET')
    const path = new URL(String(url)).pathname
    if (path.endsWith('/old')) return Response.json({ private: true })
    if (denied) return Response.json({}, { status: 403 })
    if (!path.endsWith('/sync-data.json')) return Response.json({}, { status: 404 })
    const content = JSON.stringify({version: 1, todos: [{id: 'task', text: '旧源独有', updatedAt: 8}], habits: [{id: 'hidden', name: '勿传'}]})
    return Response.json({ type: 'file', encoding: 'base64', content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content), sha: 'abc' })
  }
  const service = new TodoService(ctx, fetcher, Date.now, 'UTC', '')
  try {
    await service.start()
    const replica = new Replica(join(root, 'drive'), todoScope('todo', service))
    await expect(replica.run(cloud.drive,undefined,false,true)).rejects.toThrow()
    expect((await replica.status()).success).toBeUndefined()
    expect(cloud.records.length).toBe(0)
    denied = false
    await replica.run(cloud.drive,undefined,false,true)
    expect(service.snapshot().docs.todos.todos[0]?.text).toBe('旧源独有')
    expect(cloud.records[0]!.bytes.toString()).not.toMatch(/勿传|synthetic/)
    const vault = join(root,'drive','todo-backup')
    const manifest = (await readdir(vault)).find(key=>key.startsWith('manifest-'))!
    const raw = await readFile(join(vault,manifest),'utf8')
    expect(manifest).toBe('manifest-'+hash(raw)+'.json')
    expect(Object.keys(JSON.parse(raw)).map(key=>key.split('/')[0]).sort()).toEqual(['github','local','merged'])
    for (const key of Object.keys(JSON.parse(raw))) {
      const bytes = await readFile(join(vault,key))
      expect(hash(bytes)).toBe(key.slice(-64))
      expect(bytes.toString()).not.toMatch(/勿传|synthetic/)
    }
  } finally { cloud.close(); await service.stop() }
})

it('imports DAV-only books read-only and retries a corrupt body, then opens the original Drive library lazily', async () => {
  const cloud = await mockDrive(), root = await scratch()
  const body = Buffer.from('第一段\n第二段'), id = hash(body)
  const metadata = Buffer.from(JSON.stringify({ v: 1, id, kind: 'txt', title: '原书库', source: '', device: 'a', stamp: 1,
    position: { paragraph: 1, offset: 0, spine: 's', anchor: '第二段' } }))
  const revision = 'r-' + hash(metadata)
  let damaged = true
  const methods: string[] = []
  const dav = createServer((req, res) => {
    methods.push(req.method!)
    if (req.method === 'PROPFIND') return res.writeHead(207).end('<d:multistatus xmlns:d="DAV:"><d:response><d:href>/ToolboxReader-v1/' + revision + '</d:href></d:response></d:multistatus>')
    if (req.url!.endsWith(revision)) return res.end(metadata)
    if (req.url!.endsWith(id)) return res.end(damaged ? 'corrupt' : body)
    res.writeHead(404).end()
  })
  dav.listen(0, '127.0.0.1')
  await once(dav, 'listening')
  const endpoint = 'http://127.0.0.1:' + (dav.address() as {port:number}).port
  let config = JSON.stringify({ provider: 'dav', endpoint, connection: 'old' })
  const scope = (dataDir: string) => reader.cloud!({ dataDir, secrets: { get: async () => config,
    set: async (_: string, data: string) => { config = data } } } as unknown as PluginHostContext)[0]!
  try {
    const a = new Replica(root, scope(root))
    await expect(a.run(cloud.drive,undefined,false,true)).rejects.toThrow()
    expect(JSON.parse(config).paused).toBe('pending')
    expect((await a.status()).success).toBeUndefined()
    expect(cloud.records).toHaveLength(0)
    expect((await a.status()).history).toHaveLength(1)
    await scope(root).selectionChanged?.()
    expect(JSON.parse(config)).toEqual({ provider: 'dav', endpoint, connection: 'old' })
    damaged = false
    await new Replica(root, scope(root)).run(cloud.drive,undefined,false,true)
    expect(JSON.parse(config).paused).toBe('done')
    expect(await readFile(join(root,'reader-backup','source','b-'+id))).toEqual(body)
    expect((await a.status()).history.some(item=>item.detail.includes('WebDAV'))).toBe(true)
    expect(methods.every(method => ['PROPFIND', 'GET'].includes(method))).toBe(true)
    expect(cloud.records.map(r => r.name)).toEqual(['ToolboxReader-v1-b-' + id, 'ToolboxReader-v1-' + revision])
    const other = await scratch()
    config = JSON.stringify({ provider: 'drive' })
    cloud.requests.length = 0
    await new Replica(other, scope(other)).run(cloud.drive)
    const saved = JSON.parse(await readFile(join(other, 'shelf'), 'utf8'))
    expect(saved.books[id].position.paragraph).toBe(1)
    expect(cloud.requests).not.toContain('/drive/v3/files/1')
    expect(await (await cloud.drive.collection('ToolboxReader-v1-', { files: {} })).read('b-' + id)).toEqual(body)
    expect(cloud.records).toHaveLength(2)
  } finally { dav.closeAllConnections(); dav.close(); cloud.close() }
})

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

it('upgrades the reader grant alone, rolls back a failed credential replacement and isolates the next account', async () => {
  const root = await scratch(), desktop = await windows(await scratch())
  let owner = 'A', refuse = false
  const vault = new Map<string, string>()
  const secure: SecretAccess = {
    get: async k => vault.get(k), set: async (k, v) => { if (refuse) throw Error('unavailable'); vault.set(k, v) },
    delete: async k => { vault.delete(k) },
  }
  const old = { ...secure, get: async () => JSON.stringify({ provider: 'drive', refreshToken: 'synthetic-old' }) }
  const ctx = { dataDir: await scratch(), secrets: old } as unknown as PluginHostContext
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    const u = new URL(url)
    requests.push(u.pathname)
    if (u.pathname.endsWith('/about')) return Response.json({ user: { permissionId: owner } })
    if (u.pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: '1' })
    if (u.pathname === '/drive/v3/files' && u.searchParams.get('q')?.includes('ToolboxReader-v1-')) return Response.json({ files: [] })
    throw Error('unexpected Drive operation')
  })
  const controller = new Cloud(root, secure, old, () => [todoScope('todo', desktop.service), ...reader.cloud!(ctx)],
    () => {}, () => {}, async () => { throw Error('no live authorization') })
  try {
    await controller.load()
    await controller.start()
    expect(controller.view.legacy).toBe(true)
    expect(controller.active('reader')).toBe(false)
    await controller.sync()
    expect(requests).toEqual([])
    const settings = join(root, 'settings.json'), before = await readFile(settings, 'utf8')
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

it('repairs unverified flags, retries a lost readback and holds the shared GitHub source after cutover', async () => {
  const root = await scratch(), server = await mockDrive(), desktop = await windows(await scratch())
  const original = fetch
  let failRead = true
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (failRead && url.includes('/files/1?alt=media')) return Response.json({}, { status: 403 })
    return original(url.replace('https://www.googleapis.com', server.target), init)
  })
  const vault = { get: async () => JSON.stringify({ refreshToken: 'fixture' }), set: vi.fn(), delete: vi.fn() }
  const adapters = () => [todoScope('todo', desktop.service), todoScope('habits', desktop.service)]
  const open = async () => {
    const host = new Cloud(root, vault, vault, adapters, vi.fn(), vi.fn(), vi.fn())
    await host.load()
    await host.start()
    return host
  }
  const prefs = join(root, 'settings.json')
  const disk = async () => JSON.parse(await readFile(prefs, 'utf8'))
  await writeFile(prefs, JSON.stringify({ format:2, account: server.owner, enabled: ['todo'], owned: ['todo', 'habits'] }))
  let host = await open()
  try {
    await host.sync()
    expect(host.view.rows[0]).toMatchObject({ migrating: true, enabled: true })
    expect(host.view.rows[0]!.history).toHaveLength(1)
    expect(host.view.rows[0]!.success).toBeUndefined()
    expect(server.records).toHaveLength(1)
    expect((await disk()).owned).toEqual([])
    host.stop()
    host = await open()
    expect(host.view.rows[0]!.migrating).toBe(true)
    await host.command('disable', ['todo'])
    expect(host.view.sharedPaused).toBe(false)
    host.stop()
    host = await open()
    expect(host.view.rows.every(row => !row.enabled)).toBe(true)
    failRead = false
    await host.command('enable', ['todo'])
    await host.sync()
    expect(host.view.rows[0]!.success).toBeGreaterThan(0)
    expect(server.records).toHaveLength(1)
    expect((await disk()).owned).toEqual(['todo'])
    host.stop()
    // A crash before recording the settings change must not re-enable the old writer.
    await writeFile(prefs, JSON.stringify({ ...await disk(), owned: [], enabled: ['todo', 'habits'] }))
    host = await open()
    await host.command('disable', ['todo', 'habits'])
    expect(host.view.sharedPaused).toBe(true)
    expect(host.view.sharedCommitted).toBe(true)
    expect((await disk()).owned).toEqual(['todo'])
    expect(server.records.every(item => !item.name.includes('habits'))).toBe(true)
  } finally { host.stop(); vi.unstubAllGlobals(); server.close(); await desktop.service.stop() }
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

it('stops on ambiguous roots, sharing or external edits without moving the committed cursor',async()=>{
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
    await expect(a.todo.run(cloud.drive)).rejects.toThrow()
    expect(await readFile(checkpoint,'utf8')).toBe(original)
    expect(edited.sha256Checksum).toBe(hash('user edit'))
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
const mobile = process.env.TOOLBOX_INTEROP_MOBILE
it.runIf(mobile)('round trips desktop and Android production replicas through the same paginated Drive', async () => {
  const cloud = await mockDrive(), root = await scratch()
  let a = await windows(join(root, 'desktop'))
  const android = async (step: string) => {
    const args = ['--offline', '--max-workers=4', ':app:testDebugUnitTest', '--tests', '*DriveInteropTest', '--rerun']
    const options = { cwd: resolve(mobile!), env: { ...process.env, TOOLBOX_TEST_DRIVE: cloud.target,
      TOOLBOX_TEST_STEP: step, TOOLBOX_TEST_PROFILE: join(root, 'phone') }, maxBuffer: 2 ** 24 }
    const result = process.platform === 'win32' ? await promisify(execFile)('cmd.exe', ['/d','/c','gradlew.bat', ...args], options)
      : await promisify(execFile)('./gradlew', args, options)
    expect(result.stdout).toContain('BUILD SUCCESSFUL')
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
    const writes = cloud.records.length
    await android('verify')
    await a.todo.run(cloud.drive)
    expect(cloud.records).toHaveLength(writes)
    if (process.env.TOOLBOX_INTEROP_REPORT) await writeFile(process.env.TOOLBOX_INTEROP_REPORT,
      JSON.stringify({ requests: cloud.requests, files: cloud.records.map(r => r.name) }, null, 2))
  } finally { cloud.close(); await a.service.stop() }
}, 360000)
