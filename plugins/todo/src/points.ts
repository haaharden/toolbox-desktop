import { live } from './model'
import type { Documents, RewardRule } from './model'

export function rewardBalance({ ledger }: Pick<Documents['rewards'], 'ledger'>) {
  return Math.max(0, ledger.reduce((sum, row) => sum + (row.revokedAt === null ? row.pointsDelta : 0), 0))
}

export function manualPointRules(rules: RewardRule[]) {
  return rules.filter(rule => live(rule) && rule.enabled && rule.triggerKind === 'manual_action')
}
