import { live, type Plan } from '../model'
import { personalPlans, type PlanGroup } from './visibility'

type Period = 'now' | 'later'
type Slot = 'nowPlacement' | 'laterPlacement'
type Placement = NonNullable<Plan[Slot]>
export type PlanMove = {
  id: string
  from: Period
  to: Period
  group: PlanGroup
  keepPath?: boolean
  parentId?: string | null
  beforeId?: string | null
}

const slot = (stage: Period): Slot => stage === 'now' ? 'nowPlacement' : 'laterPlacement'
const order = (a: Plan, b: Plan) => (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity) ||
  b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const current = (row: Plan) => live(row) && row.status !== 'archived'
const position = (row: Plan, key: Slot): Placement => row[key] ?? {
  parentId: row.parentId,
  sortOrder: row.sortOrder ?? (key === 'nowPlacement' && !row.parentId && row.pinned ? -1 : null),
  active: key === 'nowPlacement', updatedAt: 0,
}
export const planContentTime = (row: Plan) =>
  row.updatedAt > Math.max(row.nowPlacement?.updatedAt ?? 0, row.laterPlacement?.updatedAt ?? 0, row.movedAt ?? 0)
    ? row.updatedAt : row.contentAt ?? row.updatedAt

// Decode the legacy theme convention before filtering. A hidden or missing ancestor
// is never added to another group's column just to complete a path.
function columns(plans: Plan[], group: PlanGroup, personal = personalPlans(plans)) {
  const rows = plans.filter(p => current(p) && personal.has(p.id) === (group === 'personal'))
  const parents = new Set(rows.map(p => p.parentId))
  const themes = new Set(rows.filter(p => !p.stage &&
    (!p.weight || p.nowPlacement || p.laterPlacement || p.parentId && (p.pinned || parents.has(p.id)))).map(p => p.id))
  return (stage: Period) => {
    const key = slot(stage)
    const nodes = new Map<string, Plan>()
    const visible = new Set<string>()
    for (const row of rows) {
      const theme = themes.has(row.id)
      if (!theme && (row.stage === 'next' ? 'later' : row.stage) !== stage) continue
      const place = theme ? position(row, key) : row
      const parentId = place.parentId && themes.has(place.parentId) ? place.parentId : null
      nodes.set(row.id, { ...row, parentId, sortOrder: place.sortOrder ?? undefined, weight: theme ? null : row.weight })
      if (!theme || position(row, key).active) visible.add(row.id)
    }
    // Two independently valid offline moves can create a cycle upon merge.
    // Break it deterministically for display without rewriting either record.
    const done = new Set<string>()
    for (const id of visible) {
      const path = new Set<string>()
      let node = nodes.get(id)
      while (node && !done.has(node.id)) {
        if (path.has(node.id)) {
          const ids = [...path]
          nodes.get(ids.slice(ids.indexOf(node.id)).sort()[0]!)!.parentId = null
          break
        }
        path.add(node.id)
        visible.add(node.id)
        node = node.parentId ? nodes.get(node.parentId) : undefined
      }
      path.forEach(key => done.add(key))
    }
    return [...visible].map(id => nodes.get(id)!).sort(order)
  }
}

// Merge only after projection: the two scopes share sibling order, not ancestry.
export function planColumn(plans: Plan[], stage: Period, group: PlanGroup | 'all') {
  if (group !== 'all') return columns(plans, group)(stage)
  const personal = personalPlans(plans)
  return [...columns(plans, 'company', personal)(stage), ...columns(plans, 'personal', personal)(stage)].sort(order)
}

type Location = Pick<Plan, 'parentId' | 'sortOrder' | 'stage'>
type Delta = { id: string; group: PlanGroup } & (
  { key: Slot; before: Placement; after: Placement } |
  { key: 'task'; before: Location; after: Location }
)
export type PlanMoveUndo = { changes: Delta[] }
const taskLocation = ({ parentId, stage, sortOrder }: Plan): Location => ({ parentId, stage, sortOrder })
const same = (a: Location, b: Location) => a.parentId === b.parentId && a.stage === b.stage && a.sortOrder === b.sortOrder
const samePlace = (a: Placement, b: Placement) =>
  a.parentId === b.parentId && a.active === b.active && a.sortOrder === b.sortOrder

function prepare(plans: Plan[], move: PlanMove, allGroups: boolean) {
  const { from, to, group, id, keepPath, beforeId, parentId = null } = move
  if (keepPath && (from === to || parentId != null || beforeId != null)) return
  const personal = personalPlans(plans)
  const column = columns(plans, group, personal)
  const source = column(from)
  // An explicit Future root insertion can use any visible root as an anchor.
  // Moving into a parent or keeping a path still stays within the source scope.
  let target = from === to ? source : column(to)
  if (allGroups && to === 'later' && !keepPath && parentId === null) {
    const other = columns(plans, group === 'company' ? 'personal' : 'company', personal)(to)
    target = [...target, ...other.filter(p => p.parentId === null)].sort(order)
  }
  const src = new Map(source.map(p => [p.id, p]))
  const dest = new Map(target.map(p => [p.id, p]))
  const raw = new Map(plans.map(p => [p.id, p]))
  const root = src.get(id)
  if (!root || parentId === id || beforeId === id) return
  if (parentId != null && (!dest.has(parentId) || dest.get(parentId)!.stage)) return
  if (beforeId != null && dest.get(beforeId)?.parentId !== parentId) return
  const branch = new Set([id])
  const children = new Map<string, string[]>()
  for (const p of source) if (p.parentId) {
    const list = children.get(p.parentId) ?? []
    list.push(p.id)
    children.set(p.parentId, list)
  }
  for (const key of branch) for (const child of children.get(key) ?? []) branch.add(child)
  if (parentId && branch.has(parentId) || beforeId && branch.has(beforeId)) return

  // Rebalancing adjacent sort keys may also touch roots in the other scope.
  const groupOf = (id: string): PlanGroup => personal.has(id) ? 'personal' : 'company'
  const changes: Delta[] = []
  const place = (p: Plan, key: Slot, patch: Partial<Placement>) => {
    const before = position(raw.get(p.id)!, key)
    const after = { ...before, ...patch }
    if (!samePlace(before, after)) changes.push({ id: p.id, group: groupOf(p.id), key, before, after })
  }
  const task = (p: Plan, patch: Partial<Location>) => {
    const before = taskLocation(raw.get(p.id)!)
    const after = { ...before, ...patch }
    if (!same(before, after)) changes.push({ id: p.id, group: groupOf(p.id), key: 'task', before, after })
  }
  const parent = keepPath ? (dest.get(id) ?? root).parentId : parentId
  const orders = new Map<string, number>()
  if (!keepPath) {
    const siblings = target.filter(p => p.parentId === parent)
    const others = siblings.filter(p => p.id !== id)
    const at = beforeId ? others.findIndex(p => p.id === beforeId) : others.length
    if (at < 0) return
    const unchanged = siblings[at]?.id === id
    if (from === to && unchanged) return
    if (!unchanged) {
      const low = at === 0 ? -2147483649 : others[at - 1]!.sortOrder ?? 2147483647
      const high = at === others.length ? 2147483648 : others[at]!.sortOrder ?? 2147483647
      if (high - low > 1) {
        orders.set(id, Math.floor((low + high) / 2))
      } else {
        others.splice(at, 0, root)
        others.forEach((p, i) => orders.set(p.id, i * 1024))
      }
    }
  }
  const orderFor = (p: Plan) => orders.get(p.id) ?? p.sortOrder
  for (const p of target) if (orders.has(p.id) && p.id !== id) {
    if (p.stage) task(p, { sortOrder: orderFor(p) })
    else place(p, slot(to), { sortOrder: orderFor(p) ?? null })
  }
  // Retain the destination's own arrangement of shared descendants. For paths
  // missing there, bring in only the links required by the incoming branch.
  const needed = new Set<string>()
  const count = source.filter(p => branch.has(p.id) && p.stage).length
  for (const key of branch) {
    const p = src.get(key)!
    const existing = dest.get(key)
    const base = existing ?? p
    const targetParent = key === id ? parent : base.parentId
    if (targetParent && !dest.has(targetParent) && !branch.has(targetParent)) needed.add(targetParent)
    if (p.stage) {
      task(p, {
        stage: from === to ? p.stage : to,
        parentId: key === id && keepPath ? raw.get(key)!.parentId : targetParent,
        sortOrder: orderFor(p),
      })
    } else {
      if (from !== to) place(p, slot(from), { active: false })
      if (from !== to || key === id) place(p, slot(to), {
        active: true, parentId: targetParent, sortOrder: orderFor(base) ?? null,
      })
    }
    if (from === to) break
  }
  for (const key of needed) {
    const p = src.get(key)
    if (!p || p.stage) return
    place(p, slot(to), { parentId: p.parentId, sortOrder: p.sortOrder ?? null })
    if (p.parentId && !dest.has(p.parentId) && !branch.has(p.parentId)) needed.add(p.parentId)
  }
  if (!changes.length || !validLinks(raw, changes, false)) return
  return { count: Math.max(1, count), changes }
}

// Validate the final graph, including links through collapsed / inactive themes.
function validLinks(raw: Map<string, Plan>, changes: Delta[], undo: boolean) {
  for (const key of ['nowPlacement', 'laterPlacement'] as const) {
    const links = new Map<string, string | null>()
    for (const change of changes) if (change.key === key) {
      links.set(change.id, (undo ? change.before : change.after).parentId)
    }
    const checked = new Set<string>()
    for (const id of links.keys()) {
      const path = new Set<string>()
      let cursor: string | null = id
      while (cursor && !checked.has(cursor)) {
        if (path.has(cursor)) return false
        path.add(cursor)
        const row = raw.get(cursor)
        if (!row || !current(row)) break
        cursor = links.has(cursor) ? links.get(cursor)! : position(row, key).parentId
      }
      path.forEach(id => checked.add(id))
    }
  }
  return true
}

// The renderer can preview all roots in its already-filtered snapshot.
export const planMoveCount = (plans: Plan[], move: PlanMove) => prepare(plans, move, true)?.count ?? 0

function apply(raw: Map<string, Plan>, changes: Delta[], now: number, undo: boolean) {
  const touched = new Set<string>()
  for (const change of changes) {
    const p = raw.get(change.id)!
    if (!touched.has(p.id)) {
      p.contentAt = planContentTime(p)
      p.updatedAt = Math.max(now, p.updatedAt + 1, p.createdAt + 1)
      touched.add(p.id)
    }
    if (change.key === 'task') {
      Object.assign(p, undo ? change.before : change.after)
      if (change.group === 'personal' && change.before.parentId !== change.after.parentId) p.planGroup = 'personal'
      if (p.sortOrder === undefined) delete p.sortOrder
      p.movedAt = p.updatedAt
    } else {
      p[change.key] = { ...(undo ? change.before : change.after), updatedAt: p.updatedAt }
    }
  }
}

export function movePlan(plans: Plan[], move: PlanMove, now: number, allGroups = true) {
  const result = prepare(plans, move, allGroups)
  if (!result) return null
  const raw = new Map(plans.map(p => [p.id, p]))
  apply(raw, result.changes, now, false)
  return result
}

export function undoPlanMove(plans: Plan[], undo: PlanMoveUndo, now: number) {
  const raw = new Map(plans.map(p => [p.id, p]))
  const personal = personalPlans(plans)
  for (const change of undo.changes) {
    const p = raw.get(change.id)
    if (!p || !current(p) || personal.has(p.id) !== (change.group === 'personal')) return false
    if (change.key === 'task' ? !same(change.after, p) : !samePlace(change.after, position(p, change.key))) return false
    const parent = change.before.parentId
    if (parent && parent !== change.after.parentId) {
      const row = raw.get(parent)
      if (!row || !current(row) || row.stage || personal.has(parent) !== (change.group === 'personal')) return false
    }
  }
  if (!validLinks(raw, undo.changes, true)) return false
  apply(raw, undo.changes, now, true)
  return true
}

// Promote only direct children of the removed theme in each graph. Its two
// visual parents can differ from each other and from the legacy parent.
export function promotePlanChildren(plans: Plan[], root: Plan, now: number) {
  const personal = personalPlans(plans)
  for (const p of plans) {
    if (!live(p) || p.id === root.id || ![p.parentId, p.nowPlacement?.parentId, p.laterPlacement?.parentId].includes(root.id)) continue
    const at = Math.max(now, p.createdAt + 1, p.updatedAt + 1)
    const parent = (key?: Slot) => {
      const id = key ? position(root, key).parentId : root.parentId
      return id && id !== p.id && id !== root.id && personal.has(id) === personal.has(p.id) ? id : null
    }
    p.contentAt = planContentTime(p)
    if (!p.stage) {
      for (const key of ['nowPlacement', 'laterPlacement'] as const) {
        const previous = position(p, key)
        if (previous.parentId !== root.id || p.weight && !p[key] && !p.pinned) continue
        p[key] = { ...previous, parentId: parent(key), updatedAt: at }
      }
    }
    if (p.parentId === root.id) {
      if (personal.has(p.id)) p.planGroup = 'personal'
      p.parentId = p.stage ? parent(slot(p.stage === 'now' ? 'now' : 'later')) : parent()
      p.movedAt = at
    }
    p.updatedAt = at
  }
}
