import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { CloudFiles, PluginHostContext } from '@toolbox/sdk'
import meals from '../plugins/meals/src/main'
import { decode, details, merge } from '../plugins/meals/src/main/model'
import type { Meal, MealData } from '../plugins/meals/src/shared'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const capture = { capturedAt: 1797012000000, mealType: 'dinner', note: '晚餐', jpeg: Buffer.from([255,216,1,255,217]).toString('base64') }
const image = Buffer.from(capture.jpeg, 'base64')
const hash = createHash('sha256').update(image).digest('hex')
const phone = {
  version: 1,
  records: [{ id: 'mealone', dateKey: '2026-12-11', mealType: 'dinner', capturedAt: capture.capturedAt,
    fileStem: 'dinner-1800-mealone', hash, note: '晚餐', analysis: {
      version: 1, mealId: 'mealone', dateKey: '2026-12-11', mealType: 'dinner', analyzedAt: capture.capturedAt + 1,
      summary: '一碗面', foods: ['青菜', '面条'], riskLevel: 'unknown', siboNotes: '', detailMarkdown: '记录',
      confirmed: true, inputVersion: 'phone',
    }, updatedAt: capture.capturedAt, deletedAt: null, zone: 'Asia/Shanghai' }],
} satisfies MealData

async function device() {
  const dataDir = await mkdtemp(join(tmpdir(), 'toolbox-meals-'))
  roots.push(dataDir)
  const edited = vi.fn(), emit = vi.fn()
  const ctx = { dataDir, emit, cloud: { active: () => true, edited } } as unknown as PluginHostContext
  await meals.onActivate(ctx)
  const adapter = meals.cloud!(ctx)[0]!
  const rpc = async (name: string, payload?: unknown) => meals.rpc![name]!(payload, ctx)
  return { dataDir, ctx, edited, emit, rpc, adapter,
    list: async () => await rpc('list') as Meal[],
    sync: async (heads: unknown[], files: CloudFiles, first = false, restore?: unknown) => {
      const before = await adapter.snapshot()
      const result = await adapter.reconcile(before, heads, first, files, restore)
      return await adapter.apply(before, result, files.check) as MealData
    } }
}
function drive() {
  const entries = new Map<string, Uint8Array>()
  const put = vi.fn(async (k: string, bytes: Uint8Array) => { entries.set(k, bytes) })
  const read = vi.fn(async (k: string) => {
    const bytes = entries.get(k)
    if (!bytes) throw Error('missing')
    return bytes
  })
  return { entries, read, put, names: () => [...entries.keys()], check: vi.fn(), preserve: vi.fn() }
}

it('accepts Android records, keeps the analysis and exports an identical daily detail', async () => {
  const a = await device(), cloud = drive()
  cloud.entries.set('b-' + hash, image)
  expect(await a.sync([phone], cloud, true)).toEqual(phone)
  expect(a.edited).not.toHaveBeenCalled()
  expect(cloud.preserve).toHaveBeenCalledOnce()
  expect(await a.rpc('photo', hash)).toBe(capture.jpeg)
  expect(details(phone)).toEqual([{ path: ['饮食', '2026-12'], key: 'meal.2026-12-11', title: '2026-12-11.txt',
    content: '按餐次 ID 读取，未记录不等于未进餐。旧资料可能缺少时区。\n' + JSON.stringify(phone.records[0]) }])
  expect(await a.sync([phone], cloud)).toEqual(phone)
  expect(cloud.read).toHaveBeenCalledOnce()
  expect(cloud.put).not.toHaveBeenCalled()
  await a.rpc('save', { ...phone.records[0], note: '配青菜' })
  expect((await a.list())[0]?.analysis).toEqual(phone.records[0]!.analysis)
  await a.rpc('save', { ...(await a.list())[0], jpeg: Buffer.from([255,216,2,255,217]).toString('base64') })
  expect((await a.list())[0]?.analysis).toBeNull()
  expect(a.edited).toHaveBeenCalledTimes(2)
})

it('persists offline edits, deduplicates JPEGs, propagates deletes and restores a backup', async () => {
  const a = await device(), b = await device(), cloud = drive()
  await Promise.all([a.rpc('save', capture), a.rpc('save', { ...capture, note: '第二份' })])
  const saved = await a.sync([], cloud, true)
  expect(saved.records).toHaveLength(2)
  expect(cloud.put).toHaveBeenCalledOnce()
  const original = saved.records[0]!
  expect(original.id).toMatch(/^[a-f0-9]{32}$/)
  expect(original.fileStem).toMatch(/^dinner-\d{4}-[a-f0-9]{32}$/)
  expect(await b.sync([saved], cloud, true)).toEqual(saved)
  expect(await b.rpc('photo', hash)).toBe(capture.jpeg)
  await b.rpc('save', { ...original, note: '新备注', mealType: 'lunch' })
  await expect(b.rpc('delete', original)).rejects.toThrow('已更改')
  const edited = await b.sync([saved], cloud)
  const current = edited.records[0]!
  expect(current.note).toBe('新备注')
  expect(current.mealType).toBe('lunch')
  await b.rpc('delete', current)
  const deleted = await b.sync([edited], cloud)
  expect(deleted.records[0]?.deletedAt).toEqual(deleted.records[0]?.updatedAt)
  expect(deleted.records[0]?.hash).toBeNull()
  await a.sync([edited, deleted], cloud)
  expect(await a.list()).toHaveLength(1)
  expect((await meals.cloud!({ ...a.ctx })[0]!.snapshot())).toEqual(deleted)
  expect(await a.sync([deleted], cloud, false, saved)).toEqual(saved)
  expect(cloud.put).toHaveBeenCalledOnce()
})

it('agrees with Android for tied clocks, including confirmed analysis, note changes and deletion', () => {
  const alt = (changes: Partial<Meal>) => decode({ version: 1, records: [{ ...phone.records[0], ...changes }] })
  const newerAnalysis = alt({ analysis: { ...phone.records[0]!.analysis, confirmed: false, analyzedAt: Date.now() + 100 } })
  expect(merge([newerAnalysis, phone])).toEqual(phone)
  const changed = alt({ note: '调整', updatedAt: capture.capturedAt + 5, analysis: null })
  expect(merge([changed, phone])).toEqual(changed)
  const deleted = alt({ deletedAt: capture.capturedAt, hash: null })
  expect(merge([deleted, phone])).toEqual(deleted)
  const quote = alt({ note: '"' }), newline = alt({ note: '\n' })
  expect(merge([quote, newline])).toEqual(quote)
  expect(merge([newline, quote])).toEqual(quote)
})

it('rejects invalid images and paths, repairs corrupt files and refuses stale or cancelled commits', async () => {
  const a = await device(), cloud = drive()
  await expect(a.rpc('photo', '../other')).rejects.toThrow()
  await expect(a.rpc('save', { ...capture, jpeg: 'eA==' })).rejects.toThrow()
  await expect(a.sync([phone], cloud)).rejects.toThrow('missing')
  cloud.entries.set('b-' + hash, Buffer.from([255, 216, 255, 217]))
  await expect(a.sync([phone], cloud)).rejects.toThrow('校验失败')
  expect(await a.list()).toEqual([])
  cloud.entries.set('b-' + hash, image)
  await a.sync([phone], cloud)
  await writeFile(join(a.dataDir, hash + '.jpg'), 'broken')
  await a.sync([phone], cloud)
  expect(await a.rpc('photo', hash)).toBe(capture.jpeg)
  await expect(a.adapter.apply(phone, { version: 1, records: [] }, () => { throw Error('cancel') })).rejects.toThrow('cancel')
  await a.rpc('save', { ...phone.records[0], note: '本机更改' })
  await expect(a.adapter.apply(phone, phone, cloud.check)).rejects.toThrow('已更改')
  expect((await a.list())[0]?.note).toBe('本机更改')
  expect(() => decode({ version: 1, records: [{ ...phone.records[0], hash: '../file' }] })).toThrow()
})

it('checks the remote photo when restoring from a valid archive with an empty cache', async () => {
  const a = await device(), cloud = drive()
  const key = 'b-' + hash
  cloud.entries.set(key, Buffer.from([255, 216, 2, 255, 217]))
  const files = { ...cloud, recover: async () => image }
  await expect(a.sync([], files, false, phone)).rejects.toThrow('云端餐照校验失败')
  expect(await a.list()).toEqual([])
  expect(cloud.put).not.toHaveBeenCalled()
  cloud.entries.set(key, image)
  expect(await a.sync([], files, false, phone)).toEqual(phone)
  expect(await a.rpc('photo', hash)).toBe(capture.jpeg)
})

it('refuses to publish invalid UTF-8 in a local note', async () => {
  const a = await device(), cloud = drive()
  const bytes = Buffer.from(JSON.stringify(phone))
  bytes[bytes.indexOf('晚餐')] = 0xff
  await writeFile(join(a.dataDir, 'meals.json'), bytes)
  await expect(a.sync([], cloud, true)).rejects.toThrow()
  expect(cloud.put).not.toHaveBeenCalled()
})
