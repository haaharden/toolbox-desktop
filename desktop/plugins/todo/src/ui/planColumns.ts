import type { Plan, Snapshot } from '../model'
import { planColumn } from '../contracts/planMoves'
import type { PlanGroup } from '../contracts/visibility'
import type { StageId } from './planTree'

// Future used to be private. New roots must not appear in Work by accident.
export const futureRootGroup = (settings: Snapshot['settings']): PlanGroup => settings.tasksFolded ? 'company' : 'personal'
export const periodLabel = { now: '当前', later: '未来' }
export const otherStage = (stage: StageId) => stage === 'now' ? 'later' : 'now'
export const branchKey = (stage: StageId, group: PlanGroup, id: string) => stage + ':' + group + ':' + id

// The projection supplies mixed sibling order and prunes inaccessible paths.
// Never rebuild paths from raw parentId, even when the same theme is in both columns.
export function indexColumn(plans: Plan[], stage: StageId, group?: PlanGroup) {
  const rows = planColumn(plans, stage, group ?? 'all')
  const byId = new Map(rows.map(row => [row.id, row]))
  const children = new Map<string | null, Plan[]>()
  const counts = new Map<string, number>()
  for (const row of rows) {
    const siblings = children.get(row.parentId) ?? []
    siblings.push(row)
    children.set(row.parentId, siblings)
  }
  const path = (id: string | null) => {
    const out: string[] = []
    for (let node = id ? byId.get(id) : undefined; node; node = node.parentId ? byId.get(node.parentId) : undefined) {
      out.push(node.id)
    }
    return out
  }
  const tasks = rows.filter(row => row.stage)
  for (const task of tasks) {
    for (const id of path(task.parentId)) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return { stage, group, rows, tasks, byId, children, path, counts }
}

export type PlanColumn = ReturnType<typeof indexColumn>
export type Columns = { now: PlanColumn[]; later: PlanColumn }

export function columnFor(columns: Columns, stage: StageId, group: PlanGroup) {
  return stage === 'later' ? columns.later : columns.now.find(c => c.group === group)
}
