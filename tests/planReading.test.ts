import { expect, it } from 'vitest'
import { plan, todo } from '../plugins/todo/src/model'
import { findPlanStep, planLibrary, planShelf, planText } from '../plugins/todo/src/domain/planReading'

it('groups legacy periods for reading without rewriting or merging branches by title', () => {
  const rows = [
    plan({ id: 'root', title: '原主题' }),
    plan({ id: 'sub', title: '分支', parentId: 'root', pinned: true }),
    plan({ id: 'one', title: '同一标题', parentId: 'sub', stage: 'now' }),
    plan({ id: 'two', title: '同一标题', planGroup: 'personal', stage: 'now', pinned: true }),
    plan({ id: 'next', title: '下一阶段', stage: 'next', parentId: 'sub' }),
    plan({ id: 'later', title: '未来', stage: 'later' }),
    plan({ id: 'draft', title: '草稿', weight: 'secondary' }),
    plan({ id: 'idea', title: '想法', status: 'idea' }),
    plan({ id: 'archive', title: '留存', status: 'archived' }),
    plan({ id: 'done', title: '已完成', status: 'completed', stage: 'later' }),
    plan({ id: 'trash', title: '已删除', deletedAt: 1 }),
  ]
  const original = structuredClone(rows)
  const library = planLibrary(rows)
  const ids = (key: string) => library.main.filter(item => planShelf(item) === key).map(item => item.id)
  expect(ids('now')).toEqual(['two', 'one'])
  expect(ids('later').sort()).toEqual(['draft', 'idea', 'later', 'next'])
  expect(ids('ended')).toEqual(['archive', 'done'])
  expect(library.related('one').ancestors.map(row => row.id)).toEqual(['root', 'sub'])
  expect(library.related('sub').children.map(row => row.id).sort()).toEqual(['next', 'one'])
  expect(rows).toEqual(original)
})

it('keeps cyclic themes, unplaced notes and divergent period ancestors accessible', () => {
  const data = [
    plan({ id: 'a', title: 'A', parentId: 'b' }), plan({ id: 'b', title: 'B', parentId: 'a' }),
    plan({ id: 'c', title: 'C', note: '原始记录' }), plan({ id: 'd', title: 'D' }),
    plan({ id: 'e', title: 'E', nowPlacement: { parentId: 'c', updatedAt: 1 }, laterPlacement: { parentId: 'd', updatedAt: 1 } }),
  ]
  const result = planLibrary(data)
  expect(result.main.map(row => row.id)).toEqual(expect.arrayContaining(['a', 'b', 'c', 'e']))
  expect(result.related('a').ancestors.map(row => row.id)).toEqual(['b'])
  expect(result.related('e').ancestors.map(row => row.id).sort()).toEqual(['c', 'd'])
})

it('prefers the latest revision, preserving milestones and original text through restores', () => {
  const row = plan({ id: 'p', title: '原题', note: '旧目标', milestones: [
    { id: 'm1', title: '已办', done: true }, { id: 'm2', title: '下一里程碑' },
  ], readings: [{ id: 'rev', at: 10, summary: '新目标', detail: '试读', next: '发样书' }] })
  expect(planText(row)).toMatchObject({ goal: '新目标', progress: '试读', next: '发样书' })
  const restored = plan({ ...row, readings: [...row.readings!, { id: 'r2', at: 12, summary: '', restoreOf: '@original' }] })
  expect(planText(restored)).toMatchObject({ goal: '旧目标', next: '下一里程碑' })
  expect(planText(row).reading?.id).toBe('rev')
})

it('ignores deleted or previously completed steps but respects matching tasks scheduled elsewhere', () => {
  const row = todo({ id: 'todo', planId: 'p', text: ' Review ', planScope: 'day', planTarget: '2026-12-06' })
  const find = (patch: object) => findPlanStep([{ ...row, ...patch }], { id: 'p', readings: undefined }, 'review', '2026-12-05', 'UTC')
  const linked = plan({ id: 'p2', title: '复核', readings: [{ id: 'r', at: 1, summary: '', restoreOf: '@original', links: [row.id] }] })
  expect(findPlanStep([row], linked, 'review', '2026-12-05')).toBe(row)
  expect(findPlanStep([row], linked, 'another step', '2026-12-05')).toBeUndefined()
  expect(find({ planId: 'other' })).toBeUndefined()
  expect(find({ deletedAt: 1 })).toBeUndefined()
  expect(find({ done: true, doneAt: Date.parse('2026-12-04T23:59:00Z') })).toBeUndefined()
  expect(find({ done: true, doneAt: Date.parse('2026-12-05T00:00:00Z') })?.id).toBe('todo')
  expect(find({})?.planTarget).toBe('2026-12-06')
})
