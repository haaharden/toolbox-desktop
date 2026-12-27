import { planColumn } from '../contracts/planMoves'
import { dayKey, scheduledTodoDay } from '../dates'
import { live, planDone, readingVersion, type Plan, type Todo } from '../model'

export type PlanShelf = 'now' | 'later' | 'ended'

export function planShelf(plan: Plan): PlanShelf {
  if (planDone(plan) || plan.status === 'archived') return 'ended'
  if (plan.status === 'idea' || plan.stage === 'later' || plan.stage === 'next') return 'later'
  if (!plan.stage && (plan.laterPlacement?.active && !plan.nowPlacement?.active ||
    plan.weight && !plan.nowPlacement && !plan.laterPlacement && !plan.parentId)) return 'later'
  return 'now'
}

// A theme may have a different parent on each legacy board. Keep both routes,
// but give its actionable rows one identity, even if the titles are identical.
export function planLibrary(plans: Plan[]) {
  const rows = plans.filter(live)
  const byId = new Map(rows.map(item => [item.id, item]))
  const children = new Map<string, Set<string>>()
  const parents = new Map<string, Set<string>>()
  const link = (item: Plan) => {
    const parent = item.parentId
    if (!parent || parent === item.id || !byId.has(parent)) return
    if (!children.has(parent)) children.set(parent, new Set())
    children.get(parent)!.add(item.id)
    if (!parents.has(item.id)) parents.set(item.id, new Set())
    parents.get(item.id)!.add(parent)
  }
  for (const stage of ['now', 'later'] as const) planColumn(plans, stage, 'all').forEach(link)
  // Legacy drafts and archived entries are absent from the projections.
  for (const row of rows) if (!parents.has(row.id)) link(row)

  const main = rows.filter(item => item.stage || item.done || !children.has(item.id) ||
    item.note.trim() || item.readings?.length || item.milestones.length || item.status !== 'active')
  const order = (a: Plan, b: Plan) => Number(b.pinned) - Number(a.pinned) ||
    readingVersion(b) - readingVersion(a) || b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  main.sort(order)
  // A disconnected loop of old, empty themes must still be reachable.
  const covered = new Set(main.map(item => item.id))
  for (const child of covered) for (const id of parents.get(child) ?? []) covered.add(id)
  for (const row of rows) if (!covered.has(row.id)) main.push(row)
  const related = (id: string) => {
    const ancestry = new Set([id])
    for (const key of ancestry) for (const parent of parents.get(key) ?? []) ancestry.add(parent)
    ancestry.delete(id)
    return {
      ancestors: [...ancestry].reverse().map(key => byId.get(key)!),
      children: Array.from(children.get(id) ?? [], key => byId.get(key)!),
    }
  }
  return { main, byId, related }
}

export function planText(plan: Plan) {
  const latest = plan.readings?.[0]
  const reading = latest?.restoreOf === '@original' ? undefined : latest
  const goal = reading?.summary.trim() || plan.note.trim()
  const progress = reading?.detail.trim()
  const next = reading?.next.trim() || plan.milestones.find(m => !m.done && m.title.trim())?.title.trim() || plan.title.trim()
  return { reading, goal, progress, next }
}

// Shared by the reader and the locked RPC. A second click must never relink,
// reschedule or overwrite an unrelated todo, including one with the same text.
export function findPlanStep(todos: Todo[], plan: Pick<Plan, 'id' | 'readings'>, step: string, today: string, zone?: string) {
  const text = step.trim().toLowerCase()
  const links = new Set(plan.readings?.[0]?.links)
  return todos.find(row => live(row) && (row.planId === plan.id || links.has(row.id)) && row.text.trim().toLowerCase() === text &&
    (!row.done || (row.doneAt !== null ? dayKey(row.doneAt, zone) : scheduledTodoDay(row, zone)) === today))
}
