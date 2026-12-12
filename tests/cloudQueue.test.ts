import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { CloudAdapter } from '@toolbox/sdk'
import { Cloud } from '../apps/host/src/main/cloud'
import { Drive, DriveIssue, hash, InvalidData } from '../apps/host/src/main/drive'
import { Replica } from '../apps/host/src/main/replica'
import { CloudSettings } from '../apps/host/src/renderer/CloudSettings'
import { deferred, scratch } from './support'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function fixture() {
  vi.useFakeTimers()
  const root = await scratch(), account = hash('test')
  const enabled = ['meals', 'todo']
  await writeFile(join(root, 'settings.json'), JSON.stringify({ account, enabled }))
  const adapters = enabled.map(id => ({ id, title: id === 'meals' ? '饮食与照片' : '待办与积分' } as CloudAdapter))
  const vault = { get: async () => '{}', set: vi.fn(), delete: vi.fn() }
  const cloud = new Cloud(root, vault, () => adapters, vi.fn(), vi.fn(), vi.fn())
  const connect = vi.spyOn(Drive.prototype, 'identify').mockResolvedValue(account)
  const run = vi.spyOn(Replica.prototype, 'run').mockResolvedValue()
  vi.spyOn(Replica.prototype, 'status').mockResolvedValue({ success: 123, history: [], detailPending: false })
  await cloud.load()
  await cloud.start()
  await cloud.sync()
  run.mockClear()
  connect.mockClear()
  return { cloud, run, connect }
}

it('returns committed data before exports finish and drains cancelled exports before the next write', async () => {
  const { cloud, run } = await fixture()
  vi.mocked(Replica.prototype.status).mockResolvedValueOnce({ success: 123, history: [], detailPending: true })
  const cancelled = deferred(), drained = deferred()
  vi.spyOn(Replica.prototype, 'exportDetails').mockImplementationOnce(async drive => {
    drive.signal.addEventListener('abort', () => cancelled.resolve(), { once: true })
    await drained.promise
    drive.signal.throwIfAborted()
  })
  await cloud.sync('meals')
  expect(cloud.view.running).toBeUndefined()
  expect(cloud.view.rows[0]?.detailPending).toBe(true)
  const next = cloud.sync()
  await cancelled.promise
  expect(run).toHaveBeenCalledTimes(1)
  drained.resolve()
  await next
  expect(run).toHaveBeenCalledTimes(3)
  expect(cloud.view.error).toBeUndefined()
  cloud.stop()
})

it('reports a provider outage separately from business success and pauses other exports', async () => {
  const { cloud } = await fixture()
  vi.mocked(Replica.prototype.status).mockResolvedValue({ success: 123, history: [], detailPending: true })
  const details = vi.spyOn(Replica.prototype, 'exportDetails').mockResolvedValue(new DriveIssue('Google Drive 暂时不可用（503）', true))
  await cloud.sync()
  expect(details).toHaveBeenCalledTimes(1)
  expect(cloud.view.error).toBeUndefined()
  const html = renderToStaticMarkup(createElement(CloudSettings, { state: cloud.view }))
  expect(html).toContain('数据已同步，云端明细待更新')
  expect(html).toContain('Google Drive 暂时不可用（503）')
  expect(html).not.toContain('同步失败')
  cloud.stop()
})

it('preserves the edit deadline across a meals-only sync, then returns to the 180 second poll', async () => {
  const { cloud, run } = await fixture()
  cloud.edited()
  await vi.advanceTimersByTimeAsync(1000)
  await cloud.sync('meals')
  expect(cloud.view.pending).toBe(true)
  await vi.advanceTimersByTimeAsync(1499)
  expect(run).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(run).toHaveBeenCalledTimes(3)
  expect(cloud.view.pending).toBe(false)
  await vi.advanceTimersByTimeAsync(179999)
  expect(run).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(run).toHaveBeenCalledTimes(5)
  cloud.stop()
})

it('drains edits that arrived during a slow pass once, without queuing duplicate focus events', async () => {
  const { cloud, run } = await fixture()
  const gate = deferred()
  run.mockReturnValueOnce(gate.promise)
  const first = cloud.sync()
  cloud.edited()
  cloud.edited()
  expect(cloud.sync()).toBe(first)
  await vi.advanceTimersByTimeAsync(5000)
  expect(run).toHaveBeenCalledTimes(1)
  gate.resolve()
  await first
  expect(cloud.view.pending).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect(run).toHaveBeenCalledTimes(4)
  expect(cloud.view.pending).toBe(false)
  cloud.stop()
})

it('coalesces explicit retries during a run and cancels queued work when stopped', async () => {
  const { cloud, run } = await fixture()
  const gate = deferred()
  run.mockReturnValueOnce(gate.promise)
  const first = cloud.sync()
  const retries = [cloud.command('sync', ['todo']), cloud.command('sync', ['todo'])]
  gate.resolve()
  await Promise.all([first, ...retries])
  expect(run).toHaveBeenCalledTimes(3)
  const next = deferred(), entered = deferred()
  run.mockImplementationOnce(() => { entered.resolve(); return next.promise })
  const second = cloud.sync()
  await entered.promise
  const queued = cloud.command('sync')
  cloud.stop()
  next.resolve()
  await Promise.all([second, queued])
  await vi.advanceTimersByTimeAsync(180000)
  expect(run).toHaveBeenCalledTimes(4)
})

it('keeps unsent edits after connection failure and a successful retry of only one group', async () => {
  const { cloud, connect, run } = await fixture()
  cloud.edited()
  connect.mockRejectedValueOnce(new TypeError('fetch failed'))
  await vi.advanceTimersByTimeAsync(2500)
  expect(cloud.view.error).toContain('连接失败')
  await cloud.sync('meals')
  expect(cloud.view.pending).toBe(true)
  await vi.advanceTimersByTimeAsync(29999)
  expect(run).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(run).toHaveBeenCalledTimes(3)
  expect(cloud.view.pending).toBe(false)
  cloud.stop()
})

it('reports individual group errors separately from pending edits and clears on retry', async () => {
  const { cloud, run } = await fixture()
  run.mockRejectedValueOnce(new DriveIssue('Google Drive 拒绝访问（403）'))
    .mockRejectedValueOnce(Object.assign(new Error('private path'), { code: 'ENOSPC' }))
  await cloud.sync()
  expect(cloud.view.pending).toBe(false)
  const html = renderToStaticMarkup(createElement(CloudSettings, { state: {
    ...cloud.view, rows: [...cloud.view.rows, { id: 'habits', title: '习惯与反思', enabled: true, success: 123, history: [] }],
  } }))
  expect(html).toContain('饮食与照片、待办与积分同步失败')
  expect(html).toContain('Google Drive 拒绝访问（403）')
  for (const name of ['饮食与照片', '待办与积分', '习惯与反思']) expect(html).toContain(`aria-label="${name}"`)
  expect(html).toContain('待办与积分 · 本机空间不足，请释放空间后重试')
  expect(html).not.toMatch(/private path|有更改待同步/)
  run.mockRejectedValueOnce(new InvalidData())
  await cloud.command('sync', ['meals'])
  expect(cloud.view.rows[0]?.error).toContain('同步记录')
  expect(cloud.view.rows[1]?.error).toContain('本机空间不足')
  await vi.advanceTimersByTimeAsync(30000)
  expect(cloud.view.rows.every(row => !row.error)).toBe(true)
  expect(cloud.view.pending).toBe(false)
  cloud.stop()
})
