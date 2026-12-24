import type { LedgerEntry } from '../model'

export const POINTS_RULE_KEYS = [
  'reflection',
  'dailyThought',
  'sedentaryRecovery',
  'activeStopScrolling',
  'focusReturn',
  'procrastinationStart5m',
  'tomorrowPlan',
] as const

export type PointsRuleKey = typeof POINTS_RULE_KEYS[number]

const POINTS_RULE_KEY_SET: ReadonlySet<string> = new Set(POINTS_RULE_KEYS)

export function normalizePointsRuleKey(ruleId: string | null | undefined): PointsRuleKey | null {
  if (!ruleId) return null
  const key = ruleId.startsWith('points-rule:') ? ruleId.slice('points-rule:'.length) : ruleId
  return POINTS_RULE_KEY_SET.has(key) ? (key as PointsRuleKey) : null
}

export function isPointsRuleEntry(row: Pick<LedgerEntry, 'ruleId' | 'sourceKey'>): boolean {
  if (normalizePointsRuleKey(row.ruleId) !== null) return true
  const sk = row.sourceKey ?? ''
  return sk.startsWith('reflection:')
    || sk.startsWith('daily-thought:')
    || sk.startsWith('tomorrow-plan:')
    || sk.startsWith('focus-start-5m:')
    || sk.startsWith('behavior:active-stop-scrolling:')
    || sk.startsWith('behavior:focus-return:')
    || sk.startsWith('exercise-day:')
}

export function isPeaceRedemptionEntry(row: Pick<LedgerEntry, 'kind' | 'sourceKey' | 'title' | 'detail'>): boolean {
  if (row.sourceKey?.startsWith('peace-play:')) return true
  return row.kind === 'redeem' && (row.title.includes('安心玩') || row.detail.includes('安心玩免打扰'))
}
