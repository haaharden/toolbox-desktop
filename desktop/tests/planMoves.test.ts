import { describe, expect, it } from 'vitest'
import { movePlan, planColumn, planMoveCount, undoPlanMove, type PlanMove } from '../plugins/todo/src/contracts/planMoves'
import { decodeDocument, plan, type Plan } from '../plugins/todo/src/model'
import { merge } from '../plugins/todo/src/main/merge'

const row = (id: string, parentId: string | null = null, stage: Plan['stage'] = null, extra = {}) =>
  plan({ id, title: id, parentId, stage, createdAt: 1, ...extra })
const column = (plans: Plan[], stage: 'now' | 'later' = 'now') => planColumn(plans, stage, 'company')
const move = (id: string, extra: Partial<PlanMove> = {}): PlanMove =>
  ({ id, from: 'now', to: 'later', group: 'company', keepPath: true, ...extra })
const find = (rows: Plan[], id: string) => rows.find(p => p.id === id)!
const nested = () => [
  row('root'), row('sub', 'root'), row('inner', 'sub'), row('leaf', 'inner', 'now'),
  row('second', 'sub', 'now'), row('draft', 'inner', null, { weight: 'secondary' }),
  row('hidden', 'inner', 'now', { planGroup: 'personal' }), row('archived', 'inner', 'now', { status: 'archived' }),
]

describe('period-specific placement of a single plan graph', () => {
  it('moves a folded subtree to an empty column and back without drafts, hidden or archived records', () => {
    const plans = nested()
    const original = structuredClone(plans)
    expect(column(plans, 'later')).toEqual([])
    expect(planMoveCount(plans, move('sub'))).toBe(2)
    const undo = movePlan(plans, move('sub'), 10)!
    expect(column(plans).map(p => p.id)).toEqual(['root'])
    expect(column(plans, 'later').map(p => p.id)).toEqual(['inner', 'leaf', 'root', 'second', 'sub'])
    expect(plans.slice(5)).toEqual(original.slice(5))
    expect(plans.map(p => p.id)).toEqual(original.map(p => p.id))
    find(plans, 'leaf').title = 'edited while in future'
    expect(undoPlanMove(plans, undo, 20)).toBe(true)
    expect(find(plans, 'leaf').title).toBe('edited while in future')
    expect(column(plans, 'later')).toEqual([])
    expect(column(plans).map(p => p.id)).toEqual(column(original).map(p => p.id))
  })

  it('merges only identical IDs and retains a differently nested destination after restart', () => {
    const plans = [...nested(), row('same', null, null, { title: 'root' }), row('old', 'sub', 'next'), row('other', 'same', 'later')]
    const inFuture = move('sub', { from: 'later', keepPath: false, parentId: 'same' })
    expect(movePlan(plans, inFuture, 4)).toBeTruthy()
    expect(find(column(plans), 'sub').parentId).toBe('root')
    expect(movePlan(plans, move('root'), 5)).toBeTruthy()
    const saved = decodeDocument('todos', JSON.parse(JSON.stringify({ plans }))).plans
    const later = column(saved, 'later')
    expect(find(later, 'sub').parentId).toBe('same')
    expect(find(later, 'old').stage).toBe('next')
    expect(find(later, 'leaf').parentId).toBe('inner')
    expect(later.filter(p => p.title === 'root')).toHaveLength(2)
    expect(new Set(later.map(p => p.id)).size).toBe(later.length)
    expect(movePlan(saved, move('leaf', { from: 'later', to: 'now' }), 7)).toBeTruthy()
    expect(find(column(saved), 'sub').parentId).toBe('same')
  })

  it('mixes themes and tasks, promotes and demotes without altering the other column', () => {
    const plans = [row('a'), row('b'), row('c', 'a'), row('d', null, 'now'), row('future', 'c', 'later')]
    const later = () => column(plans, 'later').map(p => [p.id, p.parentId, p.sortOrder])
    const before = later()
    const here = (id: string, parentId: string | null, beforeId?: string) =>
      movePlan(plans, move(id, { to: 'now', keepPath: false, parentId, beforeId }), 11)
    expect(here('c', null, 'b')).toBeTruthy()
    expect(here('d', null, 'c')).toBeTruthy()
    expect(column(plans).map(p => p.id)).toEqual(['a', 'd', 'c', 'b'])
    expect(here('a', 'c')).toBeTruthy()
    expect(find(column(plans), 'a').parentId).toBe('c')
    expect(later()).toEqual(before)
  })

  it('sorts Future roots together and undoes a mixed-scope rebalance without reclassifying them', () => {
    const plans = [
      row('a', null, 'later', { sortOrder: 0 }),
      row('b', null, 'next', { sortOrder: 1, planGroup: 'personal' }),
      row('c', null, 'later', { sortOrder: 2 }),
      row('d', null, null, { planGroup: 'personal' }), row('e', 'd', 'later'),
    ]
    const roots = () => planColumn(plans, 'later', 'all').filter(p => !p.parentId).map(p => p.id)
    const request = move('c', { from: 'later', keepPath: false, beforeId: 'b' })
    expect(roots()).toEqual(['a', 'b', 'c', 'd'])
    expect(movePlan(plans, { ...request, parentId: 'd', beforeId: null }, 4)).toBeNull()
    expect(planMoveCount(plans, request)).toBe(1)
    const undo = movePlan(plans, request, 5)!
    expect(roots()).toEqual(['a', 'c', 'b', 'd'])
    expect(find(plans, 'b')).toMatchObject({ stage: 'next', planGroup: 'personal', sortOrder: 2048 })
    expect(column(plans, 'later').map(p => p.id)).toEqual(['a', 'c'])
    expect(undoPlanMove(plans, undo, 6)).toBe(true)
    expect(roots()).toEqual(['a', 'b', 'c', 'd'])
    expect(find(plans, 'b')).toMatchObject({ stage: 'next', planGroup: 'personal', sortOrder: 1 })
  })

  it('rejects descendants, cross-group, stale anchors and self atomically', () => {
    const plans = nested()
    const before = structuredClone(plans)
    for (const parentId of ['inner', 'leaf', 'hidden', 'root', 'draft', 'missing']) {
      expect(movePlan(plans, move('root', { keepPath: false, to: 'now', parentId }), 10)).toBeNull()
    }
    for (const beforeId of ['root', 'hidden', 'inner', 'missing']) {
      expect(movePlan(plans, move('root', { keepPath: false, to: 'now', beforeId }), 10)).toBeNull()
    }
    expect(movePlan(plans, move('hidden'), 10)).toBeNull()
    expect(plans).toEqual(before)
  })

  it('keeps inherited personal membership when detached and rejects stale undo', () => {
    const plans = [row('p', null, null, { planGroup: 'personal' }), row('task', 'p', 'now')]
    const undo = movePlan(plans, move('task', { group: 'personal', keepPath: false }), 2)!
    expect(column(plans, 'later')).toEqual([])
    expect(find(plans, 'task')).toMatchObject({ planGroup: 'personal', parentId: null })
    movePlan(plans, move('task', { group: 'personal', from: 'later', to: 'now' }), 3)
    expect(undoPlanMove(plans, undo, 4)).toBe(false)
    expect(find(plans, 'task').parentId).toBeNull()
  })

  it('merges interleaved movement, CLI content edits, extensions and a separate column order', () => {
    const original = [row('a'), row('b'), row('c', 'a', 'now', { custom: 'kept' }), row('d', 'a', 'later'), row('e', 'b', 'later')]
    const left = structuredClone(original), right = structuredClone(original)
    movePlan(left, move('a', { to: 'now', keepPath: false, parentId: 'b' }), 90)
    movePlan(right, move('a', { from: 'later', keepPath: false, beforeId: null }), 80)
    movePlan(left, move('c'), 100)
    Object.assign(find(right, 'c'), { note: 'external edit', updatedAt: 55 })
    const result = merge('todos', { plans: left }, { plans: right }, 101)
    expect(result).toEqual(merge('todos', { plans: right }, { plans: left }, 101))
    expect(merge('todos', result, result, 102)).toEqual(result)
    expect(find(result.plans, 'c')).toMatchObject({ note: 'external edit', custom: 'kept', stage: 'later' })
    expect(find(column(result.plans), 'a').parentId).toBe('b')
    expect(column(result.plans, 'later').filter(p => !p.parentId).map(p => p.id)).toEqual(['b', 'a'])
  })
})
