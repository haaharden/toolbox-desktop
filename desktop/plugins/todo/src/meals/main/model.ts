import { mealLabels, type Analysis, type Meal, type MealData } from '../shared'

const validHash = /^[a-f0-9]{64}$/
export function isHash(value: unknown): value is string {
  return typeof value === 'string' && validHash.test(value)
}
function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error('饮食数据格式无效，已保留本机记录')
}
function parseAnalysis(raw: Analysis | null, id: string): Analysis | null {
  if (raw === null) return null
  requireValue(raw && typeof raw === 'object' && !Array.isArray(raw))
  // Older Android analyses omitted fields with default values. Keep the same field order as MealModels.kt.
  const defaults: Analysis = {
    version: 1, mealId: '', dateKey: '', mealType: '', analyzedAt: 0, summary: '', foods: [],
    riskLevel: 'unknown', siboNotes: '', detailMarkdown: '', confirmed: false, inputVersion: null,
  }
  const a = { ...defaults, ...raw }
  requireValue(Object.keys(a).length === 12 && a.version === 1 && (a.mealId === '' || a.mealId === id) &&
    Number.isSafeInteger(a.analyzedAt) && typeof a.confirmed === 'boolean' &&
    [a.dateKey, a.mealType, a.summary, a.riskLevel, a.siboNotes, a.detailMarkdown].every(v => typeof v === 'string') &&
    Array.isArray(a.foods) && a.foods.every(v => typeof v === 'string') &&
    (a.inputVersion === null || typeof a.inputVersion === 'string'))
  return a
}

function parseMeal(r: Meal): Meal {
  requireValue(r && typeof r.id === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(r.id) &&
    typeof r.fileStem === 'string' && /^[a-zA-Z0-9_-]+$/.test(r.fileStem) &&
    typeof r.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dateKey) &&
    Number.isFinite(Date.parse(r.dateKey)) && new Date(r.dateKey).toISOString().slice(0, 10) === r.dateKey &&
    typeof r.mealType === 'string' && Object.hasOwn(mealLabels, r.mealType) &&
    Number.isSafeInteger(r.capturedAt) && Number.isSafeInteger(r.updatedAt) &&
    (r.deletedAt === null || Number.isSafeInteger(r.deletedAt)) &&
    (isHash(r.hash) || (r.deletedAt !== null && r.hash === null)) &&
    typeof r.note === 'string' && (r.zone === undefined || typeof r.zone === 'string'))
  const { id, dateKey, mealType, capturedAt, fileStem, hash, note, updatedAt, deletedAt, zone = '未知' } = r
  const record = { id, dateKey, mealType, capturedAt, fileStem, hash, note, analysis: parseAnalysis(r.analysis, id), updatedAt, deletedAt, zone }
  requireValue(Object.keys(r).every(k => Object.hasOwn(record, k)))
  return record
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export function data(records: Meal[]): MealData {
  return { version: 1, records: records.sort((a, b) => compare(a.id, b.id)) }
}
export function decode(value: unknown): MealData {
  const d = value as MealData
  requireValue(d && d.version === 1 && Array.isArray(d.records))
  return data(d.records.map(parseMeal))
}

// Kotlin data-class toString() is the final tie breaker on Android. JSON ordering
// would disagree e.g. on a literal newline vs. an escaped quote in a note.
function androidText(value: Meal | Analysis): string {
  const type = 'id' in value ? 'Photo' : 'MealAnalysis'
  return type + '(' + Object.entries(value).map(([key, v]) => key + '=' +
    (Array.isArray(v) ? '[' + v.join(', ') + ']' : v && typeof v === 'object' ? androidText(v) : String(v))).join(', ') + ')'
}
function byMeal(a: Meal, b: Meal) {
  return a.updatedAt - b.updatedAt || Number(a.deletedAt !== null) - Number(b.deletedAt !== null) ||
    compare(androidText(a), androidText(b))
}
function byAnalysis(a: Analysis, b: Analysis) {
  return Number(a.confirmed) - Number(b.confirmed) || a.analyzedAt - b.analyzedAt || compare(androidText(a), androidText(b))
}
export function merge(documents: MealData[]): MealData {
  const versions = new Map<string, Meal[]>()
  for (const doc of documents) for (const r of doc.records) {
    if (!versions.has(r.id)) versions.set(r.id, [])
    versions.get(r.id)!.push(r)
  }
  return data(Array.from(versions.values(), rows => {
    const latest = rows.sort(byMeal).at(-1)!
    const analyses = rows.flatMap(r => r.note === latest.note && r.hash === latest.hash && r.analysis ? [r.analysis] : [])
    return { ...latest, analysis: analyses.sort(byAnalysis).at(-1) ?? null, hash: latest.deletedAt === null ? latest.hash : null }
  }))
}

export function details(value: unknown) {
  const days = new Map<string, string[]>()
  for (const record of decode(value).records) {
    const day = record.dateKey
    if (!days.has(day)) days.set(day, [])
    if (record.deletedAt === null) days.get(day)!.push(JSON.stringify(record))
  }
  return Array.from(days, ([day, lines]) => ({
    path: ['饮食', day.slice(0, 7)], key: 'meal.' + day, title: day + '.txt',
    content: '按餐次 ID 读取，未记录不等于未进餐。旧资料可能缺少时区。\n' + lines.join('\n'),
  }))
}
