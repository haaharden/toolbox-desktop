import { expect, it, vi } from 'vitest'
import type { CloudAdapter } from '@toolbox/sdk'
import { Drive, DriveIssue } from '../apps/host/src/main/drive'
import { Replica } from '../apps/host/src/main/replica'
import { privateDrive } from './fixtures/privateDrive'
import { scratch } from './support'

vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }))

async function setup() {
  const records: { name: string; id: string; bytes: Buffer }[] = []
  const space = privateDrive(records)
  const drive = new Drive(async () => 'synthetic', new AbortController().signal, async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'test'}})
    return space.send(url, init?.method ?? 'GET', Buffer.from((init?.body as Uint8Array) ?? []), new Headers(init?.headers).get('If-Match'))
  })
  await drive.identify()
  const device = async () => {
    const state = { active: false, data: { count: 0 }, actions: 0 }
    const adapter: CloudAdapter = {
      id: 'todo', title: 'test', describe: () => 'test', snapshot: async () => state.data,
      reconcile: async (local, heads, _first, _files, restore) => restore ?? (state.data.count ? local : heads[0] ?? local),
      apply: async (_before, next, check) => { check(); return state.data = next as typeof state.data },
      dotEnabled: () => state.active,
      receiveDot(data, requestId, known) {
        if (!requestId || known.has(requestId)) return {data, receipts: []}
        state.actions++
        if (requestId === 'rejected') return {data, receipts: [{requestId, action: 'todo_add', status: 'rejected', code: 'invalid'}]}
        return { data: {count: (data as typeof state.data).count + 1},
          receipts: [{requestId, action: 'todo_add', status: 'applied', id: 'new-id'}] }
      },
    }
    return {state, replica: new Replica(await scratch(), adapter)}
  }
  const receipt = () => space.catalog.find(f => f.name === 'Toolbox Dot 回执-todo.txt')?.bytes.toString()
  return { records, device, drive, receipt, inbox: vi.spyOn(drive, 'dotInbox').mockResolvedValue('request1') }
}

it('retains receipts across restore and disabled writes, without replaying on a new device', async () => {
  const { drive, records, device, inbox, receipt } = await setup()
  const { state, replica } = await device()
  await replica.run(drive)
  expect(inbox).not.toHaveBeenCalled()
  expect(receipt()).toBeUndefined()
  const before = (await replica.status()).history[0]!.digest
  state.active = true
  await replica.run(drive)
  expect(state.data.count).toBe(1)
  expect(receipt()).toBe('{"action":"todo_add","id":"new-id","requestId":"request1","status":"applied"}\n')
  await replica.run(drive, before)
  expect(state.data.count).toBe(0)
  expect(inbox).toHaveBeenCalledTimes(1)
  await replica.run(drive)
  expect(state.actions).toBe(1)
  state.active = false
  state.data = {count: 5}
  await replica.run(drive)
  const second = await device(), uploads = records.length
  second.state.active = true
  await second.replica.run(drive)
  expect(second.state.actions).toBe(0)
  expect(second.state.data.count).toBe(5)
  expect(records.length).toBe(uploads)
})

it('publishes rejection-only changes and retries a failed receipt without rerunning the command', async () => {
  const { drive, records, device, inbox, receipt } = await setup()
  const { state, replica } = await device()
  state.active = true
  inbox.mockResolvedValue('')
  await replica.run(drive)
  expect(receipt()).toBe('')
  const before = records.length
  inbox.mockResolvedValue('rejected')
  vi.spyOn(drive, 'detail').mockRejectedValueOnce(new DriveIssue('retry'))
  await replica.run(drive)
  expect(records.length).toBe(before + 1)
  expect((await replica.status()).detailPending).toBe(true)
  await replica.run(drive)
  expect(receipt()).toContain('"status":"rejected"')
  expect(state.actions).toBe(1)
  expect((await replica.status()).detailPending).toBe(false)
  expect(records.length).toBe(before + 1)
})

it('keeps ordinary sync available when the inbox fails or is switched off during download', async () => {
  const { drive, records, device, inbox } = await setup()
  const { state, replica } = await device()
  state.active = true
  inbox.mockRejectedValueOnce(new DriveIssue('ambiguous'))
  await replica.run(drive)
  expect(replica.inboxIssue).toBe('ambiguous')
  expect(records).toHaveLength(1)
  state.data = {count: 9}
  inbox.mockImplementationOnce(async () => { state.active = false; return 'request1' })
  await replica.run(drive)
  expect(replica.inboxIssue).toBeUndefined()
  expect(state.actions).toBe(0)
  expect(records).toHaveLength(2)
  expect(state.data.count).toBe(9)
})
