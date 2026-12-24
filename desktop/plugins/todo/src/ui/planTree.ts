import { planDone } from '../model'
import type { Plan } from '../model'
import { sortByOrder } from './dnd'
import { appendGroup } from './shared'

export type StageId = 'now' | 'later'
export const planPeriod = (stage: Plan['stage']) => stage === 'next' ? 'later' : stage

// A shared theme may contain work and personal plans. Include just the paths
// needed by this group, without changing the stored parent links.
export function currentBranches(tree: PlanTreeIndex, belongs: (row: Plan) => boolean) {
  const paths = new Set<string>()
  for (const row of tree.byId.values()) {
    if (!belongs(row) || (!tree.isContainer(row) && row.stage !== 'now')) continue
    let cursor: Plan | undefined = row
    while (cursor && !paths.has(cursor.id)) {
      paths.add(cursor.id)
      cursor = cursor.parentId ? tree.byId.get(cursor.parentId) : undefined
    }
  }
  return paths
}

export function isRootTheme(plan: Plan): boolean {
  return plan.parentId === null && !plan.stage && !plan.weight
}

export interface PlanTreeIndex {
  byId: Map<string, Plan>
  childrenByParent: Map<string, Plan[]>
  themes: Plan[]
  actionable: Plan[]
  isRootTheme: (plan: Plan) => boolean
  isSubTheme: (plan: Plan) => boolean
  isContainer: (plan: Plan) => boolean
  rootThemeOf: (plan: Plan) => Plan | undefined
  directSubThemes: (parentId: string) => Plan[]
  directTasks: (parentId: string, stage?: StageId) => Plan[]
  subtreeTasks: (parentId: string, stage?: StageId) => Plan[]
  collectDescendantIds: (parentId: string) => Set<string>
  containerPathLabel: (node: Plan) => string
  containerChoices: (excludeId?: string) => Array<{ id: string; label: string; depth: number }>
  hasAncestor: (nodeId: string | null | undefined, ancestorId: string) => boolean
}

export function sortManualPlans(items: Plan[]): Plan[] {
  return sortByOrder(items).sort((a, b) =>
    Number(planDone(a)) - Number(planDone(b)) ||
    (a.sortOrder === b.sortOrder ? Number(b.stage === 'next') - Number(a.stage === 'next') : 0))
}

export function buildPlanTree(plans: Plan[]): PlanTreeIndex {
  const byId = new Map(plans.map(row => [row.id, row]))
  const childrenByParent = new Map<string, Plan[]>()
  for (const row of plans) {
    if (row.parentId && byId.has(row.parentId)) appendGroup(childrenByParent, row.parentId, row)
  }
  for (const [parentId, items] of childrenByParent) {
    childrenByParent.set(parentId, sortByOrder(items))
  }

  const subThemeCache = new Map<string, boolean>()
  const computeIsSubTheme = (item: Plan, visiting = new Set<string>()): boolean => {
    if (!item.parentId) return false
    const cached = subThemeCache.get(item.id)
    if (cached !== undefined) return cached
    if (visiting.has(item.id)) return false
    visiting.add(item.id)
    const parent = byId.get(item.parentId)
    const parentIsContainer = Boolean(parent && (isRootTheme(parent) || computeIsSubTheme(parent, visiting)))
    const hasKids = (childrenByParent.get(item.id)?.length ?? 0) > 0
    const result = Boolean(parentIsContainer && !item.stage && (item.pinned || !item.weight || hasKids))
    subThemeCache.set(item.id, result)
    return result
  }

  const isSubTheme = (item: Plan) => computeIsSubTheme(item)
  const isContainer = (item: Plan) => isRootTheme(item) || isSubTheme(item)

  const rootThemeOf = (item: Plan): Plan | undefined => {
    let cursor: Plan | undefined = item
    const seen = new Set<string>()
    while (cursor?.parentId && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      cursor = byId.get(cursor.parentId)
    }
    return cursor && isRootTheme(cursor) ? cursor : undefined
  }

  const themes = sortByOrder(plans.filter(isRootTheme))
  const actionable = plans.filter(item => !isContainer(item))

  const directSubThemes = (parentId: string) =>
    (childrenByParent.get(parentId) ?? []).filter(isSubTheme)

  const directTasks = (parentId: string, stage?: StageId) => {
    const items = (childrenByParent.get(parentId) ?? []).filter(
      item => !isSubTheme(item) && (stage === undefined || planPeriod(item.stage) === stage),
    )
    return sortManualPlans(items)
  }

  const subtreeTasks = (parentId: string, stage?: StageId): Plan[] => {
    const out: Plan[] = []
    const seen = new Set<string>()
    const walk = (id: string) => {
      if (seen.has(id)) return
      seen.add(id)
      for (const child of childrenByParent.get(id) ?? []) {
        if (isSubTheme(child)) {
          walk(child.id)
        } else if (stage === undefined || planPeriod(child.stage) === stage) {
          out.push(child)
        }
      }
    }
    walk(parentId)
    return out
  }

  const collectDescendantIds = (parentId: string): Set<string> => {
    const out = new Set<string>()
    const walk = (id: string) => {
      for (const child of childrenByParent.get(id) ?? []) {
        if (out.has(child.id)) continue
        out.add(child.id)
        walk(child.id)
      }
    }
    walk(parentId)
    return out
  }

  const containerPathLabel = (node: Plan): string => {
    const parts: string[] = []
    let cursor: Plan | undefined = node
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      parts.unshift(cursor.title)
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    return parts.join(' / ')
  }

  const containerChoices = (excludeId?: string) => {
    const excluded = excludeId ? new Set<string>([excludeId, ...collectDescendantIds(excludeId)]) : new Set<string>()
    const choices: Array<{ id: string; label: string; depth: number }> = []
    const walk = (node: Plan, depth: number, prefix: string) => {
      if (excluded.has(node.id)) return
      const label = prefix ? `${prefix} / ${node.title}` : node.title
      choices.push({ id: node.id, label, depth })
      for (const sub of directSubThemes(node.id)) {
        walk(sub, depth + 1, label)
      }
    }
    for (const theme of themes) walk(theme, 0, '')
    return choices
  }

  const hasAncestor = (nodeId: string | null | undefined, ancestorId: string): boolean => {
    let cursor = nodeId ? byId.get(nodeId) : undefined
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      if (cursor.id === ancestorId) return true
      seen.add(cursor.id)
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    return false
  }

  return {
    byId,
    childrenByParent,
    themes,
    actionable,
    isRootTheme,
    isSubTheme,
    isContainer,
    rootThemeOf,
    directSubThemes,
    directTasks,
    subtreeTasks,
    collectDescendantIds,
    containerPathLabel,
    containerChoices,
    hasAncestor,
  }
}
