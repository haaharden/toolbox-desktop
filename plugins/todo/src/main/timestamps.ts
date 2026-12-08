import type { Todo } from '../model'

type Stamped = { updatedAt: number; deletedAt: number | null }

export const categoryEffectiveTs = ({ updatedAt, deletedAt }: Stamped) => Math.max(updatedAt, deletedAt ?? 0)

export function effectiveTs(item: Stamped & { createdAt?: unknown }) {
  return Math.max(categoryEffectiveTs(item), typeof item.createdAt === 'number' ? item.createdAt : 0)
}

export const todoEffectiveTs = (item: Todo) => Math.max(effectiveTs(item), item.doneAt ?? 0)
export const memoEffectiveTs = (item: Stamped & { createdAt: number; archivedAt: number | null }) => Math.max(effectiveTs(item), item.archivedAt ?? 0)
export function vaultEffectiveTs(kind: string, record: { [key: string]: unknown }) {
  const stamp = (...fields: string[]) => Math.max(0, ...fields.map(key => typeof record[key] === 'number' ? record[key] as number : 0))
  return Math.max(stamp('createdAt', 'updatedAt', 'deletedAt'), kind === 'memo' ? stamp('archivedAt') : kind === 'todo' ? stamp('doneAt') : 0)
}

export const monotonicTs = (now: number, previous: number) => Math.max(now, previous + 1)
