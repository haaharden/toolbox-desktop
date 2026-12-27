import { invoke, token } from './fixtures/dotCli'
import { readdir, writeFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import { builtinPlugins } from '../apps/host/src/main/registry'
import { scratch } from './support'

const status = { ok: true, version: 1 }
const add = { action: 'todo_add', requestId: 'demo-01', text: '整理书桌 🖊' }

async function mock(reply: (res: ServerResponse, input: Record<string, unknown>) => void) {
  const dir = await scratch()
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) body += chunk
    if (req.url !== '/dot/v1' || req.method !== 'POST' || req.headers.origin ||
        req.headers.authorization !== 'Bearer ' + token || req.headers['content-type'] !== 'application/json') {
      res.writeHead(401).end()
      return
    }
    const input = JSON.parse(body)
    received.push(input)
    res.setHeader('Content-Type', 'application/json')
    reply(res, input)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  onTestFinished(() => { server.close() })
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('no port')
  await writeFile(join(dir, 'dot-instance.json'), JSON.stringify({ version: 1, port: address.port, token }))
  return { dir, received }
}

it('checks availability without reading private content, then sends one UTF-8 request per operation', async () => {
  const { dir, received } = await mock((res, input) => {
    res.end(JSON.stringify(input.action === 'status' ? { ...status, extra: 'hidden' }
      : { ok: true, todos: [{ text: '整理书桌' }] }))
  })
  expect(await invoke(join(dir, 'data'), '', 'status')).toEqual(status)
  expect(await invoke(dir, '\uFEFF{\n"action":"today"\n}\r\n')).toEqual({ ok: true, todos: [{ text: '整理书桌' }] })
  expect(received).toEqual([{ action: 'status' }, { action: 'status' }, { action: 'today' }])
})

it('requires local opt-in and works without cloud login, including replay, undo and plugin shutdown', async () => {
  const profile = { APPDATA: await scratch() }
  const manager = new PluginManager({
    root: join(profile.APPDATA, 'ToolboxNext'), plugins: builtinPlugins,
    services: () => ({
      secrets: { get: vi.fn(), set: vi.fn(), delete: vi.fn() },
      window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
      registerHotkey: () => true, unregisterHotkeys: vi.fn(), emit: vi.fn(), notify: vi.fn(),
    }),
  })
  const undo = { action: 'undo', requestId: 'demo-02', targetRequestId: add.requestId }
  try {
    await manager.start()
    expect(await invoke(profile, '', 'status')).toMatchObject({ code: 'offline', error: expect.stringContaining('开启本机接口') })
    const todo = manager.list().find(plugin => plugin.id === 'todo')!
    await manager.invoke(todo.id, todo.revision, 'configure', { dotEnabled: true })
    expect(await invoke(profile, '', 'status')).toEqual(status)
    const first = await invoke(profile, JSON.stringify(add))
    expect(first).toMatchObject({ ok: true, requestId: add.requestId, id: expect.any(String) })
    expect(await invoke(profile, JSON.stringify(add))).toMatchObject({ ...first, duplicate: true })
    expect(await invoke(profile, '{"action":"today"}')).toMatchObject({ todos: [{ id: first.id, text: add.text }] })
    expect(await invoke(profile, '{"action":"todo_search","query":"书桌"}')).toMatchObject({ todos: [{ id: first.id, text: add.text }] })
    expect(await invoke(profile, JSON.stringify(undo))).toMatchObject({ ok: true, requestId: undo.requestId })
    expect(await invoke(profile, '{"action":"today"}')).toMatchObject({ todos: [] })
  } finally {
    await manager.stop()
  }
  expect(await invoke(profile, '', 'status')).toMatchObject({ code: 'offline' })
})

it('rejects invalid, oversized or unidentified requests before connecting', async () => {
  const dir = await scratch()
  for (const input of [
    '{"action":"export_all"}', JSON.stringify({ ...add, requestId: '' }),
    JSON.stringify({ ...add, requestId: 'a'.repeat(121) }), JSON.stringify({ ...add, text: '字'.repeat(22_000) }),
    Buffer.concat([Buffer.from('{"action":"todo_add","text":"'), Buffer.of(255), Buffer.from('","requestId":"a"}')]),
  ]) {
    expect(await invoke(dir, input)).toMatchObject({ ok: false, code: 'invalid' })
  }
})

it('never queues an offline write or sends it to a stale instance', async () => {
  const empty = await scratch()
  expect(await invoke(empty, JSON.stringify(add))).toMatchObject({ code: 'offline' })
  expect(await readdir(empty)).toEqual([])
  const { dir, received } = await mock(res => res.writeHead(307, { Location: '/other' }).end())
  expect(await invoke(dir, JSON.stringify(add))).toMatchObject({ code: 'offline' })
  expect(received).toEqual([{ action: 'status' }])
})

it('reports conflicts separately from ambiguous writes and never retries by itself', async () => {
  const replies = [
    (res: ServerResponse) => res.writeHead(409).end(JSON.stringify({ ok: false, error: '待办已变化' })),
    (res: ServerResponse) => res.writeHead(500).end(JSON.stringify({ ok: false, error: 'failed' })),
    (res: ServerResponse) => res.destroy(),
    (res: ServerResponse) => res.end(JSON.stringify({ ok: true, requestId: 'other' })),
    (res: ServerResponse) => res.end(JSON.stringify({ ok: true, requestId: add.requestId, token })),
  ]
  const { dir, received } = await mock((res, input) => {
    if (input.action === 'status') res.end(JSON.stringify(status))
    else replies.shift()?.(res)
  })
  expect(await invoke(dir, JSON.stringify(add))).toEqual({ ok: false, code: 'rejected', error: '待办已变化' })
  for (let i = 0; i < 4; i++) {
    expect(await invoke(dir, JSON.stringify(add))).toMatchObject({ ok: false, code: 'unknown' })
  }
  expect(received).toHaveLength(10)
})
