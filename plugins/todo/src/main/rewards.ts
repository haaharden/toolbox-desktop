import { randomUUID } from 'node:crypto'
import { documents, ledgerEntry, live } from '../model'
import type { Documents, Habit, LedgerEntry, Plan, RewardRule, Todo } from '../model'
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
      { id: 'rule_usage_unlocks_25', name: '全天解锁 ≤ 25 次', points: 30, triggerKind: 'phone_usage', iconKey: 'phone', usageMetric: 'unlocks_under', maxUnlocks: 25, createdAt: 31 },
      { id: 'rule_usage_unlocks_40', name: '全天解锁 ≤ 40 次', points: 15, triggerKind: 'phone_usage', iconKey: 'phone', usageMetric: 'unlocks_under', maxUnlocks: 40, createdAt: 32 },
      { id: 'rule_usage_screen_120', name: '屏幕时长 ≤ 120 分钟', points: 30, triggerKind: 'phone_usage', iconKey: 'timer', usageMetric: 'screen_minutes_under', maxScreenMinutes: 120, createdAt: 33 },
      { id: 'rule_usage_screen_210', name: '屏幕时长 ≤ 210 分钟', points: 15, triggerKind: 'phone_usage', iconKey: 'timer', usageMetric: 'screen_minutes_under', maxScreenMinutes: 210, createdAt: 34 },
    ],
    rewards: items.map((fields, index) => ({ ...fields, createdAt: 1 + index })),
  })
}

export function disableLegacyAutoRules(data: Rewards, now: number) {
  for (const rule of data.rules) {
    if (live(rule) && rule.enabled && legacyTriggers.has(rule.triggerKind)) {
      rule.enabled = false
      rule.updatedAt = monotonicTs(now, effectiveTs(rule))
    }
  }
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

export function manualEarn(data: Rewards, id: string, day: string, now: number) {
  const rule = data.rules.find(row => row.id === id && activeRule(row) && row.triggerKind === 'manual_action')
  if (!rule) throw new Error('手动积分规则不可用')
  if (atLimit(data, rule, day)) throw new Error('已达到今日记分上限')
  awardPoints(data, rule.points, rule.name, null, day, now, '', rule.id)
}

export function redeem(data: Rewards, id: string, day: string, now: number) {
  const item = data.rewards.find(row => row.id === id && live(row) && row.enabled)
  if (!item || item.cost <= 0) throw new Error('奖励不可用')
  if (rewardBalance(data) < item.cost) throw new Error('余额不足')
  insert(data, { kind: 'redeem', pointsDelta: -item.cost, title: item.name, detail: item.note, rewardItemId: item.id }, day, now)
}
