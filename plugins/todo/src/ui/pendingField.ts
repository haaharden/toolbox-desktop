import { useCallback, useEffect, useReducer, useRef } from 'react'
import { live } from '../model'
import type { Plan, Todo } from '../model'

type SavedRow = { id: string; updatedAt: number; deletedAt: number | null }
type Pending<Value> = { value: Value; savedAt?: number; failed?: boolean }

// Keep drafts across remounts and stale snapshots. A rejected write stays editable
// until retried, while a successful write is discarded once its snapshot arrives.
export function usePendingFields<Row extends SavedRow, Key extends keyof Row>(rows: Row[] | undefined) {
  const pending = useRef(new Map<string, Map<Key, Pending<Row[Key]>>>())
  const [version, refresh] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    if (!rows || !pending.current.size) return
    for (const row of rows) {
      const edits = pending.current.get(row.id)
      if (!edits) continue
      for (const [key, edit] of edits) {
        if (!live(row) || (edit.savedAt !== undefined && row.updatedAt >= edit.savedAt)) edits.delete(key)
      }
      if (!edits.size) pending.current.delete(row.id)
    }
  }, [rows, version])

  const get = useCallback(<Field extends Key>(row: Row, key: Field): Row[Field] => {
    const edit = pending.current.get(row.id)?.get(key)
    return edit && (edit.savedAt === undefined || row.updatedAt < edit.savedAt) ? edit.value as Row[Field] : row[key]
  }, [])

  const failed = useCallback((id: string): Partial<Pick<Row, Key>> => {
    return Object.fromEntries([...(pending.current.get(id) ?? [])]
      .filter(([, edit]) => edit.failed).map(([key, edit]) => [key, edit.value])) as Partial<Pick<Row, Key>>
  }, [])

  const track = useCallback((id: string, patch: Partial<Pick<Row, Key>>, request: Promise<Row>) => {
    const edits = pending.current.get(id) ?? new Map<Key, Pending<Row[Key]>>()
    const batch = Object.entries(patch).map(([key, value]) => [key, { value }] as [Key, Pending<Row[Key]>])
    for (const [key, edit] of batch) edits.set(key, edit)
    pending.current.set(id, edits)
    refresh()
    const settle = (saved?: Row) => {
      for (const [key, edit] of batch) {
        if (edits.get(key) !== edit) continue
        if (saved) {
          edit.value = saved[key]
          edit.savedAt = saved.updatedAt
        } else edit.failed = true
      }
      refresh()
    }
    void request.then(saved => settle(saved), () => settle())
  }, [])

  return { get, failed, track }
}

type Drafts<Row, Key extends keyof Row> = {
  get: <Field extends Key>(row: Row, key: Field) => Row[Field]
  failed: (id: string) => Partial<Pick<Row, Key>>
  save: (id: string, patch: Partial<Pick<Row, Key>>) => Promise<Row>
}
export type TodoDrafts = Drafts<Todo, 'text' | 'nextStep'>
export type PlanDrafts = Drafts<Plan, 'title' | 'note' | 'milestones' | 'horizonType' | 'periodKey'>
export type PlanMilestones = {
  get: (plan: Plan) => Plan['milestones']
  edit: (plan: Plan, update: (current: Plan['milestones']) => Plan['milestones']) => Promise<Plan>
}
