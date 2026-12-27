import { exercise, exerciseValue } from './contracts/exerciseScoring'

export type Extensions = Record<string, unknown>
export type Decoder<T> = (value: unknown, path?: string, knownOnly?: boolean) => T
export type Decoded<D> = D extends Decoder<infer T> ? T : never

export function invalid(path = '文档'): never { throw new Error(path + ' 格式无效') }
export function record(value: unknown, path?: string): Extensions {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Extensions : invalid(path)
}
export const string: Decoder<string> = (value, path) => typeof value === 'string' ? value : invalid(path)
export const integer: Decoder<number> = (value, path) => typeof value === 'number' && Number.isSafeInteger(value) ? value : invalid(path)
export const int32: Decoder<number> = (value, path) => typeof value === 'number' && Number.isSafeInteger(value) && value >= -2147483648 && value <= 2147483647 ? value : invalid(path)
export const boolean: Decoder<boolean> = (value, path) => typeof value === 'boolean' ? value : invalid(path)
export const enumOf = <const T extends string>(...values: T[]): Decoder<T> => (v, p) => values.includes(v as T) ? v as T : invalid(p)
const defaultTo = <T>(decode: Decoder<T>, value: T | (() => T)): Decoder<T> => (input, path, known) =>
  input === undefined ? (typeof value === 'function' ? (value as () => T)() : value) : decode(input, path, known)
const optional = <T>(decode: Decoder<T>): Decoder<T | null> => (v, p, k) => v === null || v === undefined ? null : decode(v, p, k)
const omitUndefined = <T>(decode: Decoder<T>): Decoder<T | undefined> => (v, p, k) => v === undefined ? undefined : decode(v, p, k)
const array = <T>(decode: Decoder<T>): Decoder<T[]> => defaultTo((value, path, known) =>
  Array.isArray(value) ? value.map((item, index) => decode(item, path + '[' + index + ']', known)) : invalid(path), () => [])
const unique = <T extends { id: string }>(decode: Decoder<T>): Decoder<T[]> => (value, path, known) => {
  const items = array(decode)(value, path, known)
  if (new Set(items.map(item => item.id)).size !== items.length) invalid(path)
  return items
}
function object<S extends Record<string, Decoder<unknown>>>(shape: S): Decoder<Extensions & { [K in keyof S]: Decoded<S[K]> }> {
  return (value, path = '文档', known) => {
    const input = record(value, path)
    const entries = Object.entries(shape)
      .map(([key, decode]) => [key, decode(Object.hasOwn(input, key) ? input[key] : undefined, path + '.' + key, known)] as const)
      .filter(([, decoded]) => decoded !== undefined)
    const base = known ? {} : Object.fromEntries(Object.entries(input).filter(([key]) => !Object.hasOwn(shape, key)))
    return { ...base, ...Object.fromEntries(entries) } as Extensions & { [K in keyof S]: Decoded<S[K]> }
  }
}
const text = defaultTo(string, '')
const flag = defaultTo(boolean, false)
const yes = defaultTo(boolean, true)
const zero = defaultTo(integer, 0)
const nullableString = optional(string)
const nullableInt = optional(integer)
const dates = array(string)
const weekday: Decoder<number> = (value, path) => {
  const day = integer(value, path)
  return day >= 0 && day <= 6 ? day : invalid(path)
}
const weekdays = array(weekday)
const monthDay: Decoder<number> = (value, path) => {
  const day = integer(value, path)
  return day === -1 || (day >= 1 && day <= 31) ? day : invalid(path)
}
const monthDays = array(monthDay)
const paint = defaultTo(string, 'pine')
const item = { id: string, createdAt: zero, updatedAt: zero, deletedAt: nullableInt }
function timestamped<S extends Record<string, Decoder<unknown>>>(fields: S) {
  const decode = object({ ...fields, ...item })
  return (value: unknown, path?: string, known?: boolean) => {
    const input = record(value, path)
    return decode({ ...input, updatedAt: Object.hasOwn(input, 'updatedAt') ? input.updatedAt : input.createdAt }, path, known)
  }
}
const recentChecks: Decoder<Record<string, number>> = defaultTo((value, path) => Object.fromEntries(
  Object.entries(record(value, path)).map(([key, time]) => [/^\d{4}-\d{2}-\d{2}$/.test(key) ? key : invalid(path), integer(time, path)])), () => ({}))
export const DEFAULT_ZONE = 'Asia/Shanghai'
const validZones = new Set([DEFAULT_ZONE])
export function validZone(value: string) {
  if (validZones.has(value)) return value
  if (!value || /^[+-]/.test(value)) return DEFAULT_ZONE
  try { new Intl.DateTimeFormat('en', { timeZone: value }) }
  catch { return DEFAULT_ZONE }
  // Keep the original IANA spelling in synced records, and bound the cache for arbitrary input.
  if (validZones.size >= 128) validZones.clear()
  validZones.add(value)
  return value
}
export const category = object({ id: string, name: string, updatedAt: zero, deletedAt: nullableInt, collapsed: flag })
export const repeatKinds = ['none', 'daily', 'weekly', 'monthly', 'yearly'] as const
export const repeat = object({ kind: defaultTo(enumOf(...repeatKinds), 'none'), interval: defaultTo(integer, 1), weekdays })
export const reminder = object({ date: string, time: string, timeZone: (v, p) => validZone(defaultTo(string, DEFAULT_ZONE)(v, p)),
  repeat: defaultTo(repeat, () => repeat({})), nextAt: nullableInt, lastFiredAt: nullableInt })
export const priorities = ['p0', 'p1', 'p2', 'p3'] as const
export const energies = ['deep', 'steady', 'quick'] as const
export const timeSlots = ['morning', 'afternoon', 'evening', 'any'] as const
const focusSlot: Decoder<1 | 2 | 3> = (v, p) => v === 1 || v === 2 || v === 3 ? v : invalid(p)
export const todo = timestamped({ hideable: omitUndefined(boolean), text: string, done: flag, doneAt: nullableInt, categoryId: nullableString, reminder: optional(reminder),
  strongAlert: flag, pinned: flag, parentId: nullableString, planScope: optional(enumOf('day', 'backlog', 'week', 'month')),
  planTarget: nullableString, planId: nullableString, priority: defaultTo(enumOf(...priorities), 'p2'),
  energy: optional(enumOf(...energies)), timeSlot: optional(enumOf(...timeSlots)), nextStep: text, focusOrder: optional(focusSlot),
  bucket: optional(enumOf('active', 'radar')), rewardPoints: zero, sortOrder: omitUndefined(integer) })
export const habitsKinds = ['daily', 'weekdays', 'weeklyCount', 'monthly'] as const
export const habitSections = ['habit', 'week', 'month'] as const
export type HabitSection = typeof habitSections[number]
export const habit = timestamped({ name: string, frequencyKind: defaultTo(enumOf(...habitsKinds), 'daily'), weekdays,
  monthDays, weeklyTarget: defaultTo(integer, 3), section: optional(enumOf(...habitSections)), scopeKey: nullableString,
  reminderTime: nullableString, strongAlert: flag, color: paint, completedDates: dates,
  checkUpdatedAt: recentChecks, archived: flag, planId: nullableString, rewardPoints: zero, sortOrder: omitUndefined(integer) })

export function effectiveHabitSection(item: { section?: HabitSection | null; frequencyKind: string }): HabitSection {
  if (item.section) return item.section
  if (item.frequencyKind === 'monthly') return 'month'
  return 'habit'
}
export const memo = timestamped({ content: string, contentAt: nullableInt, archived: flag, archivedAt: nullableInt })
export const planStatuses = ['idea', 'active', 'completed', 'archived'] as const
export const horizonTypes = ['open', 'month', 'quarter', 'year', 'custom'] as const
const placement = object({ parentId: nullableString, sortOrder: optional(int32), active: yes, updatedAt: integer })
export const readingRevision = object({ id: string, at: integer, summary: string, detail: text,
  next: text, links: array(string), restoreOf: nullableString })
export type ReadingRevision = Decoded<typeof readingRevision>
export const newestReading = (a: ReadingRevision, b: ReadingRevision) =>
  b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
const readings: Decoder<ReadingRevision[] | undefined> = (v, p, k) => {
  if (v === undefined) return
  const rows = unique(readingRevision)(v, p, k)
  return rows.length ? rows.sort(newestReading) : undefined
}
export const plan = timestamped({ readings, planGroup: omitUndefined(enumOf('company', 'personal')), title: string, note: text, done: flag, doneAt: nullableInt, parentId: nullableString,
  nowPlacement: omitUndefined(placement), laterPlacement: omitUndefined(placement),
  movedAt: omitUndefined(integer), contentAt: omitUndefined(integer),
  status: defaultTo(enumOf(...planStatuses), 'active'), horizonType: defaultTo(enumOf(...horizonTypes), 'open'), periodKey: nullableString,
  color: paint, pinned: flag, manualProgress: nullableInt, milestones: unique(object({ id: string, title: string, done: flag })),
  stage: optional(enumOf('now', 'next', 'later')), weight: optional(enumOf('primary', 'secondary', 'maintenance')), rewardPoints: zero, sortOrder: omitUndefined(integer) })
export const stageFocus = object({ text, updatedAt: zero, guardrails: array(string) })
export const thoughtIdea = timestamped({ content: string })
export const thought = timestamped({ readings, title: string, content: text, contentAt: nullableInt, pinned: flag, ideas: unique(thoughtIdea) })
export const moods = ['fulfilled', 'calm', 'happy', 'tired', 'lost'] as const
export const moodLabels = { fulfilled: '充实', calm: '平静', happy: '开心', tired: '疲惫', lost: '迷茫' }
export const journal = timestamped({ dateKey: string, title: text, content: text, mood: optional(enumOf(...moods)),
  energyLevel: optional((v, p) => Math.max(1, Math.min(5, integer(v, p)))), tomorrowOneThing: text, topicId: nullableString })
export const reflectionTopic = timestamped({ name: string, prompt: text, points: zero, order: zero, archived: flag })
export const dailyCheckin = timestamped({
  dateKey: string,
  breathSeverity: optional((v, p) => Math.max(0, Math.min(4, integer(v, p)))),
  aerobicMinutes: optional((v, p) => Math.max(0, Math.min(2147483647, integer(v, p)))),
  // Keep the old strengthDone flag for older clients while recording duration
  // and the exercise names entered in the check-in UI.
  anaerobicMinutes: optional((v, p) => Math.max(0, Math.min(2147483647, integer(v, p)))),
  exerciseItems: (v, p) => text(v, p).replace(/\r\n?/g, '\n').trim(),
  strengthDone: optional(boolean),
  completedAt: nullableInt,
})
export const triggers = ['manual_action', 'todo_complete', 'habit_checkin', 'plan_complete', 'phone_usage'] as const
export const todoScopes = ['any', 'top_level', 'subtask', 'pinned'] as const
export const planScopes = ['any', 'top_level', 'subplan'] as const
export const usageMetrics = ['unlocks_under', 'screen_minutes_under', 'both_under'] as const
export const rewardRule = timestamped({ name: string, points: int32, triggerKind: enumOf(...triggers), enabled: yes,
  dailyLimit: nullableInt, iconKey: defaultTo(string, 'bolt'), todoScope: defaultTo(enumOf(...todoScopes), 'any'),
  categoryId: nullableString, planId: nullableString, keyword: text, habitId: nullableString, planScope: defaultTo(enumOf(...planScopes), 'any'),
  usageMetric: defaultTo(enumOf(...usageMetrics), 'unlocks_under'), maxUnlocks: defaultTo(int32, 25), maxScreenMinutes: defaultTo(int32, 120), tierGroup: yes })
// RewardItem is shared with Android. Keep its wire order identical to the
// Kotlin @Serializable model so canonical JSON replay remains byte-for-byte
// stable. Legacy rows may omit the four entitlement fields and receive the
// Android defaults without changing their historical ledger entries.
const rewardItemDecoder = object({
  id: string,
  name: string,
  cost: int32,
  note: text,
  iconKey: defaultTo(string, 'gift'),
  globalUnlock: flag,
  durationMinutes: defaultTo(int32, 0),
  enabled: yes,
  oneOff: flag,
  content: text,
  createdAt: zero,
  updatedAt: zero,
  deletedAt: nullableInt,
})
export const rewardItem = (value: unknown, path?: string, known?: boolean) => {
  const input = record(value, path)
  return rewardItemDecoder({
    ...input,
    updatedAt: Object.hasOwn(input, 'updatedAt') ? input.updatedAt : input.createdAt,
  }, path, known)
}
export const ledgerEntry = object({ id: string, kind: enumOf('earn', 'redeem', 'adjust'), pointsDelta: int32, title: string,
  detail: text, ruleId: nullableString, rewardItemId: nullableString, dayKey: string, sourceKey: nullableString, createdAt: zero, revokedAt: nullableInt })

const version = (latest: number): Decoder<number> => (v, p) => {
  const n = defaultTo(integer, latest)(v, p)
  return n >= 1 && n <= latest ? n : invalid(p)
}
const bounded = (min: number, max: number): Decoder<number> => (v, p) => {
  const n = integer(v, p)
  return n >= min && n <= max ? n : invalid(p)
}
const clamped = (min: number, max: number): Decoder<number> => (v, p) => Math.max(min, Math.min(max, integer(v, p)))
const nonnegative = bounded(0, Number.MAX_SAFE_INTEGER)
const timestamp = bounded(0, 253402300799999)
export const exerciseTypes = ['both', 'aerobic', 'strength'] as const
export type ExerciseType = typeof exerciseTypes[number]
export const mealReward = object({
  enabled: flag,
  points: defaultTo(clamped(0, 1000), 5),
  updatedAt: defaultTo(clamped(0, 253402300799999), 0),
})
// This is the only new top-level rewards object in the v1 upgrade.  Keep the
// property order stable because the Android client uses the same canonical
// JSON shape for byte-for-byte contract checks.
const rawPointsRules = object({
  reflection: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 15), showInReflection: flag }), () => ({ enabled: true, points: 15, showInReflection: false })),
  dailyThought: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 20), showInReflection: yes }), () => ({ enabled: true, points: 20, showInReflection: true })),
  sedentaryRecovery: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 5), dailyLimit: defaultTo(clamped(0, 1000), 2), showInReflection: flag }), () => ({ enabled: true, points: 5, dailyLimit: 2, showInReflection: false })),
  activeStopScrolling: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 5), dailyLimit: defaultTo(clamped(0, 1000), 1), showInReflection: yes }), () => ({ enabled: true, points: 5, dailyLimit: 1, showInReflection: true })),
  focusReturn: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 5), dailyLimit: defaultTo(clamped(0, 1000), 1), showInReflection: yes }), () => ({ enabled: true, points: 5, dailyLimit: 1, showInReflection: true })),
  procrastinationStart5m: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 5), dailyLimit: defaultTo(clamped(0, 1000), 3), showInReflection: flag }), () => ({ enabled: true, points: 5, dailyLimit: 3, showInReflection: false })),
  tomorrowPlan: defaultTo(object({ enabled: yes, points: defaultTo(clamped(0, 10000), 3), dailyLimit: defaultTo(clamped(0, 1000), 1), showInReflection: yes }), () => ({ enabled: true, points: 3, dailyLimit: 1, showInReflection: true })),
  updatedAt: omitUndefined(clamped(0, 253402300799999)),
  autoSince: omitUndefined(clamped(0, 253402300799999)),
})
export interface PointsRules {
  reflection: { enabled: boolean; points: number; showInReflection: boolean }
  dailyThought: { enabled: boolean; points: number; showInReflection: boolean }
  sedentaryRecovery: { enabled: boolean; points: number; dailyLimit: number; showInReflection: boolean }
  activeStopScrolling: { enabled: boolean; points: number; dailyLimit: number; showInReflection: boolean }
  focusReturn: { enabled: boolean; points: number; dailyLimit: number; showInReflection: boolean }
  procrastinationStart5m: { enabled: boolean; points: number; dailyLimit: number; showInReflection: boolean }
  tomorrowPlan: { enabled: boolean; points: number; dailyLimit: number; showInReflection: boolean }
  updatedAt?: number
  autoSince?: number
}
export const pointsRules: Decoder<PointsRules> = (value, path, known) => {
  const decoded = rawPointsRules(value, path, known) as unknown as PointsRules
  if (!decoded.updatedAt) delete decoded.updatedAt
  if (!decoded.autoSince) delete decoded.autoSince
  return decoded
}
export const defaultPointsRules = (): PointsRules => pointsRules({}) as PointsRules

export interface ExerciseTier {
  minutes: number
  points: number
}
export const DEFAULT_EXERCISE_TIERS: readonly ExerciseTier[] = [
  { minutes: 15, points: 5 },
  { minutes: 30, points: 10 },
  { minutes: 60, points: 20 },
  { minutes: 120, points: 30 },
]
export function normalizeExerciseTiers(items: readonly { minutes: number; points: number }[]): ExerciseTier[] {
  const byMinute = new Map<number, number>()
  for (const row of items) {
    const minutes = Math.round(row.minutes)
    const points = Math.round(row.points)
    if (!Number.isSafeInteger(minutes) || !Number.isSafeInteger(points)) continue
    if (minutes < 1 || minutes > 1440 || points < 1 || points > 10000) continue
    byMinute.set(minutes, points)
  }
  return [...byMinute.entries()]
    .sort(([a], [b]) => a - b)
    .slice(0, 12)
    .map(([minutes, points]) => ({ minutes, points }))
}
const exerciseTier: Decoder<ExerciseTier> = (v, p, known) => {
  const row = object({ minutes: clamped(1, 1440), points: clamped(1, 10000) })(v, p, known)
  return { minutes: row.minutes, points: row.points }
}
const rawFitnessGoal = object({
  version: defaultTo(clamped(1, 2147483647), 1),
  exerciseType: defaultTo((v, p): ExerciseType => {
    const raw = string(v, p)
    return (exerciseTypes as readonly string[]).includes(raw) ? raw as ExerciseType : 'both'
  }, 'both'),
  weeklyAerobicMinutes: defaultTo(clamped(0, 10080), 150),
  weeklyStrengthSessions: defaultTo(clamped(0, 7), 2),
  weeklyAerobicIdealMinutes: defaultTo(clamped(0, 10080), 180),
  weeklyStrengthIdealSessions: defaultTo(clamped(0, 7), 3),
  weeklyRewardEnabled: flag,
  weeklyRewardPoints: defaultTo(clamped(0, 10000), 30),
  rewardStartWeek: optional((v, p) => {
    const raw = string(v, p)
    return /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(raw) ? raw : null
  }),
  updatedAt: defaultTo(clamped(0, 253402300799999), 0),
  dailyTiers: omitUndefined(array(exerciseTier)),
  dailyRateEnabled: omitUndefined(boolean),
  dailyUnitMinutes: omitUndefined(clamped(exercise.dailyUnitMinutes.min, exercise.dailyUnitMinutes.max)),
  dailyUnitPoints: omitUndefined(clamped(exercise.dailyUnitPoints.min, exercise.dailyUnitPoints.max)),
  anaerobicEnabled: omitUndefined(boolean),
  anaerobicMinMinutes: omitUndefined(clamped(exercise.anaerobicMinMinutes.min, exercise.anaerobicMinMinutes.max)),
  anaerobicPoints: omitUndefined(clamped(exercise.anaerobicPoints.min, exercise.anaerobicPoints.max)),
})
export const fitnessGoal: Decoder<Decoded<typeof rawFitnessGoal>> = (v, p, known) => {
  const g = rawFitnessGoal(v, p, known)
  const out = {
    ...g,
    weeklyAerobicIdealMinutes: Math.max(g.weeklyAerobicMinutes, Math.min(10080, g.weeklyAerobicIdealMinutes)),
    weeklyStrengthIdealSessions: Math.max(g.weeklyStrengthSessions, Math.min(7, g.weeklyStrengthIdealSessions)),
  }
  if (out.dailyTiers !== undefined) {
    const clean = normalizeExerciseTiers(out.dailyTiers)
    if (clean.length) out.dailyTiers = clean
    else delete out.dailyTiers
  }
  return out
}
export function effectiveExerciseTiers(goal?: Pick<FitnessGoalConfig, 'dailyTiers'> | null): ExerciseTier[] {
  const clean = goal?.dailyTiers ? normalizeExerciseTiers(goal.dailyTiers) : []
  return clean.length ? clean : DEFAULT_EXERCISE_TIERS.map(row => ({ ...row }))
}
export interface ExerciseScoringConfig {
  dailyRateEnabled: boolean
  dailyUnitMinutes: number
  dailyUnitPoints: number
  anaerobicEnabled: boolean
  anaerobicMinMinutes: number
  anaerobicPoints: number
}
export function effectiveExerciseScoring(goal?: Partial<FitnessGoalConfig> | null): ExerciseScoringConfig {
  return {
    dailyRateEnabled: goal?.dailyRateEnabled ?? exercise.dailyRateEnabled,
    dailyUnitMinutes: exerciseValue(goal?.dailyUnitMinutes, exercise.dailyUnitMinutes),
    dailyUnitPoints: exerciseValue(goal?.dailyUnitPoints, exercise.dailyUnitPoints),
    anaerobicEnabled: goal?.anaerobicEnabled ?? exercise.anaerobicEnabled,
    anaerobicMinMinutes: exerciseValue(goal?.anaerobicMinMinutes, exercise.anaerobicMinMinutes),
    anaerobicPoints: exerciseValue(goal?.anaerobicPoints, exercise.anaerobicPoints),
  }
}
export type MealRewardConfig = Decoded<typeof mealReward>
export type FitnessGoalConfig = Decoded<typeof fitnessGoal>
export const defaultMealReward = (): MealRewardConfig => mealReward({})
export const defaultFitnessGoal = (): FitnessGoalConfig => fitnessGoal({})
export function effectiveMealReward(rewards?: Pick<Documents['rewards'], 'mealReward'> | null): MealRewardConfig {
  return rewards?.mealReward ?? defaultMealReward()
}
export function effectiveFitnessGoal(rewards?: Pick<Documents['rewards'], 'fitnessGoal'> | null): FitnessGoalConfig {
  return rewards?.fitnessGoal ?? defaultFitnessGoal()
}
const settledWeekPattern = /^(\d{4}-W\d{2})(?:@v(\d+))?$/
export function normalizeSettledFitnessWeeks(items: readonly string[]): string[] {
  const byWeek = new Map<string, { raw: string; ver: number }>()
  for (const item of items) {
    const m = settledWeekPattern.exec(item)
    if (!m) continue
    const week = m[1]!
    const ver = m[2] === undefined ? Infinity : Number(m[2])
    const prev = byWeek.get(week)
    if (!prev || ver < prev.ver || (ver === prev.ver && item < prev.raw)) {
      byWeek.set(week, { raw: item, ver })
    }
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([, v]) => v.raw)
    .slice(-104)
}
const settledFitnessWeeksDecoder: Decoder<string[]> = (v, p, known) => normalizeSettledFitnessWeeks(array(string)(v, p, known))
const focusId: Decoder<string> = (v, p) => /^[\w.:-]{1,128}$/.test(string(v, p)) ? v as string : invalid(p)
const focusSession = object({
  id: focusId, kind: enumOf('focus', 'break'), startedAt: timestamp, minutes: optional(bounded(1, 720)),
  endsAt: timestamp, restrict: boolean, revision: bounded(1, 2147483647), opId: focusId,
  updatedAt: timestamp, endedAt: optional(timestamp),
})
const focusAck = object({ sessionId: focusId, opId: focusId, status: enumOf('applied', 'permission', 'disabled', 'released'), at: timestamp })
const stat = optional(nonnegative)
const phoneDay = object({
  day: string, zone: string, updatedAt: timestamp, complete: boolean, screenSec: stat, funSec: stat,
  unlocks: stat, giveUps: stat, longestSec: stat, focusOpens: stat, bedtimeMet: optional(boolean),
  hourlyFunSec: optional(array(nonnegative)), apps: array(object({ name: string, seconds: nonnegative, opens: nonnegative, giveUps: nonnegative })),
})
export const focusSettings = object({ updatedAt: defaultTo(timestamp, 0), enabled: yes, cap: defaultTo(bounded(0, 500), 60),
  unlockGoal: optional(bounded(0, 2147483647)), funGoalMin: optional(bounded(0, 2147483647)), bedtimeGoal: flag,
  guardEnabled: flag, peaceUntil: defaultTo(timestamp, 0), peaceCost: defaultTo(bounded(1, 1000), 40),
  peaceEndedAt: omitUndefined(timestamp), peacePausedRemainingMs: omitUndefined(timestamp),
  entertainmentDay: omitUndefined(string), entertainmentUsedMs: omitUndefined(timestamp),
  entertainmentBankMs: omitUndefined(timestamp), entertainmentBonusMs: omitUndefined(timestamp),
  entertainmentStartedAt: omitUndefined(timestamp),
  entertainmentUnitMinutes: omitUndefined(bounded(1, 1440)),
  entertainmentPricePoints: omitUndefined(bounded(1, 10000)) })
export const focusReview = object({ id: focusId, inputHash: string, summary: string, suggestions: array(string), updatedAt: timestamp })
const focusShape = object({ version: version(1), sessions: unique(focusSession), ack: optional(focusAck), days: array(phoneDay),
  settings: defaultTo(focusSettings, () => focusSettings({})), reviews: unique(focusReview) })
export type FocusData = Decoded<typeof focusShape>
export type FocusSession = Decoded<typeof focusSession>
export type PhoneDay = Decoded<typeof phoneDay>
export const focusDocument: Decoder<FocusData> = (v, p, known) => {
  const d = focusShape(v, p, known)
  for (const s of d.sessions) {
    if (s.startedAt < 1 || (s.minutes === null && s.endsAt !== s.startedAt + 43_200_000) || s.endsAt <= s.startedAt || s.endsAt - s.startedAt > 43_200_000 || s.updatedAt < s.startedAt ||
      (s.endedAt !== null && (s.endedAt < s.startedAt || (s.minutes !== null && s.endedAt > s.endsAt))) ||
      (s.kind === 'break' && (s.restrict || s.minutes !== 5 || s.endsAt - s.startedAt !== 300_000))) invalid(p)
  }
  if (new Set(d.days.map(row => row.day)).size !== d.days.length) invalid(p)
  for (const day of d.days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.day) || !Number.isFinite(Date.parse(day.day)) ||
        new Date(day.day).toISOString().slice(0, 10) !== day.day || validZone(day.zone) !== day.zone ||
        (day.hourlyFunSec && day.hourlyFunSec.length !== 24)) invalid(p)
  }
  for (const r of d.reviews) {
    if (!/^(daily|weekly):\d{4}-\d{2}-\d{2}$/.test(r.id) || !/^[a-f0-9]{64}$/.test(r.inputHash) ||
      !r.summary.trim() || r.summary.length > 1000 || !r.suggestions.length || r.suggestions.length > 2 ||
      r.suggestions.some(s => !s.trim() || s.length > 200)) invalid(p)
  }
  return d
}
export const documents = {
  focus: focusDocument,
  todos: object({ version: version(6), categories: unique(category), todos: unique(todo),
    completions: unique(object({id:string,todoId:string,text:string,time:integer,zone:string,revision:integer,revokedAt:nullableInt})), habits: unique(habit), memos: unique(memo),
    plans: unique(plan), stageFocus: defaultTo(stageFocus, () => stageFocus({})), inboxCollapsed: flag, memoLastTidiedAt: nullableInt }),
  thoughts: object({ version: version(1), thoughts: unique(thought) }),
  journals: object({ version: version(1), entries: unique(journal), reflectionTopics: unique(reflectionTopic),
    dailyCheckins: unique(dailyCheckin),
    reflectionReminderTime: nullableString, reflectionReminderUpdatedAt: zero }),
  rewards: object({ version: version(1), rules: unique(rewardRule), rewards: unique(rewardItem), ledger: unique(ledgerEntry), settledUsageDays: dates,
    mealReward: omitUndefined(mealReward), fitnessGoal: omitUndefined(fitnessGoal), pointsRules: omitUndefined(pointsRules), settledFitnessWeeks: omitUndefined(settledFitnessWeeksDecoder) }),
}
export type DocumentKey = keyof typeof documents
export type Documents = { [K in DocumentKey]: Decoded<typeof documents[K]> }
export type Todo = Decoded<typeof todo>
export type Habit = Decoded<typeof habit>
export type Plan = Decoded<typeof plan>
export type Reminder = Decoded<typeof reminder>
export type Thought = Decoded<typeof thought>
export type ThoughtIdea = Decoded<typeof thoughtIdea>

export function activeIdeas(item: Thought) {
  return item.ideas.filter(live).sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function thoughtActivity(item: Thought) {
  return item.ideas.reduce((time, idea) => live(idea) ? Math.max(time, idea.createdAt, idea.updatedAt) : time,
    Math.max(item.updatedAt, item.readings?.[0]?.at ?? 0))
}

// Include deleted source notes so a stale summary cannot silently replace a correction.
export function readingVersion(row: Plan | Thought): number {
  let version = Math.max(row.updatedAt, row.createdAt, row.contentAt ?? 0)
  for (const revision of row.readings ?? []) version = Math.max(version, revision.at)
  const ideas = (row as Thought).ideas
  if (Array.isArray(ideas)) for (const idea of ideas) {
    version = Math.max(version, idea.createdAt, idea.updatedAt, idea.deletedAt ?? 0)
  }
  return version
}
export type Journal = Decoded<typeof journal>
export type ReflectionTopic = Decoded<typeof reflectionTopic>
export type DailyReflectionCheckin = Decoded<typeof dailyCheckin>
export type RewardRule = Decoded<typeof rewardRule>
export type RewardItem = Decoded<typeof rewardItem>
export type LedgerEntry = Decoded<typeof ledgerEntry>
export const documentKeys = ['todos', 'thoughts', 'journals', 'rewards', 'focus'] as const
export function decodeDocument<K extends DocumentKey>(key: K, value: unknown, knownOnly = false): Documents[K] {
  return documents[key](value, key, knownOnly) as Documents[K]
}
export const live = <T extends { deletedAt: number | null }>(value: T) => value.deletedAt === null
export const planDone = (value: Plan) => value.done || value.status === 'completed'

// Stored locally in the same transaction as the change. Never sent to the renderer
// or synced. Only keep the fields needed to reverse a schedule/completion change.
export const dotReceipt = object({
  key: string, requestHash: string, action: string, id: string, ideaId: nullableString,
  updatedAt: integer, afterHash: string, undone: flag, ledgerIds: array(string),
  previous: optional(object({
    planScope: optional(enumOf('day', 'backlog', 'week', 'month')), planTarget: nullableString,
    reminder: optional((v, p) => reminder(v, p)), sortOrder: nullableInt, doneAt: nullableInt,
  })),
})
export type DotReceipt = Decoded<typeof dotReceipt>

export interface Settings {
  dotDriveEnabled?: boolean
  // Only explicit consent opens the local bridge. Older queue tools still
  // distinguish an unset preference from an explicit opt-out.
  dotEnabled?: boolean
  dotReceipts?: DotReceipt[]
  tasksFolded: boolean
  lifeOnly?: boolean
  showDone: boolean
  collapsedTasks: string[]
  habitRemindedOn: Record<string, string>
  reflectionReminderTime: string | null
  reflectionRemindedOn: string | null
  reflectionSnoozeDate: string | null
  reflectionSnoozeUntil: number | null
  weeklyReportNotifiedOn?: string | null
  morningResetDate: string | null
  mutedFocusId?: string
  taskFocus?: { id: string; todoId: string }
  focusLocal: Decoded<typeof focusLocal>
  focusTracker: Decoded<typeof focusTracker>
  pointsLocal?: Decoded<typeof pointsLocal>
  startFiveSessions?: Decoded<typeof startFiveSessions>
}
const pointsLocal = object({ paidMeals: dates, paidExercise: dates })
const focusLocal = object({ lastMinutes: defaultTo(optional(bounded(1,720)), 25), restrict: flag, ai: flag,
  paid: array(string), lastResult: optional(object({ id: string, points: integer, at: timestamp })),
  guardX: yes, guardBilibili: yes, guardKeywords: array(string) })
const focusTracker = object({ dayKey: text, todaySeconds: zero, monthKey: text, monthSeconds: zero,
  scoring: omitUndefined(object({ since: timestamp, seconds: nonnegative })),
  sessionStartedAt: omitUndefined(integer), runningStartedAt: nullableInt, pointsPerMinute: defaultTo(nonnegative, 1), settledDays: dates })
const startFiveSessions = array(object({ id: string, todoId: string, startedAt: integer, endsAt: integer,
  status: enumOf('running', 'completed', 'failed', 'cancelled', 'formal', 'ended'), completedAt: nullableInt,
  formalFocus: flag }))
export const settingsDecoder: Decoder<Settings> = (v, p) => object({ tasksFolded: flag, lifeOnly: omitUndefined(boolean), showDone: yes,
  dotDriveEnabled: omitUndefined(boolean),
  dotEnabled: omitUndefined(boolean),
  dotReceipts: omitUndefined(array(dotReceipt)),
  collapsedTasks: dates, habitRemindedOn: defaultTo((value, path) => Object.fromEntries(
    Object.entries(record(value, path)).map(([id, day]) => [id, string(day, path)])), () => ({})),
  reflectionReminderTime: nullableString, reflectionRemindedOn: nullableString,
  reflectionSnoozeDate: nullableString, reflectionSnoozeUntil: nullableInt, weeklyReportNotifiedOn: omitUndefined(nullableString),
  morningResetDate: nullableString,
  mutedFocusId: omitUndefined(focusId),
  taskFocus: omitUndefined(object({ id: focusId, todoId: string })),
  focusLocal: defaultTo(focusLocal, () => focusLocal({})),
  focusTracker: defaultTo(focusTracker, () => focusTracker({})),
  pointsLocal: omitUndefined(pointsLocal),
  startFiveSessions: omitUndefined(startFiveSessions) })(v, p, true)
export interface DueAlerts {
  todos: { id: string; text: string; priority: Todo['priority']; strongAlert: boolean; firedAt: number }[]
  habits: { id: string; name: string; firedAt: number }[]
  reflection: { date: string; time: string; pendingCount: number; totalCount: number; firedAt: number } | null
}
export interface Snapshot {
  dotConnected?: boolean
  docs: Documents; settings: Settings; canUndo: boolean; focusSync?: boolean
  today: string; quickAdd: number; revision: number; focusHudHidden: boolean; dueAlerts: DueAlerts
}
