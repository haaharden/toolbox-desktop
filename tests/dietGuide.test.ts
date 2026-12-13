import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PluginActionBus, type PluginHostContext } from '@toolbox/sdk'
import todo from '../plugins/todo/src/main'
import { data, decode, details, merge } from '../plugins/todo/src/diet/main/model'
import type { DietGuideData } from '../plugins/todo/src/diet/shared'
import { scratch } from './support'

async function profile() {
  const ctx = {
    pluginId: 'todo', hostApiLevel: 1, dataDir: await scratch(), actions: new PluginActionBus(),
    emit: vi.fn(), notify: vi.fn(), registerHotkey: () => true, unregisterHotkeys: vi.fn(),
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
    secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    cloud: {
      active: () => true, owns: () => true,
      edited: vi.fn(), open: vi.fn(), sync: async () => {},
    },
  } satisfies PluginHostContext
  const invoke = (method: string, value?: unknown) => todo.rpc![method]!(value, ctx)
  return { ctx, invoke }
}

describe('diet guide store & sync', () => {
  it('supports recipe, ingredient, seasoning and minefield CRUD with soft-delete tombstones', async () => {
    const { ctx, invoke } = await profile()
    try {
      await todo.onActivate(ctx)
      const rcp = await invoke('saveDietRecipe', {
        name: '清蒸鲈鱼',
        mealTags: ['lunch', 'dinner'],
        safety: 'safe',
        safePortion: '150g',
        ingredients: '鲈鱼、姜片',
        seasonings: '少许盐、茶油1茶匙',
        steps: '水开蒸8分钟',
        pinned: true,
      })
      expect(rcp).toMatchObject({ name: '清蒸鲈鱼', ingredients: ['鲈鱼', '姜片'], seasonings: ['少许盐', '茶油1茶匙'] })

      const ing = await invoke('saveDietItem', {
        kind: 'ingredient',
        name: '白米饭',
        category: '主食',
        safety: 'safe',
        safeAmount: '1小碗(150g)',
      })
      const mine = await invoke('saveDietItem', {
        kind: 'minefield',
        name: '大白菜',
        category: '高硫',
        severity: 'high',
        reaction: '含硫高易加重KC',
        note: '改吃胡萝卜或冬瓜',
      })

      const guide = await invoke('getDietGuide') as DietGuideData
      expect(guide.recipes).toHaveLength(1)
      expect(guide.items).toHaveLength(2)
      expect(guide.items.find(i => i.id === (mine as { id: string }).id)).toMatchObject({ safety: 'avoid', severity: 'high' })

      const dietAdapter = todo.cloud!(ctx).find(a => a.id === 'diet')!
      const snap = await dietAdapter.snapshot()
      expect(dietAdapter.describe(snap)).toContain('1 道菜谱')
      expect(dietAdapter.describe(snap)).toContain('1 项食材调料')
      expect(dietAdapter.describe(snap)).toContain('1 条雷区')
      expect(details(snap)[0]!.content).toContain('清蒸鲈鱼')
      expect(details(snap)[0]!.content).toContain('大白菜')

      await invoke('deleteDietRecipe', { id: (rcp as { id: string }).id })
      await invoke('deleteDietItem', { id: (ing as { id: string }).id })
      const after = await invoke('getDietGuide') as DietGuideData
      expect(after.recipes).toHaveLength(0)
      expect(after.items).toHaveLength(1)
    } finally {
      await todo.onDeactivate!()
    }
  })

  it('merges diet guide records deterministically via LWW', () => {
    const a = data([
      { id: 'r1', name: '旧名', mealTags: ['lunch'], safety: 'safe', safePortion: '100g', ingredients: ['鱼'], seasonings: ['盐'], steps: '', note: '', pinned: false, createdAt: 10, updatedAt: 20, deletedAt: null },
    ], [
      { id: 'i1', kind: 'minefield', name: '辣椒', category: '辛辣', safety: 'avoid', safeAmount: '0', reaction: '反流', severity: 'high', note: '', pinned: true, createdAt: 10, updatedAt: 30, deletedAt: null },
    ])
    const b = data([
      { id: 'r1', name: '新名', mealTags: ['lunch', 'dinner'], safety: 'safe', safePortion: '150g', ingredients: ['鲈鱼'], seasonings: ['盐'], steps: '蒸', note: '', pinned: true, createdAt: 10, updatedAt: 50, deletedAt: null },
    ], [
      { id: 'i1', kind: 'minefield', name: '辣椒', category: '辛辣', safety: 'avoid', safeAmount: '0', reaction: '旧', severity: 'medium', note: '', pinned: false, createdAt: 10, updatedAt: 15, deletedAt: null },
      { id: 'i2', kind: 'seasoning', name: '茶油', category: '油类', safety: 'safe', safeAmount: '1茶匙', reaction: '', severity: 'low', note: '', pinned: false, createdAt: 20, updatedAt: 20, deletedAt: null },
    ])
    const merged = merge([decode(a), decode(b)])
    expect(merged.recipes[0]!.name).toBe('新名')
    expect(merged.items.find(i => i.id === 'i1')!.severity).toBe('high')
    expect(merged.items.find(i => i.id === 'i2')!.name).toBe('茶油')
  })

  it('ensures every frontend RPC method name exists in backend rpc map', async () => {
    const { ctx } = await profile()
    try {
      await todo.onActivate(ctx)
      const backendMethods = new Set(Object.keys(todo.rpc!))
      const root = resolve('plugins/todo/src')
      const missing: string[] = []
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name)
          if (entry.isDirectory()) walk(full)
          else if (/\.(ts|tsx)$/.test(entry.name)) {
            const text = readFileSync(full, 'utf8')
            for (const match of text.matchAll(/\b(?:call|send|invoke)\(\s*['"]([a-zA-Z0-9_]+)['"]/g)) {
              const name = match[1]!
              if (!backendMethods.has(name)) missing.push(`${name} (${entry.name})`)
            }
          }
        }
      }
      walk(root)
      expect(missing).toEqual([])
    } finally {
      await todo.onDeactivate!()
    }
  })
})
