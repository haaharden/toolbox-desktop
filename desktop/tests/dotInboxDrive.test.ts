import { expect, it, vi } from 'vitest'
import { Drive, DriveIssue, type Index } from '../apps/host/src/main/drive'
import { privateDrive } from './fixtures/privateDrive'

vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }))

async function setup() {
  const space = privateDrive([])
  const index: Index = {files:{}}
  const intercept = vi.fn<(url: URL) => Response | undefined>()
  const drive = new Drive(async () => 'synthetic', new AbortController().signal, async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'test'}})
    const response = intercept(url)
    if (response) return response
    return space.send(url, init?.method ?? 'GET', Buffer.from((init?.body as Uint8Array) ?? []),
      new Headers(init?.headers).get('If-Match'))
  })
  await drive.identify()
  return {drive, index, intercept, catalog:space.catalog}
}

it('provisions one native inbox, pins it and reads edits without rewriting the document', async () => {
  const {drive, index, catalog, intercept} = await setup()
  expect(await Promise.all([drive.dotInbox(index), drive.dotInbox(index)])).toEqual(['', ''])
  expect(catalog.map(f => f.name)).toEqual(['Toolbox', 'Dot', 'Toolbox Dot 收件箱'])
  const doc = catalog[2]!
  expect(catalog[1]!.parents).toEqual([catalog[0]!.id])
  expect(doc).toMatchObject({parents:[catalog[1]!.id], mimeType:'application/vnd.google-apps.document',
    appProperties:{tb:'dot.inbox.v1'}, bytes:Buffer.alloc(0)})
  expect(index.pins?.['dot.inbox.v1']).toBe(doc.id)
  const text = '\ufeff第一行\r\n新待办 📝\r\n'
  doc.bytes = Buffer.from(text)
  expect(await drive.dotInbox(index)).toBe(text)
  expect(doc.bytes.toString()).toBe(text)
  const url = intercept.mock.calls.at(-1)![0]
  expect(url.pathname).toBe('/drive/v3/files/' + doc.id + '/export')
  expect(url.searchParams.get('mimeType')).toBe('text/plain')
})

it('rechecks an empty first listing before creating a second device’s folder or document', async () => {
  const {drive, index, catalog, intercept} = await setup()
  await drive.dotInbox(index)
  const pending = new Set(['Dot', 'Toolbox Dot 收件箱'])
  intercept.mockImplementation(url => {
    const name = url.searchParams.get('q')?.match(/name = '([^']+)'/)?.[1]
    if (name && pending.delete(name)) return Response.json({files:[]})
  })
  expect(await drive.dotInbox({files:{}})).toBe('')
  expect(pending.size).toBe(0)
  expect(catalog).toHaveLength(3)
})

it('refuses shared, moved, replaced, foreign, ambiguous or wrong-format inboxes before export', async () => {
  const {drive, index, catalog, intercept} = await setup()
  await drive.dotInbox(index)
  const doc = catalog[2]!
  intercept.mockClear()
  for (const change of [{shared:true}, {parents:['elsewhere']}, {id:'replacement'},
    {appProperties:{tb:'other'}}, {mimeType:'text/plain'}]) {
    catalog[2] = {...doc, ...change}
    await expect(drive.dotInbox(index)).rejects.toBeInstanceOf(DriveIssue)
  }
  catalog[2] = doc
  catalog.push({...doc, id:'duplicate'})
  await expect(drive.dotInbox(index)).rejects.toThrow('多个')
  expect(intercept.mock.calls.some(([url]) => url.pathname.endsWith('/export'))).toBe(false)
})

it('accepts 1 MiB, cancels overlong streams and rejects malformed UTF-8 or provider errors', async () => {
  const {drive, index, catalog, intercept} = await setup()
  await drive.dotInbox(index)
  const doc = catalog[2]!
  doc.bytes = Buffer.alloc(1024 * 1024, 0x61)
  expect((await drive.dotInbox(index)).length).toBe(doc.bytes.length)
  const cancel = vi.fn()
  intercept.mockImplementation(url => url.pathname.endsWith('/export') ? new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(doc.bytes))
      controller.enqueue(new Uint8Array([0x61]))
    },
    cancel,
  })) : undefined)
  await expect(drive.dotInbox(index)).rejects.toThrow('1 MiB')
  expect(cancel).toHaveBeenCalledOnce()
  intercept.mockReset()
  doc.bytes = Buffer.from([0xe2, 0x82])
  await expect(drive.dotInbox(index)).rejects.toThrow('UTF-8')
  intercept.mockImplementation(url => url.pathname.endsWith('/export') ? new Response('private', {status:403}) : undefined)
  await expect(drive.dotInbox(index)).rejects.toThrow(/^Google Drive 拒绝访问（403），请核对账号和应用授权$/)
})

const receipt = (requestId:string, status:string, id:string) =>
  JSON.stringify({action:'todo.add', id, requestId, status}) + '\n'

it('keeps newer receipts when a stale device sees a fresh Drive ETag', async () => {
  const {drive, index, catalog, intercept} = await setup()
  const second: Index = {files:{}}
  const write = (state:Index, text:string) =>
    drive.detail(state, ['Dot'], 'dot.receipts.todo', 'Toolbox Dot 回执-todo.txt', text)
  const initial = receipt('request_1','rejected','a')
  const applied = receipt('request_1','applied','z')
  const extra = receipt('request_2','applied','b')
  await write(index, '')
  await write(index, initial)
  await write(second, applied + extra)
  const file = catalog[2]!
  intercept.mockClear()
  for (const stale of ['', applied, initial + extra, applied + receipt('request_2','applied','c'),
    applied + extra + extra, applied + extra + 'not-json\n']) {
    await expect(write(index, stale)).rejects.toThrow('回执')
    expect(file.bytes.toString()).toBe(applied + extra)
  }
  expect(intercept.mock.calls.some(([url]) => url.pathname.includes('/drive/v2/'))).toBe(false)
  const winner = applied + receipt('request_2','applied','a')
  await write(index, winner)
  expect(file.bytes.toString()).toBe(winner)
})

it('rejects a receipt download whose bytes no longer match the verified listing', async () => {
  const {drive, index, catalog, intercept} = await setup()
  const write = (text:string) =>
    drive.detail(index, ['Dot'], 'dot.receipts.habits', 'Toolbox Dot 回执-habits.txt', text)
  const first = receipt('request_1','applied','z')
  await write(first)
  intercept.mockImplementation(url => url.searchParams.get('alt') === 'media' ? new Response('') : undefined)
  await expect(write(first + receipt('request_2','applied','a'))).rejects.toThrow('同步期间发生变化')
  expect(catalog[2]!.bytes.toString()).toBe(first)
})
