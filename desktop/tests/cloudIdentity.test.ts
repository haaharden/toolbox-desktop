import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { CloudAdapter } from '@toolbox/sdk'
import { Cloud } from '../apps/host/src/main/cloud'
import { Drive, hash, NeedsLogin } from '../apps/host/src/main/drive'
import { Replica } from '../apps/host/src/main/replica'
import { deferred, scratch } from './support'

vi.mock('../apps/host/src/main/google', () => ({
  authorize: async () => ({ refreshToken: 'fake-refresh' }),
  refreshToken: async () => ({ access_token: 'fake-access' }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const identity = (permissionId: string, emailAddress?: unknown) => Response.json({ user: { permissionId, emailAddress } })
async function fixture(enabled: string[] = []) {
  vi.useFakeTimers()
  const root = await scratch(), settings = join(root, 'settings.json')
  await writeFile(settings, JSON.stringify({ account: hash('A'), enabled }))
  const vault = { get: async () => JSON.stringify({ refreshToken: 'fake-refresh' }), set: vi.fn(), delete: vi.fn() }
  const requests = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input)
    expect(url.pathname).toBe('/drive/v3/about')
    expect(url.searchParams.get('fields')).toBe('user(permissionId,emailAddress)')
    expect(init.method).toBe('GET')
    return identity('A', 'first@example.test')
  })
  vi.stubGlobal('fetch', requests)
  const run = vi.spyOn(Replica.prototype, 'run').mockResolvedValue()
  vi.spyOn(Replica.prototype, 'status').mockResolvedValue({ success: 123, history: [], detailPending: false })
  const adapter = { id: 'todo', title: '待办与积分' } as CloudAdapter
  const cloud = new Cloud(root, vault, () => [adapter], vi.fn(), vi.fn(), vi.fn())
  await cloud.load()
  await cloud.start()
  return { cloud, vault, requests, run, settings }
}

it('upgrades a stored grant with no enabled groups using one identity request and no business data', async () => {
  const { cloud, requests, run, settings, vault } = await fixture()
  expect(cloud.view.accountTag).toBe(hash('A').slice(0, 10))
  await vi.advanceTimersByTimeAsync(100)
  expect(cloud.view.accountEmail).toBe('first@example.test')
  await cloud.sync()
  await cloud.reconfigure(async () => {})
  await vi.advanceTimersByTimeAsync(360_000)
  expect(requests).toHaveBeenCalledTimes(1)
  expect(run).not.toHaveBeenCalled()
  expect(vault.set).not.toHaveBeenCalled()
  expect(await readFile(settings, 'utf8')).not.toContain('example.test')
  cloud.stop()
})

it('reuses the normal sync identity check and updates only the display label if email changes', async () => {
  const { cloud, requests, run } = await fixture(['todo'])
  await cloud.sync()
  expect(requests).toHaveBeenCalledTimes(1)
  expect(cloud.view.accountEmail).toBe('first@example.test')
  requests.mockResolvedValueOnce(identity('A', 'new@example.test'))
  await cloud.sync()
  expect(cloud.view.accountEmail).toBe('new@example.test')
  requests.mockResolvedValueOnce(identity('A'))
  await cloud.sync()
  expect(cloud.view.accountEmail).toBeUndefined()
  expect(cloud.view.accountTag).toBe(hash('A').slice(0, 10))
  expect(requests).toHaveBeenCalledTimes(3)
  expect(run).toHaveBeenCalledTimes(3)
  expect(cloud.view.error).toBeUndefined()
  cloud.stop()
})

it('keeps only the tag offline and ignores a late identity response on disconnect', async () => {
  const { cloud, requests } = await fixture()
  requests.mockRejectedValueOnce(new TypeError('fetch failed'))
  await cloud.sync()
  expect(cloud.view.accountEmail).toBeUndefined()
  expect(cloud.view.accountTag).toBe(hash('A').slice(0, 10))
  expect(cloud.view.error).toBeUndefined()
  const started = deferred(), gate = deferred()
  requests.mockImplementationOnce(async () => {
    started.resolve()
    await gate.promise
    return identity('A', 'late@example.test')
  })
  const lookup = cloud.sync()
  await started.promise
  const disconnect = cloud.command('disconnect')
  gate.resolve()
  await Promise.all([lookup, disconnect])
  expect(cloud.view.connected).toBe(false)
  expect(cloud.view.accountEmail).toBeUndefined()
  expect(cloud.view.accountTag).toBeUndefined()
  await vi.advanceTimersByTimeAsync(180_000)
  expect(requests).toHaveBeenCalledTimes(2)
  cloud.stop()
})

it('retries an offline lookup automatically but only retries missing metadata explicitly', async () => {
  const { cloud, requests, run } = await fixture()
  requests.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(identity('A'))
  await vi.advanceTimersByTimeAsync(100)
  expect(requests).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(180_000)
  expect(requests).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(360_000)
  expect(requests).toHaveBeenCalledTimes(2)
  expect(cloud.view.accountEmail).toBeUndefined()
  await Promise.all([cloud.command('sync'), cloud.command('sync')])
  expect(cloud.view.accountEmail).toBe('first@example.test')
  expect(requests).toHaveBeenCalledTimes(3)
  expect(run).not.toHaveBeenCalled()
  cloud.stop()
})

it('does not show the proposed account when saving a replacement fails', async () => {
  const { cloud, requests, vault, settings } = await fixture()
  await cloud.sync()
  requests.mockResolvedValueOnce(identity('B', 'uncommitted@example.test'))
  vault.set.mockRejectedValueOnce(Error('private path'))
  await cloud.command('login')
  expect(cloud.view.error).toContain('未完成登录')
  expect(cloud.view.accountTag).toBe(hash('A').slice(0, 10))
  expect(cloud.view.accountEmail).toBe('first@example.test')
  expect(JSON.stringify(cloud.view)).not.toMatch(/private path|uncommitted/)
  expect(JSON.parse(await readFile(settings, 'utf8')).account).toBe(hash('A'))
  cloud.stop()
})

it('rejects account drift before any business request and reconnects without carrying over consent', async () => {
  const { cloud, requests, run, settings, vault } = await fixture(['todo'])
  await cloud.sync()
  requests.mockResolvedValueOnce(identity('B', 'other@example.test'))
  await cloud.sync()
  expect(run).toHaveBeenCalledTimes(1)
  expect(cloud.view.needsLogin).toBe(true)
  expect(cloud.view.accountEmail).toBeUndefined()
  expect(cloud.view.error).toContain('重新连接')
  expect(JSON.stringify(cloud.view)).not.toContain('example.test')
  await cloud.reconfigure(async () => {})
  await cloud.command('sync')
  await vi.advanceTimersByTimeAsync(180_000)
  expect(requests).toHaveBeenCalledTimes(2)
  expect(vault.set).not.toHaveBeenCalled()
  expect(cloud.view.needsLogin).toBe(true)
  requests.mockResolvedValueOnce(identity('B', 'other@example.test'))
  await cloud.command('login')
  expect(cloud.view.needsLogin).toBe(false)
  expect(cloud.view.accountEmail).toBe('other@example.test')
  expect(cloud.view.accountTag).toBe(hash('B').slice(0, 10))
  expect(cloud.view.switching).toBe(true)
  expect(cloud.view.rows.every(row => !row.enabled)).toBe(true)
  expect(await readFile(settings, 'utf8')).not.toContain('example.test')
  expect(JSON.stringify(vault.set.mock.calls)).not.toContain('example.test')
  await cloud.command('disconnect')
  expect(cloud.view.accountEmail).toBeUndefined()
  cloud.stop()
})

it('clears the displayed email when authorization expires during an optional export', async () => {
  const { cloud } = await fixture(['todo'])
  vi.mocked(Replica.prototype.status).mockResolvedValue({ success: 123, history: [], detailPending: true })
  vi.spyOn(Replica.prototype, 'exportDetails').mockRejectedValueOnce(new NeedsLogin())
  await cloud.sync()
  expect(cloud.view.accountEmail).toBeUndefined()
  expect(cloud.view.needsLogin).toBe(true)
  expect(cloud.view.rows[0]?.success).toBe(123)
  cloud.stop()
})

it('ignores a missing or malformed display label without weakening permission ID checks', async () => {
  for (const label of [null, {}, '', 'bad', 'bad\nlabel@example.test', 'a@b@example.test']) {
    const drive = new Drive(async () => 'fake-access', new AbortController().signal, async () => identity('A', label))
    expect(await drive.identify(hash('A'))).toBe(hash('A'))
    expect(drive.accountEmail).toBeUndefined()
  }
  const drive = new Drive(async () => 'fake-access', new AbortController().signal, async () => identity('A', 'valid@example.test'))
  await drive.identify()
  await expect(drive.identify(hash('B'))).rejects.toBeInstanceOf(NeedsLogin)
  expect(drive.accountEmail).toBeUndefined()
})
