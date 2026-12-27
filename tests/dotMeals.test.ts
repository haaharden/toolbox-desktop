import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { PluginActionBus, type PluginHostContext } from '@toolbox/sdk'
import plugin from '../plugins/todo/src/main'
import { MealStore } from '../plugins/todo/src/meals/main'
import { consumeMealInbox } from '../plugins/todo/src/meals/main/dotInbox'
import { data, merge } from '../plugins/todo/src/meals/main/model'
import type { Meal, MealData } from '../plugins/todo/src/meals/shared'
import { scratch } from './support'

const image = Buffer.from([255, 216, 5, 255, 217])
const hash = createHash('sha256').update(image).digest('hex')
const row: Meal = {
  id: 'dinner_01', fileStem: 'dinner-1820', dateKey: '2026-12-27', mealType: 'dinner',
  capturedAt: 100, hash, note: '鱼\r\n  米饭', analysis: null, updatedAt: 101, deletedAt: null, zone: 'Asia/Shanghai',
}
const cmd = {
  action: 'meal_analysis', requestId: 'dinner-01', id: row.id, hash, expected: row.updatedAt,
  summary: '  清蒸鱼\r\n配米饭  ', foods: [' 鱼 ', '米饭'], riskLevel: 'unknown',
}
const lines = (...values: unknown[]) => values.map(v => JSON.stringify(v)).join('\r\n')

it('attaches one unconfirmed analysis, deduplicates on replay and leaves source clocks intact', () => {
  const original = data([row])
  const source = '\uFEFF{bad\nnull\r' + lines(
    { ...cmd, requestId: 'bad:id' }, { ...cmd, action: 'todo_add' },
    { ...cmd, requestId: 'already-seen' }, cmd, cmd, { ...cmd, requestId: 'dinner-02' },
  )
  const result = consumeMealInbox(original, source, new Set(['already-seen']), 120)
  expect(result.receipts).toEqual([
    { requestId: 'dinner-01', action: cmd.action, status: 'applied', id: row.id },
    { requestId: 'dinner-02', action: cmd.action, status: 'rejected', code: 'conflict' },
  ])
  const saved = result.data as MealData
  expect(saved.records).toEqual([{ ...row, analysis: {
    version: 1, mealId: row.id, dateKey: row.dateKey, mealType: 'dinner', analyzedAt: 120,
    summary: '清蒸鱼\n配米饭', foods: ['鱼', '米饭'], riskLevel: 'unknown', siboNotes: '', detailMarkdown: '',
    confirmed: false, inputVersion: createHash('sha256').update(hash + '\n鱼 米饭').digest('hex'),
  } }])
  expect(original.records[0]!.analysis).toBeNull()
  expect(consumeMealInbox(saved, lines(cmd), new Set([cmd.requestId]), 140)).toEqual({ data: saved, receipts: [] })
  expect(merge([original, saved])).toEqual(saved)
  expect(merge([saved, original])).toEqual(saved)
  const edited = data([{ ...row, note: '修改备注', updatedAt: 102 }])
  expect(merge([saved, edited])).toEqual(edited)
})

it('rejects malformed payloads before applying the next valid line', () => {
  const patches = [
    { id: '' }, { id: 'a b' }, { expected: -1 }, { expected: 0.1 }, { expected: '101' },
    { expected: Number.MAX_SAFE_INTEGER + 1 }, { hash: hash.toUpperCase() }, { hash: '0'.repeat(63) },
    { riskLevel: 'bad' }, { riskLevel: null }, { riskLevel: 'low ' }, { summary: 1 }, { summary: '  ' },
    { summary: '🥬'.repeat(250) + ' ' }, { foods: '鱼' }, { foods: [] }, { foods: [1] },
    { foods: [''] }, { foods: ['鸡蛋\0'] }, { foods: ['a'.repeat(101)] }, { foods: Array(31).fill('鱼') },
    { siboNotes: null }, { siboNotes: 'a'.repeat(1001) }, { detailMarkdown: 'x'.repeat(4001) },
    { detailMarkdown: 33 }, { confirmed: true }, { note: '覆盖' }, { analysis: {} },
  ]
  const requests = patches.map((patch, i) => ({ ...cmd, ...patch, requestId: 'invalid-' + i }))
  const valid = {
    ...cmd, summary: '🥬'.repeat(250), foods: Array(30).fill('鱼'.repeat(100)),
    riskLevel: 'low', siboNotes: 'a'.repeat(1000), detailMarkdown: 'b'.repeat(4000),
  }
  const result = consumeMealInbox(data([row]), lines(...requests, { ...valid, requestId: 'invalid-0' }, valid), new Set(), 123)
  expect(result.receipts).toEqual([
    ...requests.map(({ requestId }) => ({ requestId, action: cmd.action, status: 'rejected', code: 'invalid' })),
    { requestId: cmd.requestId, action: cmd.action, status: 'applied', id: row.id },
  ])
  expect((result.data as MealData).records[0]!.analysis).toMatchObject({
    riskLevel: 'low', siboNotes: valid.siboNotes, detailMarkdown: valid.detailMarkdown, foods: valid.foods,
  })
})

it('refuses stale, deleted, text-only, non-dinner and already analyzed records', () => {
  const saved = consumeMealInbox(data([row]), lines(cmd), new Set(), 120).data as MealData
  const variants: Meal[] = [
    { ...row, id: 'another' }, { ...row, updatedAt: 102 }, { ...row, hash: '0'.repeat(64) },
    { ...row, deletedAt: 102, hash: null }, { ...row, fileStem: 'card-dinner-1820' },
    { ...row, mealType: 'breakfast' }, { ...row, mealType: 'lunch' }, { ...row, mealType: 'snack' },
    saved.records[0]!, { ...row, analysis: { ...saved.records[0]!.analysis!, confirmed: true } },
  ]
  for (const item of variants) {
    const doc = data([item])
    const result = consumeMealInbox(doc, lines(cmd), new Set(), 140)
    expect(result.receipts).toEqual([{ requestId: cmd.requestId, action: cmd.action, status: 'rejected', code: 'conflict' }])
    expect(result.data).toBe(doc)
  }
})

it('requires the active meals group, inbox opt-in and a full view for every read and persists to the existing dinner', async () => {
  let active = true
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir: await scratch(), actions: new PluginActionBus(),
    emit: vi.fn(), notify: vi.fn(), registerHotkey: () => true, unregisterHotkeys: vi.fn(),
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    cloud: {
      active: (id: string) => active && id === 'meals', owns: (id: string) => id === 'meals',
      edited: vi.fn(), open: vi.fn(), sync: async () => {},
    },
  } satisfies PluginHostContext
  const invoke = (method: string, value?: unknown) => plugin.rpc![method]!(value, ctx)
  expect(new MealStore(ctx, ctx.dataDir).adapter().dotEnabled!()).toBe(false)
  try {
    await plugin.onActivate(ctx)
    const adapter = plugin.cloud!(ctx).find(a => a.id === 'meals')!
    await invoke('saveMeal', { mealType: 'dinner', note: row.note, jpeg: image.toString('base64') })
    const before = await adapter.snapshot() as MealData
    const meal = before.records[0]!
    const text = lines({ ...cmd, id: meal.id, expected: meal.updatedAt })
    const receive = () => adapter.receiveDot!(before, text, new Set())
    const paused = () => {
      expect(adapter.dotEnabled!()).toBe(false)
      expect(receive()).toEqual({ data: before, receipts: [] })
    }
    paused()
    ctx.cloud.edited.mockClear()
    await invoke('configure', { dotDriveEnabled: true })
    expect(ctx.cloud.edited).toHaveBeenCalledOnce()
    active = false
    paused()
    active = true
    await invoke('configure', { tasksFolded: true })
    paused()
    await invoke('configure', { lifeOnly: true })
    paused()
    await invoke('configure', { lifeOnly: false })
    expect(adapter.dotEnabled!()).toBe(true)
    const result = receive()
    expect(result.receipts[0]?.status).toBe('applied')
    expect(meal.analysis).toBeNull()
    await adapter.apply(before, result.data, () => {})
    expect(await adapter.snapshot()).toEqual(result.data)
    expect(await invoke('pendingMealIds')).toEqual([])
    expect(await invoke('mealPhoto', hash)).toBe(image.toString('base64'))
    expect(adapter.details!(result.data)[0]!.content).toContain('"confirmed":false')
    await invoke('configure', { dotDriveEnabled: false })
    paused()
  } finally {
    await plugin.onDeactivate!()
  }
})
