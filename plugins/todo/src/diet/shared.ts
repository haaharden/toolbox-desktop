export const dietSafetyLabels = {
  safe: '耐受',
  caution: '谨慎',
  avoid: '避免',
} as const
export type DietSafety = keyof typeof dietSafetyLabels

export const dietItemKindLabels = {
  ingredient: '食材',
  seasoning: '调味料',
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

export type Part = {
  itemId: string
  kind: 'ingredient' | 'seasoning'
  name: string
  amount: string
  optional: boolean
  substitute: boolean
}
export type RecipeExtra = {
  number: string
  group: string
  servings: string
  intro: string
  groupNote: string
  tip: string
  replacement: string
  parts: Part[]
  base: string
}
export type ItemExtra = { pending: boolean; pairing: string; usage: string; base: string }
export type Trigger = 'time' | 'recipe' | 'record'
export type Frequency = 'meal' | 'daily' | 'selected' | 'manual'
export type DietRow = { id: string; createdAt: number; updatedAt: number; deletedAt: number | null }
export type Notice = DietRow & {
  text: string
  category: string
  important: boolean
  pinned: boolean
  enabled: boolean
  frequency: Frequency
  mealTags: DietMealTag[]
  triggers: Trigger[]
  time: string
  itemIds: string[]
  recipeIds: string[]
  base: string
}
export type Check = { noticeId: string; dateKey: string; meal: DietMealTag | ''; confirmedAt: number }
export type Manual = DietRow & { title: string; markdown: string }
export interface DietRecipe {
  extra?: RecipeExtra | null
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
  extra?: ItemExtra | null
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
  notices: Notice[]
  checks: Check[]
  manuals: Manual[]
  noticeOrder?: { ids: string[]; updatedAt: number }
}

export type Removal = { id: string; collection: 'items' | 'notices'; updatedAt: number; until: number }
export type DietView = DietGuideData & { undo: (Removal & { label: string })[] }

export function orderedNotices(doc: DietGuideData) {
  const indexes = new Map(doc.noticeOrder?.ids.map((id, i) => [id, i]))
  const rank = (n: Notice) => indexes.get(n.id) ?? indexes.size
  return doc.notices.filter(n => n.deletedAt == null).sort((a, b) =>
    rank(a) - rank(b) || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function portion(value: string) {
  const amount = value.trim()
  return /^\d+(?:\.\d+)?$/.test(amount) ? amount + '克' : amount
}

export const tolerance = (item: DietItem) =>
  item.safety === 'caution' && item.extra?.pending ? '待确认' : dietSafetyLabels[item.safety]

export const mealAt = (hour: number): DietMealTag =>
  hour < 5 || hour >= 21 ? 'snack' : hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : 'dinner'

export const checkMeal = (n: Notice, meal: DietMealTag) =>
  n.frequency === 'daily' || n.frequency === 'manual' ? '' : meal

export function confirmed(checks: Check[], n: Notice, date: string, meal: DietMealTag) {
  return checks.some(c => c.noticeId === n.id && c.dateKey === date && c.meal === checkMeal(n, meal))
}

export function matches(n: Notice, trigger: Trigger, meal: DietMealTag, recipeId = '', itemIds: string[] = []) {
  return n.deletedAt == null && n.enabled && n.frequency !== 'manual' && n.triggers.includes(trigger) &&
    (n.frequency !== 'selected' || n.mealTags.includes(meal)) &&
    ((!n.recipeIds.length && !n.itemIds.length) || n.recipeIds.includes(recipeId) || n.itemIds.some(i => itemIds.includes(i)))
}

export function recipeParts(r: DietRecipe, items: DietItem[]): Part[] {
  if (r.extra?.parts.length) return r.extra.parts
  // Legacy free text can be a quantity or an alias. Bind only exact, unique names in the right library.
  return (['ingredient', 'seasoning'] as const).flatMap(kind =>
    (kind === 'ingredient' ? r.ingredients : r.seasonings).map(name => {
      const found = items.filter(i => i.kind === kind && i.name === name)
      return { itemId: found.length === 1 ? found[0]!.id : '', name, kind, amount: '', optional: false, substitute: false }
    }))
}

export function partLabel(part: Part) {
  return [part.name, part.amount, part.optional && !part.amount.includes('可省') && '（可省）'].filter(Boolean).join(' ')
}

export function linkedItem(part: Part, items: DietItem[]) {
  return items.find(i => i.id === part.itemId && i.kind === part.kind && i.deletedAt == null)
}

export function warnings(recipe: DietRecipe, items: DietItem[], substitutes = false) {
  const avoid = items.filter(i => i.deletedAt == null && (i.kind === 'minefield' || i.safety === 'avoid'))
  const recipeHit = !substitutes && avoid.some(i => i.name.trim().toLowerCase() === recipe.name.trim().toLowerCase())
  const seen = new Set<string>()
  const out: Part[] = []
  if (recipeHit) {
    out.push({ itemId: '', kind: 'ingredient', name: recipe.name, amount: '', optional: false, substitute: false })
    seen.add(recipe.name.trim().toLowerCase())
  }
  for (const p of recipeParts(recipe, items)) {
    if (Boolean(p.substitute) !== substitutes) continue
    const linked = linkedItem(p, items)
    const pName = p.name.trim().toLowerCase()
    const lName = linked?.name.trim().toLowerCase()
    const hit = avoid.some(i => {
      const iName = i.name.trim().toLowerCase()
      return i === linked || iName === pName || (lName !== undefined && iName === lName) ||
        (!p.itemId && pName.startsWith(iName) && /^[\s\d（(]/.test(p.name.trim().slice(i.name.trim().length)))
    })
    const key = (linked?.name ?? p.name).trim().toLowerCase()
    if (hit && !seen.has(key)) {
      seen.add(key)
      out.push(p)
    }
  }
  return out
}

export function mealPrefill(r: DietRecipe, items: DietItem[]) {
  const parts = recipeParts(r, items).filter(p => !p.substitute)
  const taste = !parts.some(p => p.kind === 'seasoning') ? r.seasonings.join('、') : ''
  return [r.name, parts.map(partLabel).join('、'), taste].filter(Boolean).join('\n')
}

export function localSlot(now: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    day: [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-'),
    time: pad(now.getHours()) + ':' + pad(now.getMinutes()),
    meal: mealAt(now.getHours()),
  }
}

export function timedNotices(doc: Pick<DietGuideData, 'notices' | 'checks'>, now: Date) {
  const { day, time, meal } = localSlot(now)
  return doc.notices.filter(n => matches(n, 'time', meal) && n.time <= time &&
    (n.frequency === 'daily' || mealAt(Number(n.time.slice(0, 2))) === meal) && !confirmed(doc.checks, n, day, meal))
}
