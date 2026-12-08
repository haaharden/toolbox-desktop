import { useCallback, useEffect, useReducer, useRef } from 'react'
import { live } from '../model'
import type { Plan, Todo } from '../model'

type SavedRow = { id: string; updatedAt: number; deletedAt: number | null }
type Pending<Value> = { value: Value; savedAt?: number }

// Keep the field visible across remounts and snapshots that predate the write.
// The RPC result's row timestamp tells us when a snapshot has caught up.
export function usePendingField<Row extends SavedRow, Key extends keyof Row>(rows: Row[] | undefined, key: Key) {
  const pending = useRef(new Map<string, Pending<Row[Key]>>())
  const [version, refresh] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    if (!rows || !pending.current.size) return
    for (const row of rows) {
      const edit = pending.current.get(row.id)
      if (edit && (!live(row) || (edit.savedAt !== undefined && row.updatedAt >= edit.savedAt))) {
        pending.current.delete(row.id)
      }
    }
  }, [rows, version])

  const get = useCallback((row: Row) => {
    const edit = pending.current.get(row.id)
    return edit && (edit.savedAt === undefined || row.updatedAt < edit.savedAt) ? edit.value : row[key]
  }, [key])

  const track = useCallback((id: string, value: Row[Key], request: Promise<Row>) => {
    const edit: Pending<Row[Key]> = { value }
    pending.current.set(id, edit)
    refresh()
    void request.then(saved => {
      if (pending.current.get(id) !== edit) return
      edit.value = saved[key]
      edit.savedAt = saved.updatedAt
      refresh()
    }, () => {
      if (pending.current.get(id) !== edit) return
      pending.current.delete(id)
      refresh()
    })
  }, [key])

  return [get, track] as const
}

export type TodoDraft = Partial<Pick<Todo, 'text' | 'nextStep'>>
export type TodoDrafts = {
  text: (item: Todo) => string
  nextStep: (item: Todo) => string
  save: (id: string, patch: TodoDraft) => Promise<Todo>
}
export type PlanMilestones = {
  get: (plan: Plan) => Plan['milestones']
  edit: (plan: Plan, update: (current: Plan['milestones']) => Plan['milestones']) => Promise<Plan>
}
