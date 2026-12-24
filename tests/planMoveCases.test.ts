import { describe, expect, it } from 'vitest'
import cases from '../contract/golden/cases/plan-moves.json'
import { movePlan, planColumn, planMoveCount, undoPlanMove, type PlanMove } from '../plugins/todo/src/contracts/planMoves'
import { decodeDocument, type Plan } from '../plugins/todo/src/model'

function siblings(rows: Plan[]) {
  const groups: Record<string, string[]> = {}
  for (const row of rows) (groups[row.parentId ?? '$'] ??= []).push(row.id)
  return groups
}

describe('shared plan moves', () => {
  it('has unique nonempty case IDs', () => {
    expect(cases.length).toBeGreaterThanOrEqual(6)
    const ids = cases.map(c => c.id.trim())
    expect(ids).not.toContain('')
    expect(new Set(ids).size).toBe(ids.length)
  })

  for (const c of cases) it(c.id, () => {
    const move = c.move as PlanMove
    let plans = decodeDocument('todos', { plans: c.plans }).plans
    const original = structuredClone(plans)
    function check(step: string, expected: typeof c.before | typeof c.after) {
      for (const stage of ['now', 'later'] as const) {
        expect(siblings(planColumn(plans, stage, move.group)), `${step} ${stage}`).toEqual(expected[stage])
      }
      expect(plans.map(p => p.id), `${step} records`).toEqual(original.map(p => p.id))
      for (const id of c.unchanged) {
        expect(plans.find(p => p.id === id), `${step} unchanged ${id}`).toEqual(original.find(p => p.id === id))
      }
    }

    check('initial', c.before)
    expect(planMoveCount(plans, move), 'preview').toBe(c.count)
    const undo = movePlan(plans, move, 10)
    if (!c.count) {
      expect(undo, 'reject').toBeNull()
      expect(plans, 'atomic rejection').toEqual(original)
      check('rejected', c.after)
      return
    }
    expect(undo?.count, 'move count').toBe(c.count)
    check('moved', c.after)
    plans = decodeDocument('todos', JSON.parse(JSON.stringify({ plans }))).plans
    check('reloaded', c.after)
    if (c.editTitle) plans.find(p => p.id === move.id)!.title = c.editTitle
    expect(undoPlanMove(plans, undo!, 20), 'undo').toBe(true)
    check('undone', c.before)
    expect(plans.map(p => [p.title, p.stage]), 'undo content and legacy stages').toEqual(
      original.map(p => [p.id === move.id ? c.editTitle ?? p.title : p.title, p.stage]),
    )
  })
})
