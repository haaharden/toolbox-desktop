import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import type { Config, Request, ResponseData, Settings } from '../shared/types'
import { authorize, refreshToken } from './google'
import type { Credentials } from './google'

type Connection = Settings & Partial<Credentials>
const limit = 25 * 1024 * 1024
const load = async (ctx: PluginHostContext): Promise<Connection> =>
  JSON.parse((await ctx.secrets.get('connection')) || '{"provider":"local"}')
function key(value: unknown) {
  if (typeof value !== 'string' || !/^(shelf|[bm]-[a-f0-9]{64})$/.test(value)) throw Error('无效的书库文件')
  return value
}
function publicAddress(ip: string) {
  if (ip.includes(':')) return /^[23][0-9a-f]{3}:/i.test(ip) && !/^2001:db8:/i.test(ip)
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return (
    a > 0 &&
    a < 224 &&
    ![10, 127].includes(a) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && [0, 168].includes(b)) &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 198 && [18, 19].includes(b))
  )
}
async function wire(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  article: boolean,
): Promise<ResponseData & { location?: string }> {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('地址无效')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = article ? await lookup(host, { all: true }) : []
  if (
    article &&
    (!addresses.length ||
      addresses.some((a) => !publicAddress(a.address)) ||
      (isIP(host) && !publicAddress(host)))
  )
    throw Error('请使用公开文章地址')
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http)(
      url,
      {
        method,
        headers,
        agent: false,
        ...(article
          ? {
              family: addresses[0]!.family,
              lookup: (_h, _o, cb) => cb(null, addresses[0]!.address, addresses[0]!.family),
            }
          : {}),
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
let access: { connection?: string; token: string; expires: number } | undefined
async function request(ctx: PluginHostContext, channel: string, r: Request) {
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
  if (channel !== 'remote') throw Error('请求类型无效')
  const c = await load(ctx),
    method = r.method || 'GET',
    headers: Record<string, string> = {}
  if (c.connection !== r.connection) throw Error('同步源已变更，请重试')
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
  if (
    c.provider === 'drive' &&
    /^(?:drive\/v3\/files(?:\/[\w-]+)?|upload\/drive\/v3\/files)\?[^#]*$/.test(r.url) &&
    ['GET', 'POST'].includes(method)
  ) {
    const send = async () => {
      let grant = access
      if (!grant || grant.connection !== c.connection || grant.expires < Date.now()) {
        const t = await refreshToken(c as Credentials)
        grant = { connection: c.connection, token: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 }
        access = grant
      }
      headers.Authorization = 'Bearer ' + grant.token
      return wire(new URL('https://www.googleapis.com/' + r.url), method, headers, r.body, false)
    }
    let res = await send()
    if (res.status === 401) {
      access = undefined
      res = await send()
    }
    return res
  }
  throw Error('请检查同步源配置')
}
const plugin: DesktopPluginMain = {
  async onActivate(ctx) {
    await mkdir(ctx.dataDir, { recursive: true })
  },
  onDeactivate() {
    access = undefined
  },
  rpc: {
    async read(k, ctx) {
      try {
        return (await readFile(join(ctx.dataDir, key(k)))).toString('base64')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      }
    },
    async write(payload, ctx) {
      const { key: k, data } = payload as { key: string; data: string }
      if (typeof data !== 'string' || data.length > limit * 1.4) throw Error('文件过大')
      const file = join(ctx.dataDir, key(k)),
        temp = file + '.' + randomUUID()
      try {
        await writeFile(temp, Buffer.from(data, 'base64'))
        await rename(temp, file)
      } finally {
        await rm(temp, { force: true })
      }
    },
    async config(_, ctx) {
      const { provider, endpoint, username, connection } = await load(ctx)
      return { provider, endpoint, username, connection } satisfies Config
    },
    async configure(payload, ctx) {
      const s = payload as Settings,
        old = await load(ctx)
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
      } else if (s.provider === 'drive') {
        const auth = await authorize(ctx)
        next = { provider: 'drive', ...auth }
      } else throw Error('未知同步源')
      next.connection = randomUUID()
      await ctx.secrets.set('connection', JSON.stringify(next))
      access = undefined
    },
    async request(payload, ctx) {
      const p = payload as { channel: string; request: Request }
      return request(ctx, p.channel, p.request)
    },
  },
}
export default plugin
