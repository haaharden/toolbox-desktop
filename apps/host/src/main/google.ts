import { createServer } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import project from './google-project.json'
import { NeedsLogin } from './drive'

let googleClientDir: string | undefined
export function configureGoogleClientDir(dir: string) {
  googleClientDir = dir
}

async function clientParameter(): Promise<string> {
  const candidates: Array<string | URL> = []
  if (googleClientDir) candidates.push(join(googleClientDir, 'google-client.json'))
  candidates.push(new URL('./google-client.json', import.meta.url))
  for (const file of candidates) {
    try {
      const client = JSON.parse(await readFile(file, 'utf8'))
      if (client.id === project.desktop && typeof client.parameter === 'string' && client.parameter) {
        return client.parameter
      }
    } catch {
      // Try next candidate; offline use remains available without a publisher client.
    }
  }
  throw Error('此构建缺少 Google 客户端配置，请使用正式安装包')
}
const scope = 'https://www.googleapis.com/auth/drive.file'
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
export type Credentials = { refreshToken: string }
async function exchange(fields: Record<string, string>, signal: AbortSignal) {
  const res = await fetch(tokenEndpoint, {
    method: 'POST',
    body: new URLSearchParams(fields),
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  })
  if (fields.grant_type === 'refresh_token' && (res.status === 400 || res.status === 401)) throw new NeedsLogin()
  if (!res.ok) throw Error(`Google 授权失败（${res.status}），请返回同步设置并重新授权`)
  return (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
    scope?: string
  }
}
export async function authorize(ctx: { openExternal(url: string): Promise<void> }, signal: AbortSignal): Promise<Credentials> {
  const clientId = project.desktop
  const clientSecret = await clientParameter()
  if (!ctx.openExternal) throw Error('系统浏览器不可用')
  const state = randomBytes(32).toString('base64url'),
    verifier = randomBytes(48).toString('base64url')
  const server = createServer()
  server.requestTimeout = 10000
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('无法建立本机授权回调')
  const redirect = `http://127.0.0.1:${addr.port}/callback`
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const callback = new Promise<string>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('已取消登录')), { once: true })
      signal.throwIfAborted()
      timer = setTimeout(() => reject(Error('Google 登录超时，请重试')), 10 * 60_000)
      server.on('request', (req, res) => {
        const url = new URL(req.url || '/', redirect),
          received = Buffer.from(url.searchParams.get('state') || ''),
          expected = Buffer.from(state)
        if (
          req.method !== 'GET' ||
          url.pathname !== '/callback' ||
          received.length !== expected.length ||
          !timingSafeEqual(received, expected)
        ) {
          res.writeHead(400).end()
          return
        }
        res
          .writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          .end('请返回 Toolbox 完成授权。')
        const code = url.searchParams.get('code')
        if (code) resolve(code)
        else reject(Error('未获得 Google Drive 授权'))
      })
    })
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirect,
      response_type: 'code',
      scope,
      state,
      access_type: 'offline',
      prompt: 'select_account consent',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
    const [code] = await Promise.all([
      callback,
      ctx.openExternal('https://accounts.google.com/o/oauth2/v2/auth?' + params),
    ])
    const token = await exchange({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
    }, signal)
    if (!token.refresh_token || (token.scope && !token.scope.split(' ').includes(scope)))
      throw Error('未取得离线权限，请重新授权')
    return { refreshToken: token.refresh_token }
  } finally {
    clearTimeout(timer)
    server.closeAllConnections()
    server.close()
  }
}
export const refreshToken = async (c: Credentials, signal: AbortSignal) =>
  exchange({
    grant_type: 'refresh_token',
    client_id: project.desktop,
    client_secret: await clientParameter(),
    refresh_token: c.refreshToken,
  }, signal)
