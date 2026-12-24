import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { PluginActionBus, type PluginHostContext } from '@toolbox/sdk'
import { computeMealInputDigest } from '../plugins/todo/src/meals/main/inputDigest.mjs'
import { mergeAllHeads } from '../plugins/todo/src/core/syncCollection'
import { decode as decodeArticles, merge as mergeArticles } from '../plugins/todo/src/articles/main/model'
import { TodoService } from '../plugins/todo/src/main/service'
import { scratch } from './support'

const fixturePath = resolve('contract/golden/cases/golden-vectors.json')
const golden = JSON.parse(readFileSync(fixturePath, 'utf8'))

describe('cross-platform golden contract vectors', () => {
  it('stays byte-identical with workspace shared-schema/golden-vectors.json when present', () => {
    const rootSchema = resolve('..', 'shared-schema', 'golden-vectors.json')
    if (existsSync(rootSchema)) {
      expect(readFileSync(fixturePath, 'utf8').replace(/\r\n/g, '\n'))
        .toBe(readFileSync(rootSchema, 'utf8').replace(/\r\n/g, '\n'))
    }
  })

  it('prunes tombstones only after merging all heads regardless of input order', () => {
    type Rec = { id: string; updatedAt: number; deletedAt: number | null; value: string }
    const { liveRecord, tombstoneRecord, expectedIdsAfterPrune } = golden.tombstoneMergeOrderCase as {
      liveRecord: Rec
      tombstoneRecord: Rec
      expectedIdsAfterPrune: string[]
    }
    const opts = {
      getId: (r: Rec) => r.id,
      getDeletedAt: (r: Rec) => r.deletedAt,
      compareWinner: (a: Rec, b: Rec) =>
        (a.updatedAt - b.updatedAt) || (Number(a.deletedAt !== null) - Number(b.deletedAt !== null)),
      retentionMs: golden.tombstoneRetentionMs as number,
      nowMs: golden.nowMs as number,
    }
    const ab = mergeAllHeads<Rec>([[liveRecord], [tombstoneRecord]], opts).map(r => r.id)
    const ba = mergeAllHeads<Rec>([[tombstoneRecord], [liveRecord]], opts).map(r => r.id)
    expect(ab).toEqual(expectedIdsAfterPrune)
    expect(ba).toEqual(expectedIdsAfterPrune)
  })

  it('merges concurrent article translation/ext and decoupled reading progress + links without overwrite', () => {
    const { docA, docB, expected } = golden.articleConcurrentProgressCase
    const mergedAB = mergeArticles([decodeArticles(docA), decodeArticles(docB)])
    const mergedBA = mergeArticles([decodeArticles(docB), decodeArticles(docA)])
    expect(mergedAB).toEqual(mergedBA)

    expect(mergedAB.articles[0]!.titleZh).toBe(expected.articleTitleZh)
    expect((mergedAB.articles[0]!.ext as { ai?: { tags?: string[] } })?.ai?.tags).toEqual(expected.articleExtAiTags)
    expect(mergedAB.progresses[0]!.progress).toBe(expected.progressValue)
    expect(mergedAB.progresses[0]!.anchor).toBe(expected.progressAnchor)
    expect(mergedAB.commands).toHaveLength(expected.commandCount)
    expect(mergedAB.links).toHaveLength(expected.linkCount)
  })

  it('computes canonical meal inputDigest identically to Android', () => {
    const { photoHash, note, expectedDigest } = golden.mealInputDigestCase
    expect(computeMealInputDigest(photoHash, note)).toBe(expectedDigest)
  })

  it('merges external CLI writes to todos.json instead of erasing them on subsequent Desktop saves', async () => {
    const dataDir = await scratch()
    const ctx: PluginHostContext = {
      pluginId: 'todo', hostApiLevel: 1, dataDir, actions: new PluginActionBus(),
      emit: vi.fn(), notify: vi.fn(), registerHotkey: () => true, unregisterHotkeys: vi.fn(),
      window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() },
      secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      cloud: { active: () => true, owns: () => true, edited: vi.fn(), open: vi.fn(), sync: async () => {} },
    }
    const svc = new TodoService(ctx)
    await svc.start()
    try {
      await svc.rpc.saveTodo({ text: 'Desktop task' })
      // Simulate external CLI (toolbox-ctl.mjs) appending a task directly to todos.json
      const todosPath = join(dataDir, 'todos.json')
      const disk = JSON.parse(readFileSync(todosPath, 'utf8'))
      const now = Date.now() + 5
      disk.todos.push({
        id: 'cli_task_1', text: 'CLI added task', done: false, doneAt: null,
        categoryId: null, reminder: null, strongAlert: false, pinned: false,
        parentId: null, planScope: 'day', planTarget: '2026-12-14', planId: null,
        priority: 'p2', energy: null, timeSlot: null, nextStep: '', focusOrder: null,
        bucket: null, rewardPoints: 0, createdAt: now, updatedAt: now, deletedAt: null,
      })
      writeFileSync(todosPath, JSON.stringify(disk, null, 2), 'utf8')

      // Desktop performs another local mutation immediately; must merge CLI task, NOT erase it!
      await svc.rpc.saveTodo({ text: 'Desktop task 2' })
      const texts = svc.snapshot().docs.todos.todos.filter(t => t.deletedAt === null).map(t => t.text)
      expect(texts).toContain('Desktop task')
      expect(texts).toContain('CLI added task')
      expect(texts).toContain('Desktop task 2')
    } finally {
      await svc.stop()
    }
  })
})
