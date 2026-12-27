import { category, dailyCheckin, decodeDocument, defaultFitnessGoal, defaultMealReward, defaultPointsRules, fitnessGoal, habit, journal, ledgerEntry, mealReward, memo, normalizeSettledFitnessWeeks, plan, pointsRules, reflectionTopic, rewardItem, rewardRule, stageFocus, thought, thoughtIdea, todo } from '../model'
import type { Decoder, DocumentKey, Documents, Extensions, Habit, LedgerEntry, Plan, Todo } from '../model'
import { planContentTime } from '../contracts/planMoves'
import { newestReading, type ReadingRevision } from '../model'
import { categoryEffectiveTs, dailyCheckinEffectiveTs, effectiveTs, memoEffectiveTs, todoEffectiveTs } from './timestamps'

const dayMs = 86_400_000
export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const entries = Object.entries(value).sort(([a], [b]) => compare(a, b))
  return '{' + entries.map(([key, field]) => JSON.stringify(key) + ':' + canonical(field)).join(',') + '}'
}

function isObject(value: unknown): value is Extensions {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const KNOWN_OPTIONAL_KEYS: Record<string, ReadonlySet<string>> = {
  'todos[]': new Set(['hideable', 'sortOrder']),
  'habits[]': new Set(['sortOrder']),
  'plans[]': new Set(['readings', 'planGroup', 'nowPlacement', 'laterPlacement', 'movedAt', 'contentAt', 'sortOrder']),
  'thoughts[]': new Set(['readings']),
  'fitnessGoal': new Set(['dailyTiers', 'dailyRateEnabled', 'dailyUnitMinutes', 'dailyUnitPoints', 'anaerobicEnabled', 'anaerobicMinMinutes', 'anaerobicPoints']),
  'pointsRules': new Set(['updatedAt', 'autoSince']),
  'settings': new Set(['peaceEndedAt', 'peacePausedRemainingMs', 'entertainmentDay', 'entertainmentUsedMs', 'entertainmentBankMs', 'entertainmentBonusMs', 'entertainmentStartedAt', 'entertainmentUnitMinutes', 'entertainmentPricePoints']),
  '': new Set(['mealReward', 'fitnessGoal', 'pointsRules', 'settledFitnessWeeks']),
}

function isKnownKey(known: Extensions, key: string, path: string): boolean {
  return Object.hasOwn(known, key) || (KNOWN_OPTIONAL_KEYS[path]?.has(key) ?? false)
}

function extensions<T>(result: T, source: unknown, known: unknown, preferSource = false, path = ''): T {
  if (Array.isArray(result) && Array.isArray(source) && Array.isArray(known)) {
    const byId = new Map(source.filter(isObject).map(item => [item.id, item]))
    const nextPath = path + '[]'
    return result.map((value, i) => isObject(value) && Object.hasOwn(value, 'id')
      ? extensions(value, byId.get(value.id), known[i], preferSource, nextPath) : value) as T
  }
  if (!isObject(result) || !isObject(source) || !isObject(known)) return result
  const unknown = Object.entries(source).filter(([key]) => !isKnownKey(known, key, path))
  const fields = Object.entries(result).map(([key, value]) => [key, key === 'checkUpdatedAt' ? value
    : Object.hasOwn(known, key) ? extensions(value, source[key], known[key], preferSource, path ? path + '.' + key : key) : value])
  return Object.fromEntries(preferSource ? [...fields, ...unknown] : [...unknown, ...fields]) as T
}

type Identified = Extensions & { id: string }
type Stamped = Identified & { updatedAt: number; deletedAt: number | null }
type Created = Identified & { createdAt: number }
const idOrder = (a: Identified, b: Identified) => compare(a.id, b.id)
const newest = (a: Created, b: Created) => b.createdAt - a.createdAt || idOrder(a, b)
const oldest = (a: Created, b: Created) => a.createdAt - b.createdAt || idOrder(a, b)
const maxTimestamp = (a: number | null, b: number | null) => a === null ? b : b === null ? a : Math.max(a, b)

function choose<T>(left: T, right: T, precedence: number, project: (value: T) => T, path = ''): T {
  const a = project(left), b = project(right)
  const order = precedence || compare(canonical(a), canonical(b)) || compare(canonical(left), canonical(right))
  return order >= 0 ? extensions(left, right, a, false, path) : extensions(right, left, b, false, path)
}

function union<T extends Identified>(left: T[], right: T[], combine: (a: T, b: T) => T) {
  const byId = new Map(left.map(item => [item.id, item]))
  for (const item of right) {
    const previous = byId.get(item.id)
    byId.set(item.id, previous ? combine(previous, item) : item)
  }
  return [...byId.values()]
}

function unionByKey<T>(left: T[], right: T[], keyOf: (item: T) => string, combine: (a: T, b: T) => T) {
  const byKey = new Map<string, T>()
  for (const item of [...left, ...right]) {
    const key = keyOf(item)
    const previous = byKey.get(key)
    byKey.set(key, previous ? combine(previous, item) : item)
  }
  return [...byKey.values()]
}

const tombstoneOrder = (a: Stamped, b: Stamped) => Number(a.deletedAt !== null) - Number(b.deletedAt !== null)

function lww<T extends Stamped>(decode: Decoder<T>, project: (value: T) => T = value => value, effective: (value: T) => number = effectiveTs, path = '') {
  return (a: T, b: T) => choose(a, b, effective(a) - effective(b) || tombstoneOrder(a, b),
    value => project(decode(value, undefined, true)), path)
}

const recent = <T extends Stamped>(items: T[], now: number) => items.filter(item => item.deletedAt === null || item.deletedAt >= now - 30 * dayMs)
const pickCategory = lww(category, value => ({ ...value, collapsed: false }), categoryEffectiveTs, 'categories[]')
const pickHabit = lww(habit, value => ({ ...value, completedDates: [], checkUpdatedAt: {} }), effectiveTs, 'habits[]')
// Pinning a topic or archiving a question changes metadata, not the text on the other device.
// Preserve ordinary record LWW for legacy pairs with no independent text clock.
function withTextClock<T extends Stamped & { content: string; contentAt: number | null }>(pick: (a: T, b: T) => T) {
  return (a: T, b: T): T => {
    const row = pick(a, b)
    if (a.contentAt === null && b.contentAt === null) return row
    const left = a.contentAt ?? a.updatedAt, right = b.contentAt ?? b.updatedAt
    const text = (left - right || compare(canonical(a.content), canonical(b.content))) >= 0 ? a : b
    const at = Math.max(left, right)
    return { ...row, content: text.content, contentAt: at === row.updatedAt ? null : at }
  }
}
const pickMemo = withTextClock(lww(memo, undefined, memoEffectiveTs, 'memos[]'))

// Two devices may consume the same request before receiving each other's receipt.
// Keep its first timestamp and do not let revisions decide a source text tie.
function mergeReadings(a: ReadingRevision[] = [], b: ReadingRevision[] = []) {
  if (!a.length && !b.length) return {}
  return { readings: union(a, b, (l, r) =>
    (l.at - r.at || compare(canonical(l), canonical(r))) <= 0 ? l : r).sort(newestReading) }
}
function source<T extends Plan | Documents['thoughts']['thoughts'][number]>(row: T): T {
  if (!row.readings) return row
  const copy = { ...row }
  Reflect.deleteProperty(copy, 'readings')
  return copy
}

// An append must never compete with an edit to the topic's draft, even on a timestamp tie.
const pickThought = withTextClock(lww(thought))
const pickIdea = lww(thoughtIdea)
function mergeThoughts(a: Documents['thoughts'], b: Documents['thoughts'], now: number): Documents['thoughts'] {
  const topics = union(a.thoughts, b.thoughts, (left, right) => ({
    ...pickThought({ ...source(left), ideas: [] }, { ...source(right), ideas: [] }),
    ...mergeReadings(left.readings, right.readings),
    ideas: union(left.ideas, right.ideas, pickIdea),
  }))
  return { version: 1, thoughts: recent(topics, now)
    .map(row => ({ ...row, ideas: recent(row.ideas, now).sort(newest) }))
    .sort((l, r) => Number(r.pinned) - Number(l.pinned) || r.updatedAt - l.updatedAt || newest(l, r)) }
}
const pickDailyCheckin = lww(dailyCheckin, undefined, dailyCheckinEffectiveTs, 'dailyCheckins[]')
const legacyPlan = lww(plan, undefined, effectiveTs, 'plans[]')
const contentTime = (row: Plan) => Math.max(row.createdAt, row.deletedAt ?? 0, planContentTime(row))
const taskOrderKey = (row: Plan) => canonical({ parentId: row.parentId, stage: row.stage, sortOrder: row.sortOrder ?? null })

// Independent location clocks keep an unrelated edit (e.g. checking a task)
// from rolling back a drag on another device.
function pickPlan(a: Plan, b: Plan) {
  if (a.readings || b.readings) return { ...pickPlanSource(source(a), source(b)), ...mergeReadings(a.readings, b.readings) }
  return pickPlanSource(a, b)
}
function pickPlanSource(a: Plan, b: Plan) {
  if (![a, b].some(p => p.nowPlacement || p.laterPlacement || p.movedAt !== undefined)) return legacyPlan(a, b)
  const winner = choose(a, b, contentTime(a) - contentTime(b) || tombstoneOrder(a, b),
    p => plan(p, undefined, true), 'plans[]')
  const result = { ...winner, updatedAt: Math.max(a.updatedAt, b.updatedAt), contentAt: Math.max(winner.createdAt, winner.deletedAt ?? 0, planContentTime(winner)) }
  for (const key of ['nowPlacement', 'laterPlacement'] as const) {
    const left = a[key], right = b[key]
    if (!left && !right) continue
    result[key] = left && right
      ? (left.updatedAt - right.updatedAt || compare(canonical(left), canonical(right))) >= 0 ? left : right
      : left ?? right
  }
  if (a.movedAt !== undefined || b.movedAt !== undefined) {
    const moved = ((a.movedAt ?? -1) - (b.movedAt ?? -1) || compare(taskOrderKey(a), taskOrderKey(b))) >= 0 ? a : b
    result.movedAt = moved.movedAt
    result.stage = moved.stage
    result.parentId = moved.parentId
    if (moved.sortOrder === undefined) delete result.sortOrder
    else result.sortOrder = moved.sortOrder
  }
  return result
}

function reminderOrder(a: Todo, b: Todo) {
  const left = a.reminder, right = b.reminder
  if (a.deletedAt !== null || b.deletedAt !== null || !left || !right) return 0
  const withoutDelivery = (value: Todo) => canonical(todo({ ...value,
    reminder: { ...value.reminder, lastFiredAt: null, nextAt: null },
  }, undefined, true))
  if (withoutDelivery(a) !== withoutDelivery(b)) return 0
  return (left.lastFiredAt ?? -1) - (right.lastFiredAt ?? -1) || (left.repeat.kind === 'none'
    ? Number(left.nextAt === null) - Number(right.nextAt === null)
    : (left.nextAt ?? -1) - (right.nextAt ?? -1))
}

function pickTodo(a: Todo, b: Todo) {
  return choose(a, b, todoEffectiveTs(a) - todoEffectiveTs(b) || tombstoneOrder(a, b) || reminderOrder(a, b),
    value => todo(value, undefined, true), 'todos[]')
}

export function mergeHabitCheckins(a: Habit, b: Habit, now: number) {
  const left = new Set(a.completedDates), right = new Set(b.completedDates)
  const days = new Set([...left, ...right, ...Object.keys(a.checkUpdatedAt), ...Object.keys(b.checkUpdatedAt)])
  const completedDates: string[] = []
  const logs: [string, number][] = []
  for (const day of [...days].sort(compare)) {
    const l = a.checkUpdatedAt[day], r = b.checkUpdatedAt[day]
    const stamp = l === undefined ? r : r === undefined ? l : Math.max(l, r)
    const checked = l === r ? left.has(day) || right.has(day)
      : r === undefined || (l !== undefined && l > r) ? left.has(day) : right.has(day)
    if (checked) completedDates.push(day)
    if (stamp !== undefined && stamp >= now - 90 * dayMs) logs.push([day, stamp])
  }
  return { completedDates, checkUpdatedAt: Object.fromEntries(logs) }
}

function protectLinks<T extends Identified & { planId: string | null }>(old: T[], current: T[]) {
  const links = new Map(current.map(item => [item.id, item.planId]))
  return old.map(item => ({ ...item, planId: item.planId ?? links.get(item.id) ?? null }))
}

// An old writer cannot clear a field it never encoded. Explicit false/company can.
function withMarker<T extends Identified, K extends keyof T>(rows: T[], other: T[], key: K) {
  const marked = new Map(other.filter(row => row[key] !== undefined).map(row => [row.id, row[key]]))
  return marked.size ? rows.map(row => row[key] === undefined && marked.has(row.id)
    ? { ...row, [key]: marked.get(row.id) } : row) : rows
}

function mergeTodos(a: Documents['todos'], b: Documents['todos'], now: number): Documents['todos'] {
  const mergeCategory = (l: typeof a.categories[number], r: typeof l) => ({ ...pickCategory(l, r), collapsed: l.collapsed || r.collapsed })
  const stage = choose(a.stageFocus, b.stageFocus, a.stageFocus.updatedAt - b.stageFocus.updatedAt, item => stageFocus(item, undefined, true))
  const left = a.version < 6 && b.version === 6 ? { todos: protectLinks(a.todos, b.todos), habits: protectLinks(a.habits, b.habits) } : a
  const right = b.version < 6 && a.version === 6 ? { todos: protectLinks(b.todos, a.todos), habits: protectLinks(b.habits, a.habits) } : b
  const habits = union(left.habits, right.habits, (l, r) => ({ ...pickHabit(l, r), ...mergeHabitCheckins(l, r, now) }))
  const rightIds = new Set(right.habits.map(item => item.id))
  const common = new Set(left.habits.map(item => item.id).filter(id => rightIds.has(id)))
  return {
    version: 6, categories: recent(union(a.categories, b.categories, mergeCategory), now).sort(idOrder),
    completions: union(a.completions, b.completions, (l, r) => {
      const revokedDiff = Number(l.revokedAt !== null) - Number(r.revokedAt !== null)
      if (revokedDiff !== 0) return revokedDiff > 0 ? l : r
      for (const k of ['revokedAt', 'time', 'zone', 'text'] as const) {
        if (l[k] !== r[k]) return (l[k] ?? 0) > (r[k] ?? 0) ? l : r
      }
      return compare(canonical(l), canonical(r)) >= 0 ? l : r
    }).sort((l, r) => compare(l.id, r.id)),
    todos: recent(union(withMarker(left.todos, right.todos, 'hideable'), withMarker(right.todos, left.todos, 'hideable'), pickTodo), now).sort(newest),
    habits: recent(habits, now).map(value => common.has(value.id) ? value : { ...value, ...mergeHabitCheckins(value, value, now) }).sort(newest),
    memos: recent(union(a.memos, b.memos, pickMemo), now).sort(newest),
    plans: recent(union(withMarker(a.plans, b.plans, 'planGroup'), withMarker(b.plans, a.plans, 'planGroup'), pickPlan), now).sort(newest), stageFocus: stage,
    inboxCollapsed: a.inboxCollapsed || b.inboxCollapsed, memoLastTidiedAt: maxTimestamp(a.memoLastTidiedAt, b.memoLastTidiedAt),
  }
}

function realRevocation(item: LedgerEntry) {
  return item.sourceKey && item.revokedAt === item.createdAt ? null : item.revokedAt
}

export function mergeLedger(left: LedgerEntry[], right: LedgerEntry[]) {
  const entries = union(left, right, (a, b) => ({
    ...choose(a, b, a.createdAt - b.createdAt, item => ledgerEntry({ ...item, revokedAt: null }, undefined, true)),
    revokedAt: maxTimestamp(realRevocation(a), realRevocation(b)),
  })).sort(newest)
  const propagation = new Map<string, number>()
  for (const row of entries) {
    if (row.sourceKey && row.revokedAt !== null && row.revokedAt > row.createdAt) {
      propagation.set(row.sourceKey, Math.max(propagation.get(row.sourceKey) ?? 0, row.revokedAt))
    }
  }
  const winners = new Map<string, LedgerEntry>()
  const kept = entries.slice(0, 600).map(row => {
    const revokeAt = row.sourceKey ? propagation.get(row.sourceKey) : undefined
    const revokedAt = revokeAt !== undefined && row.createdAt < revokeAt
      ? maxTimestamp(realRevocation(row), revokeAt) : realRevocation(row)
    const item = { ...row, revokedAt }
    if (item.sourceKey && item.revokedAt === null) {
      const previous = winners.get(item.sourceKey)
      if (!previous || oldest(item, previous) < 0) winners.set(item.sourceKey, item)
    }
    return item
  })
  return kept.map(row => row.sourceKey && row.revokedAt === null && winners.get(row.sourceKey) !== row
    ? { ...row, revokedAt: row.createdAt } : row)
}

function mergeReflectionReminder(a: Documents['journals'], b: Documents['journals']) {
  const pick = (winner: Documents['journals']) => ({
    reflectionReminderTime: winner.reflectionReminderTime,
    reflectionReminderUpdatedAt: winner.reflectionReminderUpdatedAt,
  })
  if (a.reflectionReminderUpdatedAt !== b.reflectionReminderUpdatedAt) {
    return a.reflectionReminderUpdatedAt > b.reflectionReminderUpdatedAt ? pick(a) : pick(b)
  }
  if (a.reflectionReminderTime === b.reflectionReminderTime) return pick(a)
  if (a.reflectionReminderTime === null) return pick(b)
  if (b.reflectionReminderTime === null) return pick(a)
  return compare(a.reflectionReminderTime, b.reflectionReminderTime) >= 0 ? pick(a) : pick(b)
}

function latestFocus<T extends { updatedAt: number }>(a: T, b: T) {
  return (a.updatedAt - b.updatedAt || compare(canonical(a), canonical(b))) >= 0 ? a : b
}

export function mergeFocus(a: Documents['focus'], b: Documents['focus']): Documents['focus'] {
  const sessions = union(a.sessions, b.sessions, (l, r) => {
    // End is absorbing even if a disconnected device extended to a higher revision.
    const order = (r.endedAt ?? Infinity) - (l.endedAt ?? Infinity) || l.revision - r.revision ||
      l.updatedAt - r.updatedAt || compare(l.opId, r.opId) || compare(canonical(l), canonical(r))
    return order >= 0 ? l : r
  }).sort(idOrder)
  const days = new Map(a.days.map(d => [d.day, d]))
  for (const d of b.days) days.set(d.day, latestFocus(days.get(d.day) ?? d, d))
  const ack = [a.ack, b.ack].filter(x => x !== null).sort((l,r) => r.at - l.at ||
    compare(r.sessionId,l.sessionId) || compare(r.opId,l.opId) || compare(r.status,l.status))[0] ?? null
  return { version: 1, sessions, ack, days: [...days.values()].sort((l,r) => compare(l.day,r.day)),
    settings: latestFocus(a.settings, b.settings), reviews: union(a.reviews, b.reviews, latestFocus).sort(idOrder) }
}

function pickOptionalLww<T extends { updatedAt: number }>(
  left: T | undefined,
  right: T | undefined,
  fallback: () => T,
  known: (v: T) => T,
  path: string,
): T | undefined {
  if (left === undefined && right === undefined) return undefined
  const a = left ?? fallback()
  const b = right ?? fallback()
  return choose(a, b, a.updatedAt - b.updatedAt, known, path)
}

function mergeRewards(a: Documents['rewards'], b: Documents['rewards'], now: number): Documents['rewards'] {
  const mr = pickOptionalLww(a.mealReward, b.mealReward, defaultMealReward, item => mealReward(item, undefined, true), 'mealReward')
  const fg = pickOptionalLww(a.fitnessGoal, b.fitnessGoal, defaultFitnessGoal, item => fitnessGoal(item, undefined, true), 'fitnessGoal')
  const pr = a.pointsRules === undefined && b.pointsRules === undefined
    ? undefined
    : choose(
      a.pointsRules ?? defaultPointsRules(),
      b.pointsRules ?? defaultPointsRules(),
      (a.pointsRules?.updatedAt ?? 0) - (b.pointsRules?.updatedAt ?? 0),
      item => pointsRules(item, undefined, true),
      'pointsRules',
    )
  const sw = a.settledFitnessWeeks === undefined && b.settledFitnessWeeks === undefined
    ? undefined
    : normalizeSettledFitnessWeeks([...(a.settledFitnessWeeks ?? []), ...(b.settledFitnessWeeks ?? [])])
  const result = {
    version: 1,
    rules: recent(union(a.rules, b.rules, lww(rewardRule)), now).sort(oldest),
    rewards: recent(union(a.rewards, b.rewards, lww(rewardItem)), now).sort(oldest),
    ledger: mergeLedger(a.ledger, b.ledger),
    settledUsageDays: [...new Set([...a.settledUsageDays, ...b.settledUsageDays])].sort(compare).slice(-180),
  } as Documents['rewards']
  if (mr !== undefined) result.mealReward = mr
  if (fg !== undefined) result.fitnessGoal = fg
  if (pr !== undefined) result.pointsRules = pr
  if (sw !== undefined) result.settledFitnessWeeks = sw
  return result
}

const mergers: { [K in DocumentKey]: (a: Documents[K], b: Documents[K], now: number) => Documents[K] } = {
  focus: mergeFocus,
  todos: mergeTodos,
  thoughts: mergeThoughts,
  journals: (a, b, now) => ({ version: 1, entries: recent(union(a.entries, b.entries, lww(journal)), now)
    .sort((l, r) => compare(r.dateKey, l.dateKey) || r.createdAt - l.createdAt || r.updatedAt - l.updatedAt || idOrder(l, r)),
    reflectionTopics: recent(union(a.reflectionTopics, b.reflectionTopics, lww(reflectionTopic)), now)
      .sort((l, r) => l.order - r.order || oldest(l, r)),
    dailyCheckins: recent(unionByKey(a.dailyCheckins, b.dailyCheckins, item => item.dateKey, pickDailyCheckin), now)
      .sort((l, r) => compare(r.dateKey, l.dateKey) || idOrder(l, r)),
    ...mergeReflectionReminder(a, b) }),
  rewards: mergeRewards,
}

export function merge<K extends DocumentKey>(key: K, left: unknown, right: unknown, now: number): Documents[K] {
  const a = decodeDocument(key, left), b = decodeDocument(key, right)
  const result = mergers[key](a, b, now)
  // Record-level extensions were attached by their own winner. Top-level extensions have no record clock.
  const known = decodeDocument(key, result, true)
  const top = (value: Documents[K]) => Object.fromEntries(Object.entries(value).filter(([field]) => !isKnownKey(known, field, '')))
  const l = top(a), r = top(b)
  return { ...(compare(canonical(l), canonical(r)) >= 0 ? { ...r, ...l } : { ...l, ...r }), ...result }
}

export function preserveLocalFold(result: Documents['todos'], local: Documents['todos']): Documents['todos'] {
  const folded = new Map(local.categories.map(({ id, collapsed }) => [id, collapsed]))
  return { ...result, inboxCollapsed: local.inboxCollapsed, categories: result.categories.map(value => ({ ...value, collapsed: folded.get(value.id) ?? false })) }
}

export function forCloud<K extends DocumentKey>(key: K, result: Documents[K], remote: Documents[K]): Documents[K] {
  const withRemoteExtensions = extensions(result, remote, decodeDocument(key, result, true), true)
  return (key === 'todos' ? preserveLocalFold(withRemoteExtensions as Documents['todos'], remote as Documents['todos']) : withRemoteExtensions) as Documents[K]
}

export function equivalentForUpload<K extends DocumentKey>(key: K, document: Documents[K], remote: Documents[K]) {
  return canonical(document) === canonical(key === 'todos'
    ? preserveLocalFold(remote as Documents['todos'], document as Documents['todos']) : remote)
}
