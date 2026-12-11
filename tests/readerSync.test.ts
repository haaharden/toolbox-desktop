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
    write: async (k, d) => {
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
