import type { DailyReflectionCheckin, Todo } from '../model'

type Stamped = { updatedAt: number; deletedAt: number | null }

export const categoryEffectiveTs = ({ updatedAt, deletedAt }: Stamped) => Math.max(updatedAt, deletedAt ?? 0)

export function effectiveTs(item: Stamped & { createdAt?: unknown }) {
  return Math.max(categoryEffectiveTs(item), typeof item.createdAt === 'number' ? item.createdAt : 0)
}

export const todoEffectiveTs = (item: Todo) => Math.max(effectiveTs(item), item.doneAt ?? 0)
export const memoEffectiveTs = (item: Stamped & { createdAt: number; archivedAt: number | null }) => Math.max(effectiveTs(item), item.archivedAt ?? 0)
export const dailyCheckinEffectiveTs = (item: DailyReflectionCheckin) => Math.max(effectiveTs(item), item.completedAt ?? 0)

export const monotonicTs = (now: number, previous: number) => Math.max(now, previous + 1)
