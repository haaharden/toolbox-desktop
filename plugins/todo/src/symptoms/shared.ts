export interface Symptom {
  id: string
  /** Local wall time at occurrence, independent of device zone on review. */
  occurredAt: string
  labels: string[]
  severity: '' | '轻' | '中' | '重'
  note: string
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface SymptomData { version: 1; records: Symptom[] }
