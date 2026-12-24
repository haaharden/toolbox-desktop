import { localSlot } from '../diet/shared'

export const mealLabels = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' }
export type MealType = keyof typeof mealLabels

export interface Analysis {
  version: 1
  mealId: string
  dateKey: string
  mealType: string
  analyzedAt: number
  summary: string
  foods: string[]
  riskLevel: string
  siboNotes: string
  detailMarkdown: string
  confirmed: boolean
  inputVersion: string | null
}

export interface Meal {
  id: string
  dateKey: string
  mealType: MealType
  capturedAt: number
  fileStem: string
  hash: string | null
  note: string
  analysis: Analysis | null
  updatedAt: number
  deletedAt: number | null
  zone: string
}

export interface MealData { version: 1; records: Meal[] }

export const textOnly = (r: Pick<Meal, 'fileStem'>) => r.fileStem.startsWith('card-')

export function pendingPhoto(meals: Meal[], skipped: string, now: Date) {
  const { day, meal } = localSlot(now)
  const key = day + ':' + meal
  if (meal === 'snack' || skipped === key) return null
  const same = meals.filter(r => r.deletedAt === null && r.dateKey === day && r.mealType === meal)
  if (same.some(r => r.hash && !textOnly(r))) return null
  return { day, meal, key, cards: same.filter(textOnly) }
}
export type PendingPhoto = NonNullable<ReturnType<typeof pendingPhoto>>
