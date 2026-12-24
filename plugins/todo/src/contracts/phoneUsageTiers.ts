import defaults from '../../../../contract/phone-usage-tiers.json'

export type UsageMetricKind = keyof typeof defaults
export const usageTierDefaults = defaults

export function usageTierLabel(metric: UsageMetricKind, threshold: number) {
  return metric === 'unlocks_under' ? `全天解锁 ≤ ${threshold} 次` : `屏幕时长 ≤ ${threshold} 分钟`
}

// Seed new profiles only. A built-in ID must not change when its threshold changes.
export function defaultPhoneUsageRules() {
  return (['unlocks_under', 'screen_minutes_under'] as const).flatMap(metric =>
    defaults[metric].tiers.map(({ id, createdAt, threshold, points }) => ({
      id, createdAt, points, name: usageTierLabel(metric, threshold),
      triggerKind: 'phone_usage' as const, usageMetric: metric,
      ...(metric === 'unlocks_under'
        ? { iconKey: 'phone', maxUnlocks: threshold }
        : { iconKey: 'timer', maxScreenMinutes: threshold }),
    })))
}
