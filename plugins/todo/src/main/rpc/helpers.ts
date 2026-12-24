import { randomUUID } from 'node:crypto'
import { isDateKey } from '../../dates'
import { category, live, record, string } from '../../model'
import type { Decoder, Documents, Extensions } from '../../model'
import type { ChangePort } from '../servicePorts'
import { active } from '../state'
import { effectiveTs, monotonicTs } from '../timestamps'

export type SoftDeletable = { id: string; deletedAt: number | null; updatedAt: number }
export type TreeItem = SoftDeletable & { parentId: string | null }

export const normalizeText = (value: string) => value.replace(/\r\n?/g, '\n')
export const fields = (value: Extensions, keys: string[]) =>
  Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]))
export const id = (value: Extensions) => string(value.id, 'ID')
export const optional = (value: unknown, label?: string) =>
  value === undefined || value === null ? value : normalizeText(string(value, label))
export const required = (value: unknown, label: string) => {
  const text = normalizeText(string(value, label)).trim()
  if (!text) throw new Error('请填写' + label)
  return text
}
export const dateKey = (value: unknown) => {
  const key = string(value, '日期')
  if (!isDateKey(key)) throw new Error('日期无效')
  return key
}
export const args = (value: unknown) => record(value ?? {})
export const stringArray = (value: unknown) => Array.isArray(value) ? value.map(item => string(item)) : []
export const isChild = (child: TreeItem, parent: TreeItem) => child.parentId === parent.id && live(child)

// Check inside the write lock: a queued request may outlive a switch away from the full view.
export function changeThinking<T>(service: ChangePort, mutate: (docs: Documents, now: number) => T) {
  return service.change((docs, settings, now) => {
    if (settings.tasksFolded || settings.lifeOnly) throw new Error('请在全部视图中操作思考内容')
    return mutate(docs, now)
  })
}

export function checkRevision(row: { updatedAt: number; content: string }, expected: unknown) {
  if (expected === undefined) return
  const previous = args(expected)
  if (row.updatedAt !== previous.updatedAt || row.content !== previous.content) {
    throw new Error('内容已变更，请先保留你的修改，再查看最新内容')
  }
}

export function save<T extends Extensions & SoftDeletable>(
  values: T[],
  value: Extensions,
  decode: Decoder<T>,
  now: number,
  effective: (item: T) => number = effectiveTs,
) {
  const existing = typeof value.id === 'string' ? active(values, value.id) : undefined
  const timestamps = decode === category ? {} : { createdAt: existing?.createdAt ?? now }
  const updatedAt = existing ? monotonicTs(now, effective(existing)) : now
  const item = decode({ ...existing, ...value, ...timestamps, id: existing?.id ?? randomUUID(), updatedAt })
  if (existing) values[values.indexOf(existing)] = item
  else values.unshift(item)
  return item
}

export function remove<T extends SoftDeletable>(item: T, now: number, effective: (item: T) => number = effectiveTs) {
  item.updatedAt = item.deletedAt = monotonicTs(now, effective(item))
}

export function removeBranch<T extends TreeItem>(
  items: T[],
  rootId: string,
  now: number,
  effective: (item: T) => number = effectiveTs,
) {
  const root = active(items, rootId)
  const queue: TreeItem[] = [root]
  const seen = new Set<string>([root.id])
  while (queue.length) {
    const node = queue.shift()!
    remove(node as T, now, effective)
    for (const child of items) {
      if (isChild(child, node) && !seen.has(child.id)) {
        seen.add(child.id)
        queue.push(child)
      }
    }
  }
}

export function requireParent<T extends TreeItem>(
  items: T[],
  parentId: string,
  previous: T | undefined,
  label: string,
  maxDepth: number | null = 2,
) {
  const byId = new Map(items.filter(live).map(item => [item.id, item]))
  const parent = byId.get(parentId)
  if (!parent) throw new Error('找不到父级' + label)
  let parentDepth = 0
  let cursor: TreeItem | undefined = parent
  const visited = new Set<string>()
  while (cursor) {
    if (previous && cursor.id === previous.id) throw new Error('不能把' + label + '挂到自己或子项下面')
    if (visited.has(cursor.id)) break
    visited.add(cursor.id)
    parentDepth++
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
  }
  if (maxDepth !== null) {
    const subtreeHeight = (nodeId: string, guard = new Set<string>()): number => {
      if (guard.has(nodeId)) return 1
      guard.add(nodeId)
      let best = 1
      for (const item of byId.values()) {
        if (item.parentId === nodeId) best = Math.max(best, 1 + subtreeHeight(item.id, guard))
      }
      return best
    }
    const height = previous ? subtreeHeight(previous.id) : 1
    if (parentDepth + height > maxDepth) {
      throw new Error(label + (maxDepth === 2 ? '最多支持两层' : maxDepth === 3 ? '最多支持三层' : `最多支持${maxDepth}层`))
    }
  }
  return parent
}

export function nextLeadingOrder(items: readonly { sortOrder?: number }[]) {
  const orders = items.map(item => item.sortOrder).filter((order): order is number => order !== undefined)
  return orders.length ? Math.min(...orders) - 1 : undefined
}
