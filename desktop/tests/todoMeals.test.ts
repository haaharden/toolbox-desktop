import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PluginActionBus, type PluginHostContext } from '@toolbox/sdk'
import todo from '../plugins/todo/src/main'
import type { Meal } from '../plugins/todo/src/meals/shared'
import { scratch } from './support'

async function profile() {
  const enabled = new Set(['todo', 'habits'])
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir: await scratch(), actions: new PluginActionBus(),
    emit: vi.fn(), notify: vi.fn(), registerHotkey: () => true, unregisterHotkeys: vi.fn(),
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    cloud: {
      active: (id: string) => enabled.has(id), owns: (id: string) => enabled.has(id),
      edited: vi.fn(), open: vi.fn(), sync: async () => {},
    },
  } satisfies PluginHostContext
  const invoke = (method: string, value?: unknown) => todo.rpc![method]!(value, ctx)
  return { ctx, invoke, enabled }
}

const capture = { mealType: 'dinner', note: '晚餐备注', jpeg: Buffer.from([255,216,1,255,217]).toString('base64') }

it('keeps meal records and sync selection independent inside the todo plugin', async () => {
  const { ctx, invoke, enabled } = await profile()
  try {
    await todo.onActivate(ctx)
    const adapters = todo.cloud!(ctx)
    expect(adapters.map(a => a.id)).toEqual(['todo', 'habits', 'meals', 'diet', 'articles', 'symptoms', 'focus'])
    const [tasks, habits, meals] = adapters
    await invoke('saveTodo', { text: '买菜' })
    const before = await Promise.all([tasks!.snapshot(), habits!.snapshot()])
    ctx.cloud.edited.mockClear()
    await invoke('saveMeal', capture)
    expect(ctx.cloud.edited).not.toHaveBeenCalled()
    expect(ctx.emit).toHaveBeenCalledWith('mealsChanged', null)
    const [saved] = await invoke('listMeals') as Meal[]
    expect(saved).toMatchObject({ note: capture.note })
    expect(await invoke('pendingMealIds')).toEqual([saved!.id])
    expect(await invoke('mealPhoto', saved!.hash)).toBe(capture.jpeg)
    const dir = join(ctx.dataDir, 'meals')
    expect(await readFile(join(dir, saved!.hash + '.jpg'), 'base64')).toBe(capture.jpeg)
    expect(JSON.parse(await readFile(join(dir, 'meals.json'), 'utf8'))).toEqual(await meals!.snapshot())
    expect(await meals!.snapshot()).toEqual({ version: 1, records: [saved] })
    expect(await Promise.all([tasks!.snapshot(), habits!.snapshot()])).toEqual(before)
    enabled.clear()
    enabled.add('meals')
    await invoke('saveTodo', { text: '仅本机待办' })
    expect(ctx.cloud.edited).not.toHaveBeenCalled()
    const tasksAfterEdit = await tasks!.snapshot()
    await invoke('saveMeal', { ...saved, note: '更正备注' })
    expect(ctx.cloud.edited).toHaveBeenCalledOnce()
    expect(await tasks!.snapshot()).toEqual(tasksAfterEdit)
    expect(await habits!.snapshot()).toEqual(before[1])

    await todo.onDeactivate!()
    await todo.onActivate(ctx)
    const [updated] = await invoke('listMeals') as Meal[]
    expect(updated).toMatchObject({ id: saved!.id, hash: saved!.hash, note: '更正备注' })
    expect(await invoke('mealPhoto', updated!.hash)).toBe(capture.jpeg)
    await invoke('deleteMeal', updated)
    expect(await invoke('listMeals')).toEqual([])
    expect(await invoke('pendingMealIds')).toEqual([])
    expect(await todo.cloud!(ctx)[2]!.snapshot()).toMatchObject({ records: [{ hash: null, deletedAt: expect.any(Number) }] })
  } finally { await todo.onDeactivate!() }
})

it('preserves unreadable meal data without blocking tasks or habit sync', async () => {
  const { ctx, invoke } = await profile()
  try {
    await todo.onActivate(ctx)
    const file = join(ctx.dataDir, 'meals', 'meals.json')
    await writeFile(file, '{incomplete')
    await expect(invoke('listMeals')).rejects.toThrow()
    await expect(invoke('saveMeal', capture)).rejects.toThrow()
    await invoke('saveTodo', { text: '保存待办' })
    const [tasks, habits, meals] = todo.cloud!(ctx)
    expect(await tasks!.snapshot()).toMatchObject({ todos: { todos: [{ text: '保存待办' }] } })
    expect(await habits!.snapshot()).toHaveProperty('journals')
    await expect(meals!.snapshot()).rejects.toThrow()
    expect(await readFile(file, 'utf8')).toBe('{incomplete')
  } finally { await todo.onDeactivate!() }
})

it('drains an in-flight meal save and rejects stale writes after reactivation', async () => {
  const { ctx, invoke } = await profile()
  try {
    await todo.onActivate(ctx)
    const save = todo.rpc!.saveMeal!
    const writing = save(capture, ctx)
    await todo.onDeactivate!()
    await todo.onActivate(ctx)
    expect(await invoke('listMeals')).toMatchObject([{ note: capture.note }])
    await writing
    await expect(save(capture, ctx)).rejects.toThrow('已关闭')
    expect(await invoke('listMeals')).toHaveLength(1)
  } finally { await todo.onDeactivate!() }
})
