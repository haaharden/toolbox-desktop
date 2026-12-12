import { describe, expect, it } from 'vitest'
import { Library } from '../plugins/reader/src/shared/library'
import { base64, encoder, json64 } from '../plugins/reader/src/shared/types'
import type { Platform } from '../plugins/reader/src/shared/types'
import type { PluginHostContext } from '@toolbox/sdk'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import plugin from '../plugins/reader/src/main'
const roots:string[]=[]
afterEach(()=>{for(const root of roots.splice(0)) rmSync(root,{recursive:true,force:true})})
function drive() {
  const files=new Map<string,{body:string}>()
  let interrupt=false, denied=false
  return { files, disconnect(x:boolean){interrupt=x}, deny(x:boolean){denied=x},
    check(){if(denied) throw Error('403')},
    names:()=>[...files.keys()],
    async put(key:string,data:Uint8Array){
      if(interrupt && key.startsWith('r-')) throw Error('disconnected')
      files.set(key,{body:base64(data)})
    },
    async read(key:string){return Buffer.from(files.get(key)!.body,'base64')}
  }
}
function device(remote: ReturnType<typeof drive>) {
  const dataDir=mkdtempSync(join(tmpdir(),'shelf-')); roots.push(dataDir)
  const ctx={dataDir,secrets:{get:async()=>null}} as unknown as PluginHostContext
  const rpc=plugin.rpc!, adapter=plugin.cloud!(ctx)[0]!
  const p:Platform = {
    mobile:false,
    read:async key=>await rpc.read!(key,ctx) as string|null,
    write:async (key,data,change)=>{await rpc.write!({key,data,change},ctx)},
    config:async()=>({provider:'drive',managed:true}),configure:async()=>{},request:async()=>{throw Error('old transport')},
    cloudBook:async key=>remote.files.get(key)!.body,
    cloudSync:async()=>{
      remote.check()
      const local=await adapter.snapshot()
      const next=await adapter.reconcile(local,[],false,remote)
      await adapter.apply(local,next,remote.check)
    }
  }
  return p
}
const pos = (p: number) => ({ spine: '', anchor: 'p-' + p, paragraph: p, offset: 3 })
describe('managed reader sync', () => {
  it.each(['article', 'txt', 'epub'] as const)('removes only the local %s, suppresses later revisions and allows explicit recovery', async kind => {
    const server = drive(), source = await Library.load(device(server)), local = device(server)
    const bytes = encoder.encode('offline ' + kind), id = await source.add(kind, '测试', bytes)
    await source.move(id, pos(2))
    await source.sync()
    const lib = await Library.load(local)
    await lib.sync()
    await lib.remove(id) // no body downloaded
    await lib.sync()
    expect(lib.state.books[id]).toBeUndefined()
    await lib.allowCloudCopies()
    await lib.sync()
    await lib.open(id)
    await local.write('m-' + id, 'index')
    const second = await lib.add('txt', '另一本', encoder.encode('other'))
    await lib.prefs({ last: id, archived: [id] })
    await lib.remove(id)
    const next = await Library.load(local)
    await source.move(id, pos(3))
    await source.sync()
    await next.sync()
    expect(next.state.books[id]).toBeUndefined()
    expect(next.state.last).toBeUndefined()
    expect(next.state.archived).toEqual([])
    expect(next.state.cached).toEqual([second])
    for (const key of ['b-', 'm-']) expect(await local.read(key + id)).toBeNull()
    await expect(next.open(id)).rejects.toThrow()
    expect(await source.open(id)).toEqual(bytes)
    await next.add(kind, '重导', bytes)
    await next.sync()
    expect(next.state.books[id]?.position).toEqual(pos(3))
  })
  it('keeps unsent books local and rolls back a failed removal or rename', async () => {
    const server = drive(), p = device(server), lib = await Library.load(p)
    const id = await lib.add('txt', '测试', encoder.encode('private'))
    const write = p.write
    p.write = async () => { throw Error('no space') }
    await expect(lib.remove(id)).rejects.toThrow()
    await expect(lib.rename(id, 'failed')).rejects.toThrow()
    expect(lib.state.books[id]?.title).toBe('测试')
    p.write = write
    await lib.remove(id)
    await lib.sync()
    expect(server.files.size).toBe(0)
  })
  it('retries a partial upload, merges metadata, downloads on demand and resumes offline', async () => {
    const server = drive(),
      a = await Library.load(device(server)),
      pb = device(server),
      b = await Library.load(pb)
    const bytes = encoder.encode('\ufeff第一章\n星夜'),
      id = await a.add('txt', '星夜', bytes)
    server.disconnect(true)
    await expect(a.sync()).rejects.toThrow('disconnected')
    expect(server.files.size).toBe(1)
    server.disconnect(false)
    await a.sync()
    await b.sync()
    expect(b.state.books[id]?.title).toBe('星夜')
    expect(await pb.read('b-' + id)).toBeNull()
    expect(await b.open(id)).toEqual(bytes)
    await b.move(id, pos(9))
    await b.sync()
    await a.sync()
    expect(a.state.books[id]?.position).toEqual(pos(9))
    const previous = a.state.revisions[id]
    await a.open(id)
    await a.add('txt', '重复', bytes)
    expect(a.state.revisions[id]).toBe(previous)
    await a.move(id, pos(2))
    await a.sync()
    await b.sync()
    expect(b.state.books[id]?.position).toEqual(pos(2))
    server.deny(true)
    expect(await (await Library.load(pb)).open(id)).toEqual(bytes)
    await expect(a.sync()).rejects.toThrow('403')
  })
  it('keeps local appearance, archives and display indexes out of v1 records and preserves duplicate positions', async () => {
    const server = drive(),
      phone = device(server),
      library = await Library.load(phone)
    const data = encoder.encode('第一章\n甲乙丙丁')
    const id = await library.add('txt', '旧书名', data)
    await library.move(id, pos(1))
    await library.prefs({
      last: id,
      font: 24,
      width: 26,
      spacing: 2.15,
      margin: 34,
      face: 'sans',
      paper: 'dark',
      archived: [id],
    })
    await phone.write('m-' + id, json64({ author: '本地作者', image: '本地缩略图' }))
    const saved = await Library.load(phone)
    expect(saved.state).toMatchObject({ font: 24, width: 26, paper: 'dark', archived: [id], last: id })
    const before = saved.state.revisions[id]
    await saved.add('txt', '第二次导入', data)
    expect(saved.state.revisions[id]).toBe(before)
    expect(saved.state.archived).toEqual([])
    await saved.rename(id, '修正书名')
    await saved.sync()
    expect(server.files.size).toBe(2)
    const other = await Library.load(device(server))
    await other.sync()
    expect(other.state.books[id]).toMatchObject({ title: '修正书名', position: pos(1) })
    expect(Object.keys(other.state.books[id]!).sort()).toEqual([
      'device',
      'id',
      'kind',
      'position',
      'source',
      'stamp',
      'title',
      'v',
    ])
    expect(other.state.paper).toBeUndefined()
    expect(other.state.cached).toEqual([])
  })
  it('loads a released shelf without changing its revision or choosing a new position', async () => {
    const platform = device(drive()),
      initial = await Library.load(platform)
    const id = await initial.add('txt', '旧书', encoder.encode('短文'))
    await initial.prefs({ font: 26, width: 48, last: id })
    await initial.move(id, pos(0))
    const old = await platform.read('shelf')
    const restored = await Library.load(platform)
    await restored.open(id)
    expect(restored.state).toEqual(initial.state)
    expect(await platform.read('shelf')).toBe(old)
  })
  it('converges concurrent changes and rejects a corrupted blob', async () => {
    const s = drive(),
      a = await Library.load(device(s)),
      b = await Library.load(device(s)),
      id = await a.add('txt', '书', encoder.encode('正文'))
    await a.sync()
    await b.sync()
    await b.open(id)
    await Promise.all([a.move(id, pos(10)), b.move(id, pos(2))])
    await Promise.all([a.sync(), b.sync()])
    await Promise.all([a.sync(), b.sync()])
    expect(a.state.revisions[id]).toBe(b.state.revisions[id])
    s.files.get('b-' + id)!.body = base64(encoder.encode('bad'))
    const c = await Library.load(device(s))
    await c.sync()
    await expect(c.open(id)).rejects.toThrow('校验')
  })
})
