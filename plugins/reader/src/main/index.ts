import { articleNetwork } from './articleNetwork'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import type { Config, Request, ResponseData, Settings } from '../shared/types'
import { readerScope, readShelf, saveShelf } from './cloud'

type Connection = Settings & { paused?: 'pending' | 'done' }
const limit = 25 * 1024 * 1024
const load = async (ctx: PluginHostContext): Promise<Connection> =>
  JSON.parse((await ctx.secrets.get('connection')) || '{"provider":"local"}')
function key(value: unknown) {
  if (typeof value !== 'string' || !/^(shelf|[bm]-[a-f0-9]{64})$/.test(value)) throw Error('无效的书库文件')
  return value
}
async function wire(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  article: boolean,
): Promise<ResponseData & { location?: string }> {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('地址无效')
  const network = article ? articleNetwork(url) : {}
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http)(
      url,
      {
        method,
        headers,
        agent: false,
        ...network,
        signal: AbortSignal.timeout(30000),
      },
      (res) => {
        let length = 0
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          length += chunk.length
          if (length > limit) {
            res.destroy(Error('下载过大'))
            return
          }
          chunks.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () =>
          resolve({
            url: url.href,
            status: res.statusCode || 0,
            type: res.headers['content-type'] || '',
            body: Buffer.concat(chunks).toString('base64'),
            location: res.headers.location,
          }),
        )
      },
    )
    req.on('error', reject)
    req.end(body === undefined ? undefined : Buffer.from(body, 'base64'))
  })
}
async function request(ctx: PluginHostContext, channel: string, r: Request, migration = false) {
  if (channel === 'article') {
    let url = new URL(r.url)
    for (let i = 0; i <= 5; i++) {
      const res = await wire(
        url,
        'GET',
        { 'User-Agent': 'Mozilla/5.0 (Toolbox Reader)', 'Accept-Encoding': 'identity' },
        undefined,
        true,
      )
      if (![301, 302, 303, 307, 308].includes(res.status) || !res.location) return res
      url = new URL(res.location, url)
    }
    throw Error('文章重定向过多')
  }
  if (migration && !['GET', 'PROPFIND'].includes(r.method || 'GET')) throw Error('旧来源只读')
  if (!migration && ctx.cloud?.active('reader')) throw Error('同步源已切换')
  if (channel !== 'remote') throw Error('请求类型无效')
  const c = await load(ctx),
    method = r.method || 'GET',
    headers: Record<string, string> = {}
  if ((!migration && c.paused) || c.connection !== r.connection) throw Error('同步源已变更，请重试')
  for (const name of ['Content-Type', 'Depth', 'Overwrite'])
    if (r.headers?.[name]) headers[name] = r.headers[name]!
  if (
    c.provider === 'dav' &&
    /^(?:[br]-[0-9a-f]{64}|t-[0-9a-f]{64}-[0-9a-f-]{36})?$/.test(r.url) &&
    ['MKCOL', 'PROPFIND', 'PUT', 'GET', 'MOVE', 'DELETE'].includes(method)
  ) {
    const url = new URL(c.endpoint!.replace(/\/+$/, '') + '/ToolboxReader-v1/' + r.url)
    if (method === 'MOVE') {
      const dest = r.headers?.Destination
      if (!r.url.startsWith('t-') || !dest || !/^[br]-[a-f0-9]{64}$/.test(dest)) throw Error('目标无效')
      headers.Destination = new URL(dest, url).href
    }
    if ((method === 'DELETE' || method === 'PUT') && !r.url.startsWith('t-')) throw Error('暂存文件无效')
    headers.Authorization =
      'Basic ' + Buffer.from((c.username || '') + ':' + (c.password || '')).toString('base64')
    return wire(url, method, headers, r.body, false)
  }
  throw Error('请检查同步源配置')
}
const plugin: DesktopPluginMain = {
  async onActivate(ctx) {
    await mkdir(ctx.dataDir, { recursive: true })
  },
  cloud: ctx => [readerScope(ctx, async () => {
    const c = await load(ctx)
    if (c.provider !== 'dav' || c.paused === 'done') return
    if (!c.connection) throw Error('请核对原书库')
    // Freeze the original connection before reading. Only an explicit reconfiguration resumes DAV writes.
    await ctx.secrets.set('connection', JSON.stringify({ ...c, paused: 'pending' }))
    return { connection: c.connection, finish: async () => {
      if ((await load(ctx)).connection !== c.connection) throw Error('同步源已变更')
      await ctx.secrets.set('connection', JSON.stringify({ ...c, paused: 'done' }))
    } }
  }, r => request(ctx, 'remote', r, true))],
  rpc: {
    async read(k, ctx) {
      if (k === 'shelf') return readShelf(ctx)
      try {
        return (await readFile(join(ctx.dataDir, key(k)))).toString('base64')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      }
    },
    async write(payload, ctx) {
      const { key: k, data, change } = payload as { key: string; data: string; change?: import('../shared/types').ShelfChange }
      if (typeof data !== 'string' || data.length > limit * 1.4) throw Error('文件过大')
      if (k === 'shelf') {
        await saveShelf(ctx, data, change)
        ctx.cloud?.edited()
        return
      }
      const file = join(ctx.dataDir, key(k)),
        temp = file + '.' + randomUUID()
      try {
        await writeFile(temp, Buffer.from(data, 'base64'))
        await rename(temp, file)
      } finally {
        await rm(temp, { force: true })
      }
    },
    async cloudBook(name, ctx) {
      return Buffer.from(await ctx.cloud!.attachment('reader', key(name))).toString('base64')
    },
    async cloudSync(_, ctx) { await ctx.cloud!.sync() },
    async config(_, ctx) {
      if (ctx.cloud?.active('reader')) return { provider: 'drive', managed: true }
      const c = await load(ctx)
      if (c.paused || (ctx.cloud?.owns('reader') && c.provider === 'drive')) return { provider: 'local' }
      const { provider, endpoint, username, connection } = await load(ctx)
      return { provider, endpoint, username, connection } satisfies Config
    },
    async configure(payload, ctx) {
      const s = payload as Settings,
        old = await load(ctx)
      if (s.provider === 'drive') return ctx.cloud?.open()
      if (ctx.cloud?.active('reader')) throw Error('请先在全局云同步中关闭阅读')
      let next: Connection
      if (s.provider === 'local') next = { provider: 'local' }
      else if (s.provider === 'dav') {
        const url = new URL(s.endpoint || '')
        if (
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          !(
            url.protocol === 'https:' ||
            (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
          )
        )
          throw Error('请使用 HTTPS 集合地址，本机测试可用 HTTP')
        next = {
          provider: 'dav',
          endpoint: url.href,
          username: s.username || '',
          password:
            s.password ||
            (old.endpoint === url.href && old.username === s.username ? old.password : '') ||
            '',
        }
      } else throw Error('未知同步源')
      next.connection = randomUUID()
      await ctx.secrets.set('connection', JSON.stringify(next))
    },
    async request(payload, ctx) {
      const p = payload as { channel: string; request: Request }
      return request(ctx, p.channel, p.request)
    },
  },
}
export default plugin
