import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, dirname, join } from 'node:path'
import { DotError } from './dotCommands'

const host = '127.0.0.1'
const bodyLimit = 64 * 1024

async function parseBody(request: IncomingMessage) {
  if (Number(request.headers['content-length']) > bodyLimit) throw new DotError('请求过大', 413)
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > bodyLimit) throw new DotError('请求过大', 413)
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) as unknown
  } catch {
    throw new DotError('请求必须是有效的 UTF-8 JSON')
  }
}

function respond(response: ServerResponse, status: number, result: object) {
  let body = JSON.stringify(result)
  if (Buffer.byteLength(body) > 4 * 1024 * 1024) {
    status = 413
    body = JSON.stringify({ ok: false, error: '结果过大，请在 Toolbox 中查看' })
  }
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', Connection: 'close', 'X-Content-Type-Options': 'nosniff',
  })
  response.end(body)
}

// A fresh capability belongs to one plugin lifetime. Never expose it via IPC, logs or cloud sync.
export async function startDotBridge(directory: string, run: (request: unknown) => Promise<object>, onError: () => void) {
  // The host backs up everything under plugins/todo/data.
  const path = join(basename(directory) === 'data' ? dirname(directory) : directory, 'dot-instance.json')
  const token = randomBytes(32).toString('hex')
  const auth = Buffer.from('Bearer ' + token)
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000, maxHeaderSize: 8192 },
    async (request, response) => {
      try {
        const headers = request.headers
        const incoming = Buffer.from(headers.authorization ?? '')
        if (request.socket.remoteAddress !== host || headers.host !== host + ':' + request.socket.localPort ||
          headers.origin !== undefined || headers['sec-fetch-site'] !== undefined ||
          incoming.length !== auth.length || !timingSafeEqual(incoming, auth)) throw new DotError('拒绝访问', 403)
        if (request.method !== 'POST' || request.url !== '/dot/v1') throw new DotError('不支持该接口', 404)
        if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers['content-type'] ?? '')) {
          throw new DotError('只支持 JSON', 415)
        }
        const result = await run(await parseBody(request))
        respond(response, 200, { ok: true, ...result })
      } catch (error) {
        const known = error instanceof DotError
        respond(response, known ? error.status : 500, {
          ok: false, error: known ? error.message : '操作未确认，请使用原请求 ID 重试',
        })
      }
    })
  server.maxConnections = 16
  server.maxRequestsPerSocket = 1
  server.setTimeout(15_000)
  server.unref()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  const address = server.address()
  const temp = path + '.' + randomUUID() + '.tmp'
  const stop = () => {
    server.close()
    server.closeAllConnections()
    try {
      if (JSON.parse(readFileSync(path, 'utf8')).token === token) rmSync(path, { force: true })
    } catch { /* Already replaced or removed. Closing the listener invalidates the capability. */ }
  }
  server.on('error', () => { stop(); onError() })
  try {
    if (!address || typeof address === 'string') throw new Error('本机端口不可用')
    writeFileSync(temp, JSON.stringify({ version: 1, port: address.port, token }), { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } catch (error) {
    stop()
    throw error
  } finally {
    rmSync(temp, { force: true })
  }
  return stop
}
