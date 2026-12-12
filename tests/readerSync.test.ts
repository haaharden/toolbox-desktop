import { describe, expect, it } from 'vitest'
import { Library } from '../plugins/reader/src/shared/library'
import { Remote } from '../plugins/reader/src/shared/remote'
import { base64, bytes64, encoder, json64, parse64 } from '../plugins/reader/src/shared/types'
import type { Platform, Request, ResponseData } from '../plugins/reader/src/shared/types'

function drive() {
  const files = new Map<string, { id: string; body: string }>(),
    calls: Request[] = []
  let interrupt = false,
    denied = false
  async function request(_: string, r: Request): Promise<ResponseData> {
    calls.push(r)
    const reply = (status: number, body: string) => ({ url: r.url, status, type: 'application/json', body })
    if (denied) return reply(403, '')
    if (r.url.includes('uploadType=multipart')) {
      const data = Buffer.from(r.body!, 'base64'),
        delim = r.headers!['Content-Type']!.split('boundary=')[1]!
      const begin = data.indexOf('\r\n\r\n') + 4,
        middle = data.indexOf('\r\n--' + delim, begin)
      const meta = JSON.parse(data.subarray(begin, middle).toString())
      expect(meta.parents).toEqual(['appDataFolder'])
      const start = data.indexOf('\r\n\r\n', middle) + 4,
        end = data.indexOf('\r\n--' + delim + '--', start)
      if (interrupt && meta.name.includes('-r-')) throw Error('disconnected')
      const id = 'file' + files.size
      files.set(meta.name, { id, body: data.subarray(start, end).toString('base64') })
      return reply(200, json64({ id }))
    }
    if (r.url.includes('alt=media'))
      return reply(200, [...files.values()].find((f) => r.url.includes('/' + f.id + '?'))!.body)
    expect(new URL('https://www.googleapis.com/' + r.url).searchParams.get('spaces')).toBe('appDataFolder')
    return reply(200, json64({ files: [...files].map(([name, { id }]) => ({ name, id })) }))
  }
  return {
    request,
    calls,
    files,
    disconnect: (v: boolean) => {
      interrupt = v
    },
    deny: (v: boolean) => {
      denied = v
    },
  }
}
function device(remote: ReturnType<typeof drive>) {
  const disk = new Map<string, string>()
  const p: Platform = {
    mobile: false,
    read: async (k) => disk.get(k) ?? null,
    write: async (k, d, change) => {
      if (change?.remove) for (const prefix of ['b-', 'm-']) disk.delete(prefix + change.remove)
      disk.set(k, d)
    },
    config: async () => ({ provider: 'drive' }),
    configure: async () => {},
    request: remote.request,
  }
  return p
}
const pos = (p: number) => ({ spine: '', anchor: 'p-' + p, paragraph: p, offset: 3 })
describe('reader v1 Drive protocol', () => {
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
    s.files.get('ToolboxReader-v1-b-' + id)!.body = base64(encoder.encode('bad'))
    const c = await Library.load(device(s))
    await c.sync()
    await expect(c.open(id)).rejects.toThrow('校验')
  })
  it('follows Drive pages and scopes media reads to discovered file IDs', async () => {
    const name = 'r-' + 'f'.repeat(64)
    const s = drive(),
      p = device(s),
      urls: string[] = []
    p.request = async (_, r) => {
      urls.push(r.url)
      return {
        url: r.url,
        status: 200,
        type: 'application/json',
        body: json64(
          urls.length === 1
            ? { files: [], nextPageToken: 'p2' }
            : { files: [{ id: 'x', name: 'ToolboxReader-v1-' + name }] },
        ),
      }
    }
    const remote = new Remote(p, { provider: 'drive' })
    expect(await remote.list()).toEqual([name])
    expect(urls[1]).toContain('pageToken=p2')
    expect(parse64(await remote.get(name))).toHaveProperty('files')
    expect(urls.at(-1)).toBe('drive/v3/files/x?alt=media')
  })
})
