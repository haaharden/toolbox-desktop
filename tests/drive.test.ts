import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import { Drive, DriveIssue, hash, NeedsLogin } from '../apps/host/src/main/drive'
import { WorkspaceCloud, WorkspaceReplica } from '../apps/host/src/main/workspaceCloud'
import { readLegacyCloud } from '../apps/host/src/main/workspaceLegacy'
import { privateDrive } from './fixtures/privateDrive'
import { scratch } from './support'

let refreshTokenImpl: (grant: unknown, signal?: AbortSignal) => Promise<{ access_token: string }> = async () => ({ access_token: 'synthetic' })

vi.mock('../apps/host/src/main/google', () => ({
  authorize: async () => ({ refreshToken: 'synthetic-new' }),
  refreshToken: (grant: unknown, signal?: AbortSignal) => refreshTokenImpl(grant, signal),
}))

async function mockDrive() {
  const records: { id: string; name: string; bytes: Buffer }[] = []
  const requests: string[] = []
  const status: number[] = []
  const space = privateDrive(records)
  const dispatch = async (url: URL, method: string, body: Buffer, ifMatch?: string | null) => {
    requests.push(url.pathname)
    if (status.length) return new Response(null, { status: status.shift()! })
    if (url.pathname.endsWith('/about')) return Response.json({ user: { permissionId: 'test-device' } })
    return space.send(url, method, body, ifMatch)
  }
  if (!process.env.TOOLBOX_INTEROP_MOBILE) {
    const controller = new AbortController()
    const drive = new Drive(async () => 'synthetic', controller.signal, async (input, init) => {
      return dispatch(new URL(String(input)), init?.method ?? 'GET', Buffer.from((init?.body as Uint8Array) ?? []), new Headers(init?.headers).get('If-Match'))
    })
    const owner = await drive.identify()
    return { ...space, drive, owner, controller, dispatch, target: '', records, requests, status, close() { controller.abort() } }
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost')
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const result = await dispatch(url, req.method!, Buffer.concat(chunks), req.headers['if-match'])
    res.writeHead(result.status, Object.fromEntries(result.headers)).end(Buffer.from(await result.arrayBuffer()))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('listen')
  const target = 'http://127.0.0.1:' + address.port
  const controller = new AbortController()
  const drive = new Drive(async () => 'synthetic', controller.signal, (url, init) =>
    fetch(String(url).replace('https://www.googleapis.com', target).replace('https://sheets.googleapis.com', target), init))
  const owner = await drive.identify()
  return {
    ...space, drive, owner, controller, dispatch, target, records, requests, status,
    close() { controller.abort(); server.closeAllConnections(); server.close() },
  }
}

it('surfaces actionable Drive HTTP errors and login expiration', async () => {
  const cloud = await mockDrive()
  try {
    cloud.status.push(401)
    await expect(cloud.drive.identify()).rejects.toThrow(NeedsLogin)
    cloud.status.push(403)
    await expect(cloud.drive.identify()).rejects.toThrow(DriveIssue)
    cloud.status.push(404)
  await expect(cloud.drive.identify()).rejects.toThrow(DriveIssue)
  } finally { cloud.close() }
})

it('aborts in-flight cloud sync for updates without disabling future syncs', async () => {
  const root = await scratch()
  const account = 'a'.repeat(64)
  const secrets = new Map<string, string>([
    ['account', JSON.stringify({ account, grant: { refreshToken: 'synthetic' }, email: 'user@example.com' })],
  ])
  const vault = {
    get: async (key: string) => secrets.get(key),
    set: async (key: string, value: string) => { secrets.set(key, value) },
    delete: async (key: string) => { secrets.delete(key) },
  }
  const cloud = new WorkspaceCloud(root, vault, vault, async () => {})
  let started!: () => void
  const startedPromise = new Promise<void>(resolve => { started = resolve })
  let aborted = false
  const prev = refreshTokenImpl
  refreshTokenImpl = async (_grant, signal) => new Promise((_resolve, reject) => {
    started()
    signal?.addEventListener('abort', () => {
      aborted = true
      reject(signal.reason ?? new Error('aborted'))
    }, { once: true })
  })
  try {
    const inflight = cloud.invoke('pull', { scope: 'notes', account })
    await startedPromise
    cloud.abortPending()
    await expect(inflight).rejects.toThrow()
    expect(aborted).toBe(true)

    // Subsequent requests still succeed after abortPending() (e.g., if update launch fails).
    refreshTokenImpl = prev
    await expect(cloud.invoke('status', {})).resolves.toEqual({ account, email: 'user@example.com' })

    // Permanent stop() rejects subsequent requests.
    cloud.stop()
    await expect(cloud.invoke('status', {})).rejects.toThrow()
  } finally {
    refreshTokenImpl = prev
    cloud.stop()
  }
})

it('round trips desktop and Android v2 workspaces and legacy cloud import through local mock Drive', async () => {
  const mobile = process.env.TOOLBOX_INTEROP_MOBILE
  if (!mobile) return
  const root = await scratch()
  const cloud = await mockDrive()
  const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew'
  const android = async (step: string) => {
    const args = ['--no-daemon', '--offline', ':app:testDebugUnitTest', '--tests', 'com.self.toolbox.DriveInteropTest.roundTrip', '--rerun-tasks']
    const env = {
      ...process.env,
      TOOLBOX_TEST_DRIVE: cloud.target,
      TOOLBOX_TEST_PROFILE: join(root, 'phone'),
      TOOLBOX_TEST_STEP: step,
    }
    if (process.platform === 'win32') {
      await promisify(execFile)('cmd.exe', ['/d', '/s', '/c', gradle, ...args], { cwd: resolve(mobile), env, windowsHide: true, maxBuffer: 20 * 1024 * 1024 })
    } else {
      await promisify(execFile)(gradle, args, { cwd: resolve(mobile), env, maxBuffer: 20 * 1024 * 1024 })
    }
  }
  try {
    // Seed synthetic v1 legacy cloud snapshots via the real Drive API so both platforms can verify legacy cloud import.
    const v1Todo = Buffer.from(JSON.stringify({ v: 1, scope: 'todo', epoch: '', parents: [], data: { todos: { todos: [{ id: 'old1', text: '旧待办', done: false }] } } }))
    const v1Photo = Buffer.from('synthetic-jpeg-bytes')
    const v1PhotoHash = hash(v1Photo)
    const v1Meal = Buffer.from(JSON.stringify({ v: 1, scope: 'meals', epoch: '', parents: [], data: { records: [{ id: 'm1', hash: v1PhotoHash, note: '旧餐食', mealType: 'dinner', capturedAt: 1000 }] } }))
    const todoCol = await cloud.drive.collection('Toolbox-v1-todo-', { files: {} })
    await todoCol.put('r-' + hash(v1Todo), v1Todo)
    const mealCol = await cloud.drive.collection('Toolbox-v1-meals-', { files: {} })
    await mealCol.put('b-' + v1PhotoHash, v1Photo)
    await mealCol.put('r-' + hash(v1Meal), v1Meal)

    // Desktop pushes v2 notes (with embedded image blob) and todos.
    const notes = new WorkspaceReplica('notes')
    const tasks = new WorkspaceReplica('todos')
    const dir = (scope: string) => join(root, 'workspace', scope)
    const image = 'data:image/png;base64,aGVsbG8='
    const html = '<p>桌面初稿</p><img src="' + image + '">'
    const meta = { created: 1, updated: 1, deleted: false, order: 1, clock: {} }
    const note = { ...meta, id: 'draft', title: '图文', folder: null, html, history: [], attachments: [] }
    const checkItem = { ...meta, id: 'checkItem', text: '跨端验证', done: false }

    for (const [transport, scope, payload] of [
      [notes, 'notes', { folders: [], notes: [note] }],
      [tasks, 'todos', { todos: [checkItem] }],
    ] as const) {
      expect(await transport.transfer(cloud.drive, dir(scope), 'pull', null)).toEqual([])
      await transport.transfer(cloud.drive, dir(scope), 'push', { schema: 2, scope, ...payload })
    }

    // Android pulls Desktop's snapshot, edits both scopes, pushes back, and tests LegacyDriveImport.
    await android('edit')

    // Desktop pulls Android's edits and confirms exact content & deduplicated image blob.
    expect(await notes.transfer(cloud.drive, dir('notes'), 'pull', null)).toEqual([
      { schema: 2, scope: 'notes', folders: [], notes: [{ ...note, title: '手机改稿', updated: 2 }] },
    ])
    expect(await tasks.transfer(cloud.drive, dir('todos'), 'pull', null)).toEqual([
      { schema: 2, scope: 'todos', todos: [{ ...checkItem, done: true, updated: 2 }] },
    ])
    expect(cloud.records.filter(row => row.name.startsWith('Toolbox-v2-notes-b-'))).toHaveLength(1)

    // Desktop also verifies legacy cloud import read works cleanly.
    const legacy = await readLegacyCloud(cloud.drive, join(root, 'legacy'), ['todo', 'meals'])
    expect(Object.keys(legacy).some(key => key.startsWith('Toolbox-v1-todo-r-'))).toBe(true)
    expect(Object.keys(legacy).some(key => key.startsWith('Toolbox-v1-meals-r-'))).toBe(true)
  } finally {
    cloud.close()
  }
}, 240000)
