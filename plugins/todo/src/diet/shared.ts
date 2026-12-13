export const dietSafetyLabels = {
  safe: '安全常吃',
  caution: '限量尝试',
  avoid: '雷区避开',
} as const
export type DietSafety = keyof typeof dietSafetyLabels

export const dietItemKindLabels = {
  ingredient: '食材',
  seasoning: '调料',
  minefield: '雷区',
} as const
export type DietItemKind = keyof typeof dietItemKindLabels

export const dietSeverityLabels = {
  high: '高危红线',
  medium: '中度敏感',
  low: '轻度注意',
} as const
export type DietSeverity = keyof typeof dietSeverityLabels

export const dietMealTagLabels = {
  breakfast: '早',
  lunch: '午',
  dinner: '晚',
  snack: '加',
} as const
export type DietMealTag = keyof typeof dietMealTagLabels

export interface DietRecipe {
  id: string
  name: string
  mealTags: DietMealTag[]
  safety: 'safe' | 'caution'
  safePortion: string
  ingredients: string[]
  seasonings: string[]
  steps: string
  note: string
  pinned: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface DietItem {
  id: string
  kind: DietItemKind
  name: string
  category: string
  safety: DietSafety
  safeAmount: string
  reaction: string
  severity: DietSeverity
  note: string
  pinned: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface DietGuideData {
  version: 1
  recipes: DietRecipe[]
  items: DietItem[]
}
