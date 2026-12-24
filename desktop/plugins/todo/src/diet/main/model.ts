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
  type Notice, type Manual, type Check, type Part, type ItemExtra, type RecipeExtra, tolerance,
} from '../shared.ts'

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error('饮食菜单数据格式无效，已保留本机记录')
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function obj(raw: unknown): Record<string, unknown> {
  requireValue(raw && typeof raw === 'object' && !Array.isArray(raw))
  return raw as Record<string, unknown>
}
function str(x: unknown): string { requireValue(typeof x === 'string'); return x }
function flag(x: unknown): boolean { requireValue(typeof x === 'boolean'); return x }
function id(x: unknown) { requireValue(/^[a-zA-Z0-9_-]{1,64}$/.test(str(x))); return x as string }
function ms(x: unknown) { requireValue(Number.isSafeInteger(x) && Number(x) >= 0); return x as number }
function stamps(x: Record<string, unknown>) {
  return { createdAt: ms(x.createdAt), updatedAt: ms(x.updatedAt), deletedAt: x.deletedAt == null ? null : ms(x.deletedAt) }
}
function choice<const T extends string>(x: unknown, choices: T[]): T {
  requireValue(choices.includes(str(x) as T))
  return x as T
}
function list<T>(xs: unknown, parse: (x: unknown) => T): T[] {
  requireValue(Array.isArray(xs))
  return xs.map(parse)
}
function part(raw: unknown): Part {
  const x = obj(raw)
  requireValue(str(x.name).trim())
  return { itemId: x.itemId === '' ? '' : id(x.itemId), kind: choice(x.kind, ['ingredient', 'seasoning']),
    name: str(x.name), amount: str(x.amount), optional: flag(x.optional), substitute: flag(x.substitute) }
}

export function recipeExtra(raw: unknown): RecipeExtra | null {
  if (raw == null) return null
  const x = obj(raw)
  return { number: str(x.number), group: str(x.group), servings: str(x.servings), intro: str(x.intro),
    groupNote: str(x.groupNote), tip: str(x.tip), replacement: str(x.replacement), parts: list(x.parts, part), base: str(x.base ?? '') }
}

export function itemExtra(raw: unknown): ItemExtra | null {
  if (raw == null) return null
  const x = obj(raw)
  return { pending: flag(x.pending), pairing: str(x.pairing), usage: str(x.usage), base: str(x.base ?? '') }
}

export function parseNotice(raw: unknown): Notice {
  const x = obj(raw)
  const n: Notice = {
    id: id(x.id), text: str(x.text), category: str(x.category), important: flag(x.important), pinned: flag(x.pinned),
    enabled: flag(x.enabled), frequency: choice(x.frequency, ['meal', 'daily', 'selected', 'manual']),
    mealTags: list(x.mealTags, v => choice(v, ['breakfast', 'lunch', 'dinner', 'snack'])),
    triggers: list(x.triggers, v => choice(v, ['recipe', 'record', 'time'])),
    time: str(x.time), itemIds: list(x.itemIds, id), recipeIds: list(x.recipeIds, id), base: str(x.base ?? ''), ...stamps(x),
  }
  if (!n.text.trim()) throw Error('请填写注意事项')
  if (n.frequency === 'selected' && !n.mealTags.length) throw Error('请选择餐别')
  if (n.frequency !== 'manual' && !n.triggers.length) throw Error('请选择触发方式')
  if ((n.time || n.triggers.includes('time')) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(n.time)) throw Error('请填写提醒时间')
  return n
}
function manual(raw: unknown): Manual {
  const x = obj(raw)
  return { id: id(x.id), title: str(x.title), markdown: str(x.markdown), ...stamps(x) }
}
function check(raw: unknown): Check {
  const x = obj(raw), dateKey = str(x.dateKey)
  requireValue(/^\d{4}-\d\d-\d\d$/.test(dateKey) && Number.isFinite(Date.parse(dateKey)) &&
    new Date(dateKey).toISOString().slice(0, 10) === dateKey)
  return { noticeId: id(x.noticeId), dateKey, meal: choice(x.meal, ['', 'breakfast', 'lunch', 'dinner', 'snack']), confirmedAt: ms(x.confirmedAt) }
}

function cleanStringArray(value: unknown): string[] {
  return list(value === undefined ? [] : value, str).map(v => v.trim()).filter(Boolean)
}

function parseMealTags(value: unknown): DietMealTag[] {
  if (value === undefined) return []
  requireValue(Array.isArray(value))
  const seen = new Set<DietMealTag>()
  const out: DietMealTag[] = []
  for (const raw of value) {
    requireValue(typeof raw === 'string' && Object.hasOwn(dietMealTagLabels, raw))
    if (!seen.has(raw as DietMealTag)) {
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
  for (const key of ['safePortion', 'steps', 'note']) if (key in r) str(r[key])
  if ('pinned' in r) flag(r.pinned)
  if ('safety' in r) choice(r.safety, ['safe', 'caution'])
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
    ...stamps(r),
    extra: recipeExtra(r.extra),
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
  for (const key of ['category', 'safeAmount', 'reaction', 'note']) if (key in it) str(it[key])
  if ('pinned' in it) flag(it.pinned)
  if ('safety' in it) choice(it.safety, Object.keys(dietSafetyLabels))
  if ('severity' in it) choice(it.severity, Object.keys(dietSeverityLabels))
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
    ...stamps(it),
    extra: itemExtra(it.extra),
  }
}

const checkKey = (c: Check) => [c.noticeId, c.dateKey, c.meal].join('\0')
function unionChecks(checks: Check[]) {
  const rows = new Map<string, Check>()
  for (const c of checks) {
    const key = checkKey(c)
    if ((rows.get(key)?.confirmedAt ?? -1) < c.confirmedAt) rows.set(key, c)
  }
  return [...rows.values()].sort((a,b) => compare(checkKey(a),checkKey(b)))
}

export function data(recipes: DietRecipe[], items: DietItem[], rest: Partial<DietGuideData> = {}): DietGuideData {
  return {
    version: 1,
    recipes: [...recipes].sort((a, b) => compare(a.id, b.id)),
    items: [...items].sort((a, b) => compare(a.id, b.id)),
    notices: [...(rest.notices ?? [])].sort((a, b) => compare(a.id, b.id)),
    checks: unionChecks(rest.checks ?? []),
    manuals: [...(rest.manuals ?? [])].sort((a, b) => compare(a.id, b.id)),
    ...(rest.noticeOrder && { noticeOrder: rest.noticeOrder }),
  }
}

export function decode(value: unknown): DietGuideData {
  requireValue(value && typeof value === 'object' && !Array.isArray(value))
  const d = value as Record<string, unknown>
  requireValue(d.version === 1)
  const rows = <T,>(key: string, parse: (x: unknown) => T) => list(d[key] === undefined ? [] : d[key], parse)
  let noticeOrder: DietGuideData['noticeOrder']
  if (d.noticeOrder != null) {
    const order = obj(d.noticeOrder)
    const ids = list(order.ids, id)
    requireValue(new Set(ids).size === ids.length)
    noticeOrder = { ids, updatedAt: ms(order.updatedAt) }
  }
  return data(rows('recipes', parseRecipe), rows('items', parseItem), {
    notices: rows('notices', parseNotice), checks: rows('checks', check), manuals: rows('manuals', manual), noticeOrder,
  })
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
  return Array.from(byId.values(), versions => {
    const winner = versions.sort(lwwBy).at(-1)!
    if ('extra' in winner && winner.extra == null) {
      const rich = versions.findLast(r => 'extra' in r && r.extra != null)
      if (rich && 'extra' in rich) return { ...winner, extra: rich.extra }
    }
    return winner
  })
}

export function merge(documents: DietGuideData[]): DietGuideData {
  const noticeOrder = documents.flatMap(d => d.noticeOrder ?? []).sort((a, b) =>
    a.updatedAt - b.updatedAt || compare(JSON.stringify(a.ids), JSON.stringify(b.ids))).at(-1)
  return data(
    mergeList(documents.map(d => d.recipes)),
    mergeList(documents.map(d => d.items)),
    { notices: mergeList(documents.map(d => d.notices)), checks: documents.flatMap(d => d.checks),
      manuals: mergeList(documents.map(d => d.manuals)), noticeOrder },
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
      lines.push(`- ${r.name}${tags ? ` [${tags}]` : ''}${r.safePortion ? ` · 参考量: ${r.safePortion}` : ''}${r.safety === 'caution' ? ' (限量)' : ''}`)
      if (r.ingredients.length) lines.push(`  食材: ${r.ingredients.join('、')}`)
      if (r.seasonings.length) lines.push(`  调料: ${r.seasonings.join('、')}`)
      if (r.steps) lines.push(`  做法: ${r.steps.replace(/\n+/g, ' / ')}`)
      if (r.note) lines.push(`  备注: ${r.note.replace(/\n+/g, ' / ')}`)
    }
    lines.push('')
  }
  if (ingredients.length) {
    lines.push(`## 食材库 (${ingredients.length})`)
    for (const it of ingredients) {
      lines.push(`- ${it.name}${it.category ? ` [${it.category}]` : ''} · ${tolerance(it)}${it.safeAmount ? ` · 参考量: ${it.safeAmount}` : ''}${it.note ? ` · ${it.note}` : ''}`)
    }
    lines.push('')
  }
  if (seasonings.length) {
    lines.push(`## 调料库 (${seasonings.length})`)
    for (const it of seasonings) {
      lines.push(`- ${it.name}${it.category ? ` [${it.category}]` : ''} · ${tolerance(it)}${it.safeAmount ? ` · 参考量: ${it.safeAmount}` : ''}${it.note ? ` · ${it.note}` : ''}`)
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
