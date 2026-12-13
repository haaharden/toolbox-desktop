import {
  dietItemKindLabels,
  dietMealTagLabels,
  dietSafetyLabels,
  dietSeverityLabels,
  type DietGuideData,
  type DietItem,
  type DietItemKind,
  type DietMealTag,
  type DietRecipe,
  type DietSafety,
  type DietSeverity,
} from '../shared'

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error('饮食菜单数据格式无效，已保留本机记录')
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function cleanStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
}

function parseMealTags(value: unknown): DietMealTag[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<DietMealTag>()
  const out: DietMealTag[] = []
  for (const raw of value) {
    if (typeof raw === 'string' && Object.hasOwn(dietMealTagLabels, raw) && !seen.has(raw as DietMealTag)) {
      seen.add(raw as DietMealTag)
      out.push(raw as DietMealTag)
    }
  }
  return out
}

function parseRecipe(raw: unknown): DietRecipe {
  requireValue(raw && typeof raw === 'object' && !Array.isArray(raw))
  const r = raw as Record<string, unknown>
  requireValue(
    typeof r.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(r.id) &&
    typeof r.name === 'string' &&
    Number.isSafeInteger(r.createdAt) &&
    Number.isSafeInteger(r.updatedAt) &&
    (r.deletedAt === null || r.deletedAt === undefined || Number.isSafeInteger(r.deletedAt)),
  )
  const safety = r.safety === 'caution' ? 'caution' : 'safe'
  return {
    id: r.id as string,
    name: (r.name as string).trim(),
    mealTags: parseMealTags(r.mealTags),
    safety,
    safePortion: typeof r.safePortion === 'string' ? r.safePortion.trim() : '',
    ingredients: cleanStringArray(r.ingredients),
    seasonings: cleanStringArray(r.seasonings),
    steps: typeof r.steps === 'string' ? r.steps.replace(/\r\n?/g, '\n').trim() : '',
    note: typeof r.note === 'string' ? r.note.replace(/\r\n?/g, '\n').trim() : '',
    pinned: Boolean(r.pinned),
    createdAt: r.createdAt as number,
    updatedAt: r.updatedAt as number,
    deletedAt: (r.deletedAt ?? null) as number | null,
  }
}

function parseItem(raw: unknown): DietItem {
  requireValue(raw && typeof raw === 'object' && !Array.isArray(raw))
  const it = raw as Record<string, unknown>
  requireValue(
    typeof it.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(it.id) &&
    typeof it.name === 'string' &&
    typeof it.kind === 'string' && Object.hasOwn(dietItemKindLabels, it.kind) &&
    Number.isSafeInteger(it.createdAt) &&
    Number.isSafeInteger(it.updatedAt) &&
    (it.deletedAt === null || it.deletedAt === undefined || Number.isSafeInteger(it.deletedAt)),
  )
  const kind = it.kind as DietItemKind
  const defaultSafety: DietSafety = kind === 'minefield' ? 'avoid' : 'safe'
  const safety: DietSafety =
    typeof it.safety === 'string' && Object.hasOwn(dietSafetyLabels, it.safety)
      ? (it.safety as DietSafety)
      : defaultSafety
  const severity: DietSeverity =
    typeof it.severity === 'string' && Object.hasOwn(dietSeverityLabels, it.severity)
      ? (it.severity as DietSeverity)
      : (kind === 'minefield' ? 'high' : 'low')
  return {
    id: it.id as string,
    kind,
    name: (it.name as string).trim(),
    category: typeof it.category === 'string' ? it.category.trim() : '',
    safety: kind === 'minefield' ? 'avoid' : safety,
    safeAmount: typeof it.safeAmount === 'string' ? it.safeAmount.trim() : '',
    reaction: typeof it.reaction === 'string' ? it.reaction.replace(/\r\n?/g, '\n').trim() : '',
    severity,
    note: typeof it.note === 'string' ? it.note.replace(/\r\n?/g, '\n').trim() : '',
    pinned: Boolean(it.pinned),
    createdAt: it.createdAt as number,
    updatedAt: it.updatedAt as number,
    deletedAt: (it.deletedAt ?? null) as number | null,
  }
}

export function data(recipes: DietRecipe[], items: DietItem[]): DietGuideData {
  return {
    version: 1,
    recipes: [...recipes].sort((a, b) => compare(a.id, b.id)),
    items: [...items].sort((a, b) => compare(a.id, b.id)),
  }
}

export function decode(value: unknown): DietGuideData {
  requireValue(value && typeof value === 'object' && !Array.isArray(value))
  const d = value as Record<string, unknown>
  requireValue(d.version === 1)
  const recipes = Array.isArray(d.recipes) ? d.recipes.map(parseRecipe) : []
  const items = Array.isArray(d.items) ? d.items.map(parseItem) : []
  return data(recipes, items)
}

function lwwBy<T extends { id: string; updatedAt: number; deletedAt: number | null }>(a: T, b: T): number {
  return a.updatedAt - b.updatedAt ||
    Number(a.deletedAt !== null) - Number(b.deletedAt !== null) ||
    compare(JSON.stringify(a), JSON.stringify(b))
}

function mergeList<T extends { id: string; updatedAt: number; deletedAt: number | null }>(lists: T[][]): T[] {
  const byId = new Map<string, T[]>()
  for (const list of lists) {
    for (const row of list) {
      const group = byId.get(row.id)
      if (group) group.push(row)
      else byId.set(row.id, [row])
    }
  }
  return Array.from(byId.values(), versions => versions.sort(lwwBy).at(-1)!)
}

export function merge(documents: DietGuideData[]): DietGuideData {
  return data(
    mergeList(documents.map(d => d.recipes)),
    mergeList(documents.map(d => d.items)),
  )
}

export function details(value: unknown) {
  const doc = decode(value)
  const recipes = doc.recipes.filter(r => r.deletedAt === null)
  const items = doc.items.filter(it => it.deletedAt === null)
  const ingredients = items.filter(it => it.kind === 'ingredient')
  const seasonings = items.filter(it => it.kind === 'seasoning')
  const minefields = items.filter(it => it.kind === 'minefield')
  const lines: string[] = ['饮食菜单与雷区指南（供参考与同步可读备份）', '']
  if (recipes.length) {
    lines.push(`## 菜谱 (${recipes.length})`)
    for (const r of recipes) {
      const tags = r.mealTags.map(t => dietMealTagLabels[t]).join('/')
      lines.push(`- ${r.name}${tags ? ` [${tags}]` : ''}${r.safePortion ? ` · 安全量: ${r.safePortion}` : ''}${r.safety === 'caution' ? ' (限量)' : ''}`)
      if (r.ingredients.length) lines.push(`  食材: ${r.ingredients.join('、')}`)
      if (r.seasonings.length) lines.push(`  调料: ${r.seasonings.join('、')}`)
      if (r.steps) lines.push(`  做法: ${r.steps.replace(/\n+/g, ' / ')}`)
      if (r.note) lines.push(`  备注: ${r.note.replace(/\n+/g, ' / ')}`)
    }
    lines.push('')
  }
  if (ingredients.length) {
    lines.push(`## 食材安全库 (${ingredients.length})`)
    for (const it of ingredients) {
      lines.push(`- ${it.name}${it.category ? ` [${it.category}]` : ''} · ${dietSafetyLabels[it.safety]}${it.safeAmount ? ` · 安全量: ${it.safeAmount}` : ''}${it.note ? ` · ${it.note}` : ''}`)
    }
    lines.push('')
  }
  if (seasonings.length) {
    lines.push(`## 调料安全库 (${seasonings.length})`)
    for (const it of seasonings) {
      lines.push(`- ${it.name}${it.category ? ` [${it.category}]` : ''} · ${dietSafetyLabels[it.safety]}${it.safeAmount ? ` · 安全量: ${it.safeAmount}` : ''}${it.note ? ` · ${it.note}` : ''}`)
    }
    lines.push('')
  }
  if (minefields.length) {
    lines.push(`## 雷区清单 (${minefields.length})`)
    for (const it of minefields) {
      lines.push(`- [${dietSeverityLabels[it.severity]}] ${it.name}${it.category ? ` (${it.category})` : ''}${it.reaction ? ` · 反应: ${it.reaction}` : ''}${it.note ? ` · 替代/备注: ${it.note}` : ''}`)
    }
  }
  return [{
    path: ['饮食'],
    key: 'diet.guide',
    title: '饮食菜单与雷区.txt',
    content: lines.join('\n'),
  }]
}
