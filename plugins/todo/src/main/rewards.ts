import { randomUUID } from 'node:crypto'
import { ledgerEntry, live, rewardItem, rewardRule } from '../model'
import type { Documents, Habit, LedgerEntry, Plan, RewardRule, Todo } from '../model'
import { mergeLedger } from './merge'

const defaults = [
  { id: 'rule_manual_study', name: '今日学习 25 分钟', points: 20, dailyLimit: 6, iconKey: 'study', offset: 0, triggerKind: 'manual_action' },
  { id: 'rule_manual_start', name: '克服拖延启动 5 分钟', points: 10, dailyLimit: 5, iconKey: 'bolt', offset: 1, triggerKind: 'manual_action' },
  { id: 'rule_manual_exercise', name: '运动 / 活动身体', points: 20, dailyLimit: 2, iconKey: 'fitness', offset: 2, triggerKind: 'manual_action' },
  { id: 'rule_manual_putdown', name: '按时放下手机', points: 15, dailyLimit: 2, iconKey: 'phone', offset: 3, triggerKind: 'manual_action' },
  { id: 'rule_todo_basic', name: '完成一条待办', points: 5, dailyLimit: 12, iconKey: 'check', offset: 10, triggerKind: 'todo_complete', todoScope: 'top_level' },
  { id: 'rule_todo_pinned', name: '置顶关键待办加成', points: 10, dailyLimit: 6, iconKey: 'star', offset: 11, triggerKind: 'todo_complete', todoScope: 'pinned' },
  { id: 'rule_todo_subtask', name: '完成子任务', points: 2, dailyLimit: 15, iconKey: 'check', offset: 12, triggerKind: 'todo_complete', todoScope: 'subtask' },
  { id: 'rule_todo_study_kw', name: '学习类待办加成', points: 10, dailyLimit: 6, iconKey: 'study', offset: 13, triggerKind: 'todo_complete', keyword: '学习,阅读,背单词,复习,看书' },
  { id: 'rule_habit_any', name: '习惯打卡完成', points: 10, iconKey: 'flame', offset: 20, triggerKind: 'habit_checkin' },
  { id: 'rule_plan_sub', name: '完成子规划', points: 25, iconKey: 'flag', offset: 21, triggerKind: 'plan_complete', planScope: 'subplan' },
  { id: 'rule_plan_main', name: '完成主规划', points: 80, iconKey: 'trophy', offset: 22, triggerKind: 'plan_complete', planScope: 'top_level' },
  { id: 'rule_usage_unlocks_25', name: '全天解锁 ≤ 25 次', points: 30, iconKey: 'phone', offset: 30, triggerKind: 'phone_usage' },
  { id: 'rule_usage_unlocks_40', name: '全天解锁 ≤ 40 次', points: 15, iconKey: 'phone', offset: 31, triggerKind: 'phone_usage', maxUnlocks: 40 },
  { id: 'rule_usage_screen_120', name: '屏幕时长 ≤ 120 分钟', points: 30, iconKey: 'timer', offset: 32, triggerKind: 'phone_usage', usageMetric: 'screen_minutes_under' },
  { id: 'rule_usage_screen_210', name: '屏幕时长 ≤ 210 分钟', points: 15, iconKey: 'timer', offset: 33, triggerKind: 'phone_usage', usageMetric: 'screen_minutes_under', maxScreenMinutes: 210 },
]
const items = [
  { id: 'reward_video_20m', name: '心安理得刷 20 分钟视频', cost: 30, note: '光明正大放松，不带愧疚感', iconKey: 'video' },
  { id: 'reward_coffee', name: '买一杯喜欢的咖啡 / 奶茶', cost: 80, note: '给自己一点切实的仪式感', iconKey: 'coffee' },
  { id: 'reward_treat', name: '点顿好吃的 / 零食自由', cost: 120, note: '奖励认真生活的自己', iconKey: 'food' },
  { id: 'reward_game', name: '无负担畅玩半天游戏', cost: 200, note: '攒够大额积分，痛快玩一场', iconKey: 'game' },
]

type Rewards = Documents['rewards']
export const rewardCatalogEmpty = (data: Rewards) => !data.rules.length && !data.rewards.length
export function seedRewards(data: Rewards) {
  if (!rewardCatalogEmpty(data)) return false
  data.rules = defaults.map(({ offset, ...fields }) => rewardRule({ ...fields, createdAt: 1 + offset }))
  data.rewards = items.map((fields, index) => rewardItem({ ...fields, createdAt: 1 + index }))
  return true
}

export function rewardBalance(data: Rewards) {
  return Math.max(0, data.ledger.reduce((sum, row) => sum + (row.revokedAt === null ? row.pointsDelta : 0), 0))
}

const activeRule = (rule: RewardRule) => live(rule) && rule.enabled && rule.points > 0
const atLimit = (data: Rewards, rule: RewardRule, day: string) => rule.dailyLimit !== null && rule.dailyLimit > 0 &&
  data.ledger.filter(row => row.revokedAt === null && row.dayKey === day && row.ruleId === rule.id && row.pointsDelta > 0).length >= rule.dailyLimit
const matchesKeyword = (keyword: string, text: string) => {
  const words = keyword.toLowerCase().split(/[,，/|、\s]+/).filter(Boolean)
  return !words.length || words.some(word => text.toLowerCase().includes(word))
}

function insert(data: Rewards, fields: Partial<LedgerEntry>, dayKey: string, now: number) {
  const source = fields.sourceKey
  const aliases = source ? data.ledger.filter(row => row.sourceKey === source) : []
  if (aliases.some(row => row.revokedAt === null)) return
  const createdAt = Math.max(now, ...aliases.map(row => row.revokedAt !== null && row.revokedAt > row.createdAt ? row.revokedAt : 0))
  const entry = ledgerEntry({ ...fields, id: randomUUID(), dayKey, createdAt })
  data.ledger = mergeLedger(data.ledger, [entry])
  return entry.id
}

export function focusBonus(data: Rewards, task: Todo, day: string, now: number, startedAt: number) {
  return insert(data, { kind: 'earn', pointsDelta: task.priority === 'p0' || task.focusOrder !== null ? 15 : 10,
    title: '专注奖励', detail: task.text, sourceKey: 'focus:' + task.id + ':' + startedAt }, day, now)
}

function earn(data: Rewards, rule: RewardRule, day: string, now: number, sourceKey: string | null, detail: string) {
  if (atLimit(data, rule, day)) return
  return insert(data, { kind: 'earn', pointsDelta: rule.points, title: rule.name, ruleId: rule.id, sourceKey, detail }, day, now)
}

export function award(data: Rewards, kind: 'todo', value: Todo, day: string, now: number): void
export function award(data: Rewards, kind: 'habit', value: Habit, day: string, now: number): void
export function award(data: Rewards, kind: 'plan', value: Plan, day: string, now: number): void
export function award(data: Rewards, kind: 'todo' | 'habit' | 'plan', value: Todo | Habit | Plan, day: string, now: number) {
  for (const rule of data.rules.filter(activeRule)) {
    const prefix = sourcePrefix(kind, value.id, day)
    if (kind === 'todo' && rule.triggerKind === 'todo_complete') {
      const task = value as Todo
      const scope = rule.todoScope
      if ((scope === 'top_level' && task.parentId !== null) || (scope === 'subtask' && task.parentId === null) || (scope === 'pinned' && !task.pinned)) continue
      if ((rule.categoryId && task.categoryId !== rule.categoryId) || (rule.planId && task.planId !== rule.planId) || !matchesKeyword(rule.keyword, task.text)) continue
      earn(data, rule, day, now, prefix + rule.id, task.text)
    }
    if (kind === 'habit' && rule.triggerKind === 'habit_checkin' && (!rule.habitId || rule.habitId === value.id)) {
      earn(data, rule, day, now, prefix + rule.id, (value as Habit).name)
    }
    if (kind === 'plan' && rule.triggerKind === 'plan_complete') {
      const plan = value as Plan
      if (rule.planScope === 'top_level' && plan.parentId !== null || rule.planScope === 'subplan' && plan.parentId === null) continue
      if (matchesKeyword(rule.keyword, plan.title)) earn(data, rule, day, now, prefix + rule.id, plan.title)
    }
  }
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

export function revokeSource(data: Rewards, kind: 'plan' | 'habit', id: string, day: string, now: number) {
  const prefix = sourcePrefix(kind, id, day)
  revoke(data, row => row.ruleId !== null && row.sourceKey === prefix + row.ruleId, now)
}

export function manualEarn(data: Rewards, id: string, day: string, now: number) {
  const rule = data.rules.find(row => row.id === id && activeRule(row) && row.triggerKind === 'manual_action')
  if (!rule) throw new Error('手动积分规则不可用')
  if (!earn(data, rule, day, now, null, '')) throw new Error('已达到今日加分上限')
}

export function redeem(data: Rewards, id: string, day: string, now: number) {
  const item = data.rewards.find(row => row.id === id && live(row) && row.enabled)
  if (!item || item.cost <= 0) throw new Error('奖励不可用')
  if (rewardBalance(data) < item.cost) throw new Error('余额不足')
  insert(data, { kind: 'redeem', pointsDelta: -item.cost, title: item.name, detail: item.note, rewardItemId: item.id }, day, now)
}
