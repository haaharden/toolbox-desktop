import { randomUUID } from 'node:crypto'
import { computeWeeklyExerciseProgress, weekMondayOf } from '../contracts/dailyCheckins'
import { addDays, dayKey, isoWeekKey, isoWeekStart } from '../dates'
import { mealLabels, type Meal } from '../meals/shared'
import { DEFAULT_EXERCISE_TIERS, defaultPointsRules, documents, effectiveExerciseScoring, effectiveFitnessGoal, effectiveMealReward, focusSettings, ledgerEntry, live, normalizeExerciseTiers, normalizeSettledFitnessWeeks, pointsRules } from '../model'
import type { Documents, FitnessGoalConfig, Habit, LedgerEntry, Plan, PointsRules, RewardRule, Settings, Todo } from '../model'
import { rewardBalance } from '../points'
import { mergeLedger } from './merge'
import { effectiveTs, monotonicTs } from './timestamps'

const legacyTriggers = new Set(['todo_complete', 'habit_checkin', 'plan_complete'])
const items = [
  { id: 'reward_video_20m', name: '心安理得刷 20 分钟视频', cost: 30, note: '光明正大放松，不带愧疚感', iconKey: 'video' },
  { id: 'reward_coffee', name: '买一杯喜欢的咖啡 / 奶茶', cost: 80, note: '给自己一点切实的仪式感', iconKey: 'coffee' },
  { id: 'reward_treat', name: '点顿好吃的 / 零食自由', cost: 120, note: '奖励认真生活的自己', iconKey: 'food' },
  { id: 'reward_game', name: '无负担畅玩半天游戏', cost: 200, note: '攒够大额积分，痛快玩一场', iconKey: 'game' },
]

// IDs are stable across devices.  Existing users retain their edited catalog;
// callers can invoke this upsert when opening the reward directory.
const upgradedItems = [
  { id: 'reward_short_video', name: '短时视频 / 安心玩', cost: 30, note: '短时放松，结束后自动恢复防沉迷', iconKey: 'video', globalUnlock: true, durationMinutes: 20 },
  { id: 'reward_interest_time', name: '兴趣时间', cost: 60, note: '把时间花在真正感兴趣的事情上', iconKey: 'sparkles', globalUnlock: true, durationMinutes: 30 },
  { id: 'reward_movie_break', name: '电影 / 长休息', cost: 120, note: '一次完整的长休息', iconKey: 'movie', globalUnlock: true, durationMinutes: 120 },
  { id: 'reward_project_materials', name: '项目材料 / 学习资源', cost: 80, note: '兑换项目材料或学习资源', iconKey: 'book', globalUnlock: false, durationMinutes: 0 },
  { id: 'reward_half_day_fun', name: '半天娱乐', cost: 200, note: '半天自由娱乐时间', iconKey: 'game', globalUnlock: true, durationMinutes: 240 },
]

type Rewards = Documents['rewards']

// Match Android RewardEngine's stable IDs and timestamps so edits on either device win.
export function defaultRewardData(): Rewards {
  return documents.rewards({
    // Match merge order (createdAt, then id) so reading our first Drive revision is a no-op.
    rules: [
      { id: 'rule_manual_study', name: '今日学习 25 分钟', points: 20, triggerKind: 'manual_action', dailyLimit: 6, iconKey: 'study', createdAt: 1 },
      { id: 'rule_penalty_fingers', name: '咬手指', points: -5, triggerKind: 'manual_action', iconKey: 'alert', createdAt: 1 },
      { id: 'rule_penalty_posture', name: '二郎腿', points: -5, triggerKind: 'manual_action', iconKey: 'alert', createdAt: 1 },
      { id: 'rule_manual_start', name: '克服拖延启动 5 分钟', points: 10, triggerKind: 'manual_action', dailyLimit: 5, iconKey: 'bolt', createdAt: 2 },
      { id: 'rule_manual_exercise', name: '运动 / 活动身体', points: 20, triggerKind: 'manual_action', dailyLimit: 2, iconKey: 'fitness', createdAt: 3 },
      { id: 'rule_manual_putdown', name: '按时放下手机', points: 15, triggerKind: 'manual_action', dailyLimit: 2, iconKey: 'phone', createdAt: 4 },
      { id: 'rule_manual_stop_sedentary', name: '停止久坐', points: 5, triggerKind: 'manual_action', dailyLimit: 4, iconKey: 'fitness', createdAt: 5 },
      { id: 'rule_usage_unlocks_25', name: '全天解锁 ≤ 25 次', points: 30, triggerKind: 'phone_usage', iconKey: 'phone', usageMetric: 'unlocks_under', maxUnlocks: 25, createdAt: 31 },
      { id: 'rule_usage_unlocks_40', name: '全天解锁 ≤ 40 次', points: 15, triggerKind: 'phone_usage', iconKey: 'phone', usageMetric: 'unlocks_under', maxUnlocks: 40, createdAt: 32 },
      { id: 'rule_usage_screen_120', name: '屏幕时长 ≤ 120 分钟', points: 30, triggerKind: 'phone_usage', iconKey: 'timer', usageMetric: 'screen_minutes_under', maxScreenMinutes: 120, createdAt: 33 },
      { id: 'rule_usage_screen_210', name: '屏幕时长 ≤ 210 分钟', points: 15, triggerKind: 'phone_usage', iconKey: 'timer', usageMetric: 'screen_minutes_under', maxScreenMinutes: 210, createdAt: 34 },
    ],
    rewards: items.map((fields, index) => ({ ...fields, createdAt: 1 + index })),
    pointsRules: defaultPointsRules(),
  })
}

export function ensurePointsRules(data: Rewards): PointsRules {
  if (!data.pointsRules) data.pointsRules = defaultPointsRules()
  else data.pointsRules = pointsRules(data.pointsRules, undefined, true) as PointsRules
  return data.pointsRules
}

export function upsertRewardCatalog(data: Rewards, now: number): number {
  let count = 0
  for (const fields of upgradedItems) {
    const existing = data.rewards.find(row => row.id === fields.id)
    if (existing) continue
    data.rewards.push({ ...fields, enabled: true, oneOff: false, content: '', createdAt: now, updatedAt: now, deletedAt: null })
    count++
  }
  if (!data.rules.some(row => row.id === 'rule_manual_stop_sedentary')) {
    data.rules.push({
      id: 'rule_manual_stop_sedentary', name: '停止久坐', points: 5, triggerKind: 'manual_action',
      enabled: true, dailyLimit: 4, iconKey: 'fitness', todoScope: 'any', categoryId: null, planId: null,
      keyword: '', habitId: null, planScope: 'any', usageMetric: 'unlocks_under', maxUnlocks: 25,
      maxScreenMinutes: 120, tierGroup: true, createdAt: 5, updatedAt: 5, deletedAt: null,
    })
    count++
  }
  return count
}

export const pointSourceKey = {
  reflection: (day: string) => 'reflection:' + day,
  dailyThought: (day: string) => 'daily-thought:' + day,
  sedentaryRecovery: (restStartedAt: number) => 'sedentary-rest:' + restStartedAt,
  startFive: (todoId: string, startedAt: number) => `focus-start-5m:${todoId}:${startedAt}`,
  activeStopScrolling: (day: string) => 'behavior:active-stop-scrolling:' + day,
  focusReturn: (day: string) => 'behavior:focus-return:' + day,
  tomorrowPlan: (day: string) => 'tomorrow-plan:' + day,
} as const

/** Stable shared entitlement keys and the Android-compatible detail payload. */
export function catalogRewardSourceKey(rewardItemId: string, redemptionId: string) {
  const id = redemptionId.trim() || 'legacy'
  return `reward-redeem:${rewardItemId.trim()}:${id}`
}

export function customRewardSourceKey(content: string, day: string) {
  return `custom-reward:${day}:${Buffer.from(content.trim(), 'utf8').toString('base64url').slice(0, 160)}`
}

export type RewardEntitlementOptions = {
  redemptionId?: string
  startedAt?: number
  expiresAt?: number
}

function rewardEntitlementDetail(content: string, cost: number, globalUnlock: boolean,
  durationMinutes: number, startedAt: number, expiresAt: number, redemptionId: string, oneOff: boolean) {
  // Property order is part of the cross-device contract. Do not replace this
  // with a generic object spread or a pretty-printed JSON serializer.
  return JSON.stringify({ content: content.trim(), cost, globalUnlock, durationMinutes,
    startedAt, expiresAt, redemptionId, oneOff })
}

function entitlementExpiresAt(item: { globalUnlock: boolean; durationMinutes: number }, startedAt: number, override?: number) {
  if (override !== undefined) return override
  return item.globalUnlock && item.durationMinutes > 0 ? startedAt + rewardDurationMinutes(item.durationMinutes, true) * 60_000 : 0
}

export function rewardDurationMinutes(value: number, forUnlock = false) {
  return forUnlock ? Math.min(24 * 60, Math.max(1, value)) : Math.min(24 * 60, Math.max(0, value))
}

export const EXERCISE_MINUTE_TIERS = DEFAULT_EXERCISE_TIERS

export type PointRuleKey = keyof PointsRules

export function awardPointRule(data: Rewards, key: PointRuleKey, sourceKey: string, day: string, now: number, title: string, detail = '') {
  const rules = ensurePointsRules(data)
  const cfg = rules[key]
  if (!cfg || typeof cfg !== 'object' || !('enabled' in cfg) || !cfg.enabled || cfg.points <= 0) return
  if (data.ledger.some(row => row.sourceKey === sourceKey && row.revokedAt === null)) return
  if ('dailyLimit' in cfg && cfg.dailyLimit > 0) {
    const prefix = sourceKey.startsWith('behavior:') ? sourceKey.slice(0, sourceKey.lastIndexOf(':') + 1)
      : key === 'procrastinationStart5m' ? 'focus-start-5m:' : null
    const count = data.ledger.filter(row => row.revokedAt === null && row.dayKey === day &&
      ((prefix && row.sourceKey?.startsWith(prefix)) || row.sourceKey === sourceKey)).length
    if (count >= cfg.dailyLimit) return
  }
  awardPoints(data, cfg.points, title, sourceKey, day, now, detail, 'points-rule:' + key)
}

/** Daily cumulative-minute tiers (unified across Windows & Android).
 * A later tier only contributes the positive difference over already-awarded exercise points that day. */
export function awardExerciseMinuteTier(data: Rewards, day: string, totalMinutes: number,
  tiers: readonly { minutes: number; points: number }[], now: number) {
  const clean = Math.max(0, Math.floor(totalMinutes))
  const ordered = normalizeExerciseTiers(tiers)
  if (!ordered.length || clean <= 0) return 0
  const reached = ordered.filter(row => clean >= row.minutes)
  const highest = reached[reached.length - 1]
  if (!highest) return 0
  const already = data.ledger
    .filter(row => row.revokedAt === null && row.sourceKey?.startsWith(`exercise-day:${day}:`) && row.sourceKey !== `exercise-day:${day}:anaerobic`)
    .reduce((sum, row) => sum + row.pointsDelta, 0)
  const delta = Math.max(0, highest.points - already)
  if (delta <= 0) return 0
  const source = `exercise-day:${day}:tier:${highest.minutes}`
  if (data.ledger.some(row => row.sourceKey === source && row.revokedAt === null)) return 0
  return awardPoints(data, delta, '运动分钟奖励', source, day, now, `${day}：累计运动 ${clean} 分钟`) ? delta : 0
}

/** Unified daily exercise scoring (Windows & Android):
 * 1) Daily rate: +dailyUnitPoints per dailyUnitMinutes of total movement (cumulative diff per day).
 * 2) Anaerobic bonus: +anaerobicPoints once per day when anaerobicMinutes >= anaerobicMinMinutes. */
export function awardDailyExercisePoints(
  data: Rewards,
  day: string,
  totalMinutes: number,
  anaerobicMinutes: number,
  goal: Partial<FitnessGoalConfig> | null | undefined,
  now: number,
) {
  const cfg = effectiveExerciseScoring(goal)
  let awarded = 0
  const cleanTotal = Math.max(0, Math.floor(totalMinutes))
  if (cfg.dailyRateEnabled && cfg.dailyUnitPoints > 0 && cleanTotal >= cfg.dailyUnitMinutes) {
    const units = Math.floor(cleanTotal / cfg.dailyUnitMinutes)
    const target = units * cfg.dailyUnitPoints
    const already = data.ledger
      .filter(row => row.revokedAt === null && row.sourceKey?.startsWith(`exercise-day:${day}:`) && row.sourceKey !== `exercise-day:${day}:anaerobic`)
      .reduce((sum, row) => sum + row.pointsDelta, 0)
    const delta = Math.max(0, target - already)
    if (delta > 0) {
      const source = `exercise-day:${day}:rate:${units * cfg.dailyUnitMinutes}`
      if (!data.ledger.some(row => row.sourceKey === source && row.revokedAt === null)
        && awardPoints(data, delta, '每日运动', source, day, now, `${day}：累计运动 ${cleanTotal} 分钟`)) {
        awarded += delta
      }
    }
  }
  const cleanAnaerobic = Math.max(0, Math.floor(anaerobicMinutes))
  if (cfg.anaerobicEnabled && cfg.anaerobicPoints > 0 && cleanAnaerobic >= cfg.anaerobicMinMinutes) {
    const source = `exercise-day:${day}:anaerobic`
    if (!data.ledger.some(row => row.sourceKey === source && row.revokedAt === null)
      && awardPoints(data, cfg.anaerobicPoints, '无氧运动', source, day, now, `${day}：无氧 ${cleanAnaerobic} 分钟`)) {
      awarded += cfg.anaerobicPoints
    }
  }
  return awarded
}

export function disableLegacyAutoRules(data: Rewards, now: number) {
  for (const rule of data.rules) {
    if (live(rule) && rule.enabled && (legacyTriggers.has(rule.triggerKind) || rule.id === 'rule_penalty_fingers' || rule.id === 'rule_penalty_posture')) {
      rule.enabled = false
      rule.updatedAt = monotonicTs(now, effectiveTs(rule))
    }
  }
  ensurePointsRules(data)
}

export { rewardBalance }

const activeRule = (rule: RewardRule) => live(rule) && rule.enabled && rule.points !== 0
const atLimit = (data: Rewards, rule: RewardRule, day: string) => rule.dailyLimit !== null && rule.dailyLimit > 0 &&
  data.ledger.filter(row => row.revokedAt === null && row.dayKey === day && row.ruleId === rule.id).length >= rule.dailyLimit

function insert(data: Rewards, fields: Partial<LedgerEntry>, dayKey: string, now: number) {
  const source = fields.sourceKey
  const aliases = source ? data.ledger.filter(row => row.sourceKey === source) : []
  if (aliases.some(row => row.revokedAt === null)) return
  const createdAt = Math.max(now, ...aliases.map(row => row.revokedAt !== null && row.revokedAt > row.createdAt ? row.revokedAt : 0))
  const entry = ledgerEntry({ ...fields, id: randomUUID(), dayKey, createdAt })
  data.ledger = mergeLedger(data.ledger, [entry])
  return entry.id
}

export function awardPoints(data: Rewards, points: number, title: string, sourceKey: string | null, day: string, now: number, detail = '', ruleId: string | null = null) {
  if (points === 0) return
  return insert(data, { kind: points > 0 ? 'earn' : 'adjust', pointsDelta: points, title, sourceKey, detail, ruleId }, day, now)
}

export function award(data: Rewards, kind: 'todo' | 'habit' | 'plan', value: Todo | Habit | Plan, day: string, now: number) {
  const title = kind === 'todo' ? (value as Todo).text : kind === 'habit' ? (value as Habit).name : (value as Plan).title
  awardPoints(data, value.rewardPoints, title, sourcePrefix(kind, value.id, day) + 'custom', day, now)
}

const sourcePrefix = (kind: string, id: string, day: string) => kind + ':' + id + ':' + (kind === 'plan' ? '' : day + ':')
export function revoke(data: Rewards, predicate: (item: LedgerEntry) => boolean, now: number) {
  const changes = data.ledger.filter(row => (row.revokedAt === null || (row.sourceKey && row.revokedAt === row.createdAt)) && predicate(row))
    .map(row => ({ ...row, revokedAt: Math.max(row.createdAt + 1, now) }))
  if (changes.length) data.ledger = mergeLedger(data.ledger, changes)
}

export function revokeTodo(data: Rewards, id: string, now: number) {
  const prefix = 'todo:' + id + ':'
  const active = (row: LedgerEntry) => row.revokedAt === null && row.sourceKey?.startsWith(prefix) === true
  let latestDay: string | undefined
  for (const row of data.ledger) {
    if (active(row) && (latestDay === undefined || row.dayKey > latestDay)) latestDay = row.dayKey
  }
  if (latestDay !== undefined) revoke(data, row => active(row) && row.dayKey === latestDay, now)
}

export function revokeSource(data: Rewards, kind: 'plan' | 'habit' | 'reflection', id: string, day: string, now: number) {
  const prefix = sourcePrefix(kind, id, day)
  revoke(data, row => row.sourceKey?.startsWith(prefix) === true, now)
}

export function manualEarn(data: Rewards, id: string, day: string, now: number, sourceKey?: string) {
  const rule = data.rules.find(row => row.id === id && activeRule(row) && row.triggerKind === 'manual_action')
  if (!rule) throw new Error('手动积分规则不可用')
  if (atLimit(data, rule, day)) throw new Error('已达到今日记分上限')
  awardPoints(data, rule.points, rule.name, sourceKey ?? null, day, now, '', rule.id)
}

export function redeem(data: Rewards, id: string, day: string, now: number, options: RewardEntitlementOptions = {}) {
  const item = data.rewards.find(row => row.id === id && live(row) && row.enabled)
  if (!item || item.cost <= 0) throw new Error('奖励不可用')
  const stableRedemptionId = options.redemptionId?.trim() || String(now)
  const sourceKey = catalogRewardSourceKey(item.id, stableRedemptionId)
  const existing = data.ledger.find(row => row.revokedAt === null && row.sourceKey === sourceKey)
  if (existing) return existing.id
  if (rewardBalance(data) < item.cost) throw new Error('余额不足')
  const startedAt = options.startedAt ?? now
  const expiresAt = entitlementExpiresAt(item, startedAt, options.expiresAt)
  // Match Android's compatibility behavior for untouched legacy catalog items.
  // Entitlement-bearing items carry the full shared detail payload.
  const detail = item.globalUnlock || item.oneOff || item.content.trim()
    ? rewardEntitlementDetail(item.content, item.cost, item.globalUnlock, Math.max(0, item.durationMinutes),
      startedAt, expiresAt, sourceKey, item.oneOff)
    : item.note
  return insert(data, {
    kind: 'redeem', pointsDelta: -item.cost, title: item.name, detail,
    rewardItemId: item.id, sourceKey,
  }, day, now)
}

export function redeemCustom(data: Rewards, content: string, cost: number, globalUnlock: boolean,
  durationMinutes: number, day: string, now: number, options: RewardEntitlementOptions = {}) {
  if (!content.trim() || !Number.isSafeInteger(cost) || cost <= 0 || !Number.isSafeInteger(durationMinutes) || durationMinutes < 0) {
    throw new Error('一次性奖励参数无效')
  }
  const duration = rewardDurationMinutes(durationMinutes)
  if (globalUnlock && duration <= 0) throw new Error('全局解除时长需大于 0')
  const cleanContent = content.trim()
  const sourceKey = customRewardSourceKey(cleanContent, day)
  // Android intentionally dedupes custom rewards by day and content, even if
  // callers retry with a different UUID. Legacy Windows rows with the same
  // custom prefix remain idempotent as well.
  const existing = data.ledger.find(row => row.revokedAt === null &&
    (row.sourceKey === sourceKey || (row.sourceKey?.startsWith(`custom-reward:${day}:`) && row.title === cleanContent)))
  if (existing) return existing.id
  if (rewardBalance(data) < cost) throw new Error('余额不足')
  const startedAt = options.startedAt ?? now
  const expiresAt = entitlementExpiresAt({ globalUnlock, durationMinutes: duration }, startedAt, options.expiresAt)
  return insert(data, {
    kind: 'redeem', pointsDelta: -cost, title: cleanContent,
    detail: rewardEntitlementDetail(cleanContent, cost, globalUnlock, duration,
      startedAt, expiresAt, sourceKey, true),
    rewardItemId: null, sourceKey,
  }, day, now)
}

/** Restore the longest still-active shared unlock after startup or cloud replay. */
export function reconcileRewardEntitlements(docs: Documents, now: number): number {
  const maxUntil = docs.rewards.ledger.map(row => {
    if (row.revokedAt !== null) return 0
    try {
      const detail = JSON.parse(row.detail) as Record<string, unknown>
      if (detail.globalUnlock !== true || typeof detail.expiresAt !== 'number') return 0
      return detail.expiresAt > now ? detail.expiresAt : 0
    } catch {
      return 0
    }
  }).reduce((max, expiresAt) => Math.max(max, expiresAt), 0)
  const current = docs.focus.settings.peaceUntil
  // A persisted peaceUntil must not survive its expiry when no active shared
  // entitlement remains.  Guard runtime checks the timestamp, but clearing it
  // here keeps the synced setting and the UI truthful after restart.
  const nextUntil = maxUntil > now ? Math.max(maxUntil, current > now ? current : 0) : (current > now ? current : 0)
  if (nextUntil === current) return current
  docs.focus.settings = focusSettings({
    ...docs.focus.settings,
    peaceUntil: nextUntil,
    updatedAt: Math.max(now, docs.focus.settings.updatedAt + 1),
  })
  return nextUntil
}

function recordPaidKey(settings: Settings, bucket: 'paidMeals' | 'paidExercise', key: string) {
  const prev = settings.pointsLocal?.[bucket] ?? []
  if (prev.includes(key)) return
  const next = [...prev, key].sort().slice(-5000)
  settings.pointsLocal = {
    paidMeals: bucket === 'paidMeals' ? next : (settings.pointsLocal?.paidMeals ?? []),
    paidExercise: bucket === 'paidExercise' ? next : (settings.pointsLocal?.paidExercise ?? []),
  }
}

export function rememberRevokedPointSource(settings: Settings, row: LedgerEntry | undefined) {
  const source = row?.sourceKey
  if (!source) return
  if (source.startsWith('meal:') && source.endsWith(':log')) {
    recordPaidKey(settings, 'paidMeals', source)
  } else if (source.startsWith('fitness-week:')) {
    const wk = source.slice('fitness-week:'.length).split(':')[0]
    if (wk && /^\d{4}-W\d{2}$/.test(wk)) recordPaidKey(settings, 'paidExercise', wk)
  }
}

export function awardMealLogged(docs: Documents, settings: Settings, meal: Pick<Meal, 'id' | 'dateKey' | 'mealType'>, now: number): boolean {
  const cfg = effectiveMealReward(docs.rewards)
  if (!cfg.enabled || cfg.points <= 0) return false
  const id = 'meal-log:' + meal.id
  const sourceKey = 'meal:' + meal.id + ':log'
  if (docs.rewards.ledger.some(row => row.id === id || row.sourceKey === sourceKey)) {
    recordPaidKey(settings, 'paidMeals', sourceKey)
    return false
  }
  if (settings.pointsLocal?.paidMeals.includes(sourceKey)) return false
  const entry = ledgerEntry({
    id,
    kind: 'earn',
    pointsDelta: cfg.points,
    title: '记录饮食 · ' + mealLabels[meal.mealType],
    detail: '',
    ruleId: null,
    rewardItemId: null,
    dayKey: meal.dateKey,
    sourceKey,
    createdAt: now,
    revokedAt: null,
  })
  docs.rewards.ledger = mergeLedger(docs.rewards.ledger, [entry])
  recordPaidKey(settings, 'paidMeals', sourceKey)
  return true
}

export function revokeMealPoints(docs: Documents, settings: Settings, mealId: string, now: number): boolean {
  const prefix = 'meal:' + mealId + ':'
  const targets = docs.rewards.ledger.filter(row =>
    (row.revokedAt === null || (row.sourceKey && row.revokedAt === row.createdAt)) &&
    row.sourceKey?.startsWith(prefix) === true,
  )
  if (!targets.length) return false
  for (const row of targets) if (row.sourceKey) recordPaidKey(settings, 'paidMeals', row.sourceKey)
  revoke(docs.rewards, row => row.sourceKey?.startsWith(prefix) === true, now)
  return true
}

export function reconcileDeletedMeals(docs: Documents, settings: Settings, records: readonly Pick<Meal, 'id' | 'deletedAt'>[], now: number): number {
  let count = 0
  for (const rec of records) {
    if (rec.deletedAt !== null && revokeMealPoints(docs, settings, rec.id, now)) count++
  }
  return count
}

export function settleFitnessWeeks(docs: Documents, settings: Settings, now: number, zone: string): number {
  const goal = effectiveFitnessGoal(docs.rewards)
  if (!goal.weeklyRewardEnabled || goal.weeklyRewardPoints <= 0 || !goal.rewardStartWeek) return 0
  const today = dayKey(now, zone)
  const currentWeekKey = isoWeekKey(today)
  const currentMonday = weekMondayOf(today)
  const startMonday = isoWeekStart(goal.rewardStartWeek)
  if (!startMonday) return 0
  const minMonday = addDays(currentMonday, -104 * 7)
  const earliestMonday = startMonday > minMonday ? startMonday : minMonday
  if (earliestMonday >= currentMonday) return 0

  const goalUpdatedWeek = goal.updatedAt > 0 ? isoWeekKey(dayKey(goal.updatedAt, zone)) : null
  const settledWeeks = new Set<string>()
  for (const item of docs.rewards.settledFitnessWeeks ?? []) {
    const wk = item.split('@')[0]
    if (wk && /^\d{4}-W\d{2}$/.test(wk)) settledWeeks.add(wk)
  }
  for (const wk of settings.pointsLocal?.paidExercise ?? []) {
    const base = wk.split('@')[0]
    if (base && /^\d{4}-W\d{2}$/.test(base)) settledWeeks.add(base)
  }
  for (const row of docs.rewards.ledger) {
    if (!row.sourceKey?.startsWith('fitness-week:')) continue
    const wk = row.sourceKey.slice('fitness-week:'.length).split(':')[0]
    if (wk && /^\d{4}-W\d{2}$/.test(wk)) {
      settledWeeks.add(wk)
      recordPaidKey(settings, 'paidExercise', wk)
    }
  }

  let awarded = 0
  const credits: LedgerEntry[] = []
  const newSettled: string[] = [...(docs.rewards.settledFitnessWeeks ?? [])]
  for (let monday = earliestMonday; monday < currentMonday; monday = addDays(monday, 7)) {
    const wk = isoWeekKey(monday)
    if (wk < goal.rewardStartWeek || wk >= currentWeekKey) continue
    if (settledWeeks.has(wk)) continue
    // Modifying the goal after a week ends must never retroactively recalculate it.
    if (goalUpdatedWeek !== null && goalUpdatedWeek > wk) continue
    const progress = computeWeeklyExerciseProgress(docs.journals.dailyCheckins, monday, null, goal)
    if (!progress.goalMet) continue
    const summary = goal.exerciseType === 'aerobic'
      ? `有氧 ${progress.aerobicMinutes} 分钟`
      : goal.exerciseType === 'strength'
        ? `力量 ${progress.strengthDays} 次`
        : `有氧 ${progress.aerobicMinutes} 分钟 · 力量 ${progress.strengthDays} 次`
    credits.push(ledgerEntry({
      id: `fitness-week:${wk}:v${goal.version}`,
      kind: 'earn',
      pointsDelta: goal.weeklyRewardPoints,
      title: `每周运动目标 · ${wk}`,
      detail: `${progress.weekStart} 至 ${progress.weekEnd} · ${summary} · 目标 v${goal.version}`,
      ruleId: null,
      rewardItemId: null,
      dayKey: progress.weekEnd,
      sourceKey: `fitness-week:${wk}`,
      createdAt: now,
      revokedAt: null,
    }))
    newSettled.push(`${wk}@v${goal.version}`)
    settledWeeks.add(wk)
    recordPaidKey(settings, 'paidExercise', wk)
    awarded += goal.weeklyRewardPoints
  }
  if (credits.length) {
    docs.rewards.ledger = mergeLedger(docs.rewards.ledger, credits)
    docs.rewards.settledFitnessWeeks = normalizeSettledFitnessWeeks(newSettled)
  }
  return awarded
}
