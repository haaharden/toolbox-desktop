import type { DotBatch, DotCloudReceipt } from '@toolbox/sdk'
import type { Meal, MealData } from '../shared'
import { computeMealInputDigest, pendingMealPhoto } from './inputDigest.mjs'
import { decode, isHash } from './model'

const fields = new Set([
  'action', 'requestId', 'id', 'expected', 'hash', 'summary', 'foods', 'riskLevel', 'siboNotes', 'detailMarkdown',
])
const risks = new Set(['low', 'medium', 'high', 'unknown'])

function clean(value: unknown, limit: number, optional = false) {
  if (optional && value === undefined) return ''
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) return null
  const text = value.replace(/\r\n?/g, '\n').trim()
  return optional || text ? text : null
}

function parse(p: Record<string, unknown>) {
  const { id, hash, expected, foods, riskLevel } = p
  if (Object.keys(p).some(key => !fields.has(key)) ||
      typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(id) || !isHash(hash) ||
      typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0 ||
      typeof riskLevel !== 'string' || !risks.has(riskLevel) ||
      !Array.isArray(foods) || !foods.length || foods.length > 30) return null
  const summary = clean(p.summary, 500)
  const siboNotes = clean(p.siboNotes, 1000, true)
  const detailMarkdown = clean(p.detailMarkdown, 4000, true)
  const names = foods.map(food => clean(food, 100))
  if (summary === null || siboNotes === null || detailMarkdown === null || !names.every(name => name !== null)) return null
  return { id, hash, expected, summary, foods: names, riskLevel, siboNotes, detailMarkdown }
}

// Called after reconcile has verified the JPEGs. Only add an analysis to a
// matching dinner, leaving the user's timestamps and source fields untouched.
export function consumeMealInbox(data: unknown, text: string, known: ReadonlySet<string>, now: number): DotBatch {
  const seen = new Set(known)
  const receipts: DotCloudReceipt[] = []
  let draft: MealData | undefined
  let records: Map<string, Meal> | undefined
  let changed = false
  for (const line of text.split(/\r\n?|\n/)) {
    const raw = line.trim()
    if (!raw.startsWith('{')) continue
    let input: Record<string, unknown>
    try { input = JSON.parse(raw) } catch { continue }
    const { action, requestId } = input
    if (action !== 'meal_analysis' || typeof requestId !== 'string' ||
        !/^[A-Za-z0-9_-]{8,64}$/.test(requestId) || seen.has(requestId)) continue
    seen.add(requestId)
    const command = parse(input)
    if (!command) {
      receipts.push({ requestId, action, status: 'rejected', code: 'invalid' })
      continue
    }
    draft ??= decode(data)
    records ??= new Map(draft.records.map(row => [row.id, row]))
    const { id, expected, hash, ...analysis } = command
    const row = records.get(id)
    if (!row || row.mealType !== 'dinner' || !pendingMealPhoto(row) || row.hash !== hash || row.updatedAt !== expected) {
      receipts.push({ requestId, action, status: 'rejected', code: 'conflict' })
      continue
    }
    row.analysis = {
      version: 1, mealId: id, dateKey: row.dateKey, mealType: row.mealType, analyzedAt: now,
      ...analysis, confirmed: false, inputVersion: computeMealInputDigest(hash, row.note),
    }
    changed = true
    receipts.push({ requestId, action, status: 'applied', id })
  }
  return { data: changed ? draft : data, receipts }
}
