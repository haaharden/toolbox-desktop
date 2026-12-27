import { expect, it } from 'vitest'
import { sortTasks, taskLists } from '../plugins/todo/src/domain/taskSchedule'
import { documents, plan, todo } from '../plugins/todo/src/model'
import { setPlanDone } from '../plugins/todo/src/main/state'

const today = '2026-12-20' // Sunday
const task = (id: string, patch: object = {}) =>
  todo({ id, text: id, createdAt: 1, planScope: 'day', planTarget: today, ...patch })

it('merges automatic tasks into the first eligible slot without sorting away a manual inversion', () => {
  const rows = [task('z'), task('d', { sortOrder: 1 }), task('c'), task('a', { sortOrder: 2 }), task('b')]
  expect(sortTasks(rows).map(t => t.id)).toEqual(['b', 'c', 'd', 'a', 'z'])
  expect(sortTasks(rows, undefined, false).map(t => t.id)).toEqual(['a', 'b', 'c', 'd', 'z'])
  expect(rows.map(t => t.id)).toEqual(['z', 'd', 'c', 'a', 'b'])
})

it('holds the visible row during a stroke, not the progress count; respects inherited days and local midnight', () => {
  const doneAt = Date.parse('2026-12-19T16:01Z')
  const rows = [task('parent'), task('child', { planScope: null, planTarget: null, parentId: 'parent' }),
    task('old', { planTarget: '2026-12-12' }), task('tomorrow', { planTarget: '2026-12-21' }),
    task('done', { done: true, doneAt }), task('gone', { deletedAt: 50 })]
  const hold = new Map([['done', { done: false, range: 'today' }]])
  const held = taskLists(rows, today, 0, 'today', hold, 'Asia/Shanghai')
  expect(held.grouped.today.map(t => t.id)).toEqual(['parent', 'child', 'old', 'done'])
  expect(held.overdue.map(t => t.id)).toEqual(['old'])
  expect(held.weekTasksByDay[6]?.tasks.map(t => t.id)).toEqual(['parent', 'child', 'done'])
  expect([held.todayDoneCount, held.todayTotalCount, held.completed.length]).toEqual([1, 4, 0])
  const next = taskLists(rows, today, 1, 'week', hold, 'Asia/Shanghai')
  expect(next.completed.map(t => t.id)).toEqual(['done'])
  expect(next.weekTasksByDay[0]?.tasks.map(t => t.id)).toEqual(['tomorrow'])
  expect(next.viewedWeekTaskCount).toBe(1)
})

it('completes deep plans without recursion, skipping finished and private branches and preserving their ledger', () => {
  const chain = Array.from({ length: 6000 }, (_, i) => plan({
    id: 'p' + i, title: 'entry', createdAt: 1, parentId: i ? 'p' + (i - 1) : null, rewardPoints: i === 5999 ? 5 : 0,
  }))
  const extra = [
    plan({ id: 'done', title: 'done', done: true, doneAt: 3, parentId: 'p0' }),
    plan({ id: 'skip', title: 'skip', parentId: 'done' }),
    plan({ id: 'private', title: 'private', planGroup: 'personal', parentId: 'p0' }),
  ]
  const docs = { todos: documents.todos({ plans: [...chain, ...extra] }), focus: documents.focus({}),
    thoughts: documents.thoughts({}), journals: documents.journals({}), rewards: documents.rewards({
      pointsRules: { autoSince: 1 },
      ledger: [{ id: 'old', kind: 'earn', pointsDelta: 3, title: '已完成', dayKey: today, sourceKey: 'plan:done:custom', createdAt: 3 }],
    }) }
  const previous = structuredClone(docs.rewards)
  setPlanDone(docs, 'p0', true, 100, 'UTC')
  expect(docs.todos.plans.slice(0, chain.length).every(p => p.done)).toBe(true)
  expect(docs.todos.plans.slice(chain.length)).toEqual(extra)
  expect(docs.rewards).toEqual(previous)
  setPlanDone(docs, 'p0', false, 101, 'UTC')
  expect(docs.rewards).toEqual(previous)
})
