import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { award, awardPoints } from '../plugins/todo/src/main/rewards'
import { defaultPointsRules, rewardRule } from '../plugins/todo/src/model'
import { TodoService } from '../plugins/todo/src/main/service'
import { mergeSymptoms, SymptomStore } from '../plugins/todo/src/symptoms/main'
import { scratch } from './support'

const context = (dataDir: string) => ({ dataDir, emit: vi.fn(), notify: vi.fn(), registerHotkey: vi.fn(),
  secrets: { get: async () => undefined }, window: {} } as unknown as PluginHostContext)
const draft = () => ({ id: randomUUID(), occurredAt: '2026-11-30T23:59', labels: ['腹胀', '排气'], severity: '中', note: '', updatedAt: 0 })

it('keeps concurrent same-minute records, rejects replays and stale edits, merges deletion and preserves occurrence', async () => {
  const dir = await scratch(), store = new SymptomStore(context(dir), dir)
  await store.start()
  const original = draft()
  const [first, second] = await Promise.all([store.edit(original), store.edit(draft())])
  expect(first.id).not.toBe(second.id)
  await expect(store.edit(original)).rejects.toThrow()
  const edited = await store.edit({ ...first, labels: ['自定义'] })
  expect(edited).toMatchObject({ createdAt: first.createdAt, occurredAt: first.occurredAt })
  expect(edited.updatedAt).toBeGreaterThan(first.updatedAt)
  await expect(store.edit(first)).rejects.toThrow()
  await store.edit({ ...second, occurredAt: '2026-12-01T00:01' })
  const removed = await store.edit(edited, true)
  expect(await new SymptomStore(context(dir), dir).list()).toMatchObject([{ id: second.id, occurredAt: '2026-12-01T00:01' }])
  const docs = [removed, first, { ...edited, updatedAt: removed.updatedAt }].map(r => ({ version: 1, records: [r] }))
  expect(mergeSymptoms(docs).records).toEqual([removed])
  expect(mergeSymptoms(docs.reverse()).records).toEqual([removed])
  await expect(store.edit({ ...draft(), occurredAt: '2026-02-29T12:00' })).rejects.toThrow()
  await expect(store.edit({ ...draft(), labels: [] })).rejects.toThrow()
})

it('upgrades both legacy preferences before first paint and reopens a private-only workspace', async () => {
  for (const tasksFolded of [true, false]) {
    const dir = await scratch()
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ tasksFolded }))
    const svc = new TodoService(context(dir))
    await svc.start()
    try {
      expect(svc.workOnly).toBe(tasksFolded)
      expect(svc.lifeOnly).toBe(false)
      await svc.rpc.saveTodo({ text: 'work' })
      await svc.rpc.savePlan({ title: 'company' })
      await svc.rpc.configure({ lifeOnly: true })
      const personal = await svc.rpc.savePlan({ title: 'life' })
      expect(personal.planGroup).toBe('personal')
      expect((await svc.rpc.saveTodo({ text: 'personal' })).hideable).toBe(true)
      await svc.rpc.saveTodo({ text: 'linked', hideable: false, planId: personal.id })
    } finally { await svc.stop() }
    const next = new TodoService(context(dir))
    await next.start()
    try {
      expect(next.lifeOnly).toBe(true)
      expect(next.rpc.state().docs.todos.todos.map(t => t.text).sort()).toEqual(['linked', 'personal'])
      expect(next.rpc.state().docs.todos.plans.map(p => p.title)).toEqual(['life'])
      await next.rpc.configure({ tasksFolded: true })
      expect(next.rpc.state().docs.todos.todos.map(t => t.text)).toEqual(['work'])
      await next.rpc.configure({ tasksFolded: false })
      expect(next.rpc.state().docs.todos.todos).toHaveLength(3)
    } finally { await next.stop() }
  }
})

it('recovers truncated local records from a validated backup without replacing future versions', async () => {
  const dir = await scratch()
  const open = async () => {
    const store = new SymptomStore(context(dir), dir)
    await store.start()
    return store
  }
  const store = await open()
  const row = await store.edit(draft())
  await store.edit(draft())
  await writeFile(join(dir, 'symptoms.json'), '{')
  expect(await (await open()).list()).toEqual([row])
  await writeFile(join(dir, 'symptoms.json'), '{"version":2,"records":[]}')
  await expect((await open()).list()).rejects.toThrow()
})

it('clears the scoring snapshot at work and excludes company completion details at home', async () => {
  const svc = new TodoService(context(await scratch()))
  await svc.start()
  try {
    const rule = rewardRule({ id: 'garden', name: 'Garden', points: 7, triggerKind: 'manual_action', createdAt: 1 })
    const work = await svc.rpc.saveTodo({ text: 'Office', rewardPoints: 5 })
    const life = await svc.rpc.saveTodo({ text: 'Water plants', hideable: true, rewardPoints: 4 })
    await svc.rpc.toggleTodo({ id: work.id })
    await svc.rpc.toggleTodo({ id: life.id })
    // Replay an old ledger. Current completion RPCs cannot create these records.
    await svc.change(docs => {
      docs.rewards.pointsRules = { ...defaultPointsRules(), autoSince: 1 }
      docs.rewards.rules.push(rule)
      awardPoints(docs.rewards, 7, rule.name, null, '2026-12-05', 2, '', rule.id)
      for (const task of [work, life]) award(docs.rewards, 'todo', task, '2026-12-05', 3)
    }, false, 'cloud')
    const projected = async () => (await svc.rpc.state()).docs.rewards
    const all = await projected()
    await svc.rpc.configure({ tasksFolded: true })
    expect(await projected()).toEqual({ version: 1, rules: [], ledger: [], rewards: [], settledUsageDays: [] })
    await svc.rpc.configure({ lifeOnly: true, tasksFolded: false })
    const home = await projected()
    expect(home.rules).toContainEqual(rule)
    expect(home.ledger.map(r => r.pointsDelta).sort()).toEqual([4, 7])
    expect(JSON.stringify(home)).not.toContain('Office')
    await svc.rpc.configure({ lifeOnly: false })
    expect(await projected()).toEqual(all)
    expect(all.ledger).toHaveLength(3)
  } finally { await svc.stop() }
})
