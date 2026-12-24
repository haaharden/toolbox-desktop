package com.self.phonetodo.domain

import com.self.phonetodo.model.PhoneUsageMetric
import com.self.phonetodo.model.RewardRule
import com.self.phonetodo.model.RewardTriggerKind

internal data class UsageTier(val id: String, val createdAt: Long, val threshold: Int, val points: Int)
internal data class UsageTierDefaults(val maxThreshold: Int, val step: Int, val tiers: List<UsageTier>)

internal fun usageRuleName(metric: PhoneUsageMetric, threshold: Int): String =
    if (metric == PhoneUsageMetric.UNLOCKS_UNDER) "全天解锁 ≤ $threshold 次" else "屏幕时长 ≤ $threshold 分钟"

// Seed new profiles only. Do not project these values onto existing or deleted rules.
internal fun defaultPhoneUsageRules(): List<RewardRule> = usageTierDefaults.flatMap { (metric, defaults) ->
    defaults.tiers.map { tier ->
        val rule = RewardRule(
            id = tier.id,
            name = usageRuleName(metric, tier.threshold),
            points = tier.points,
            triggerKind = RewardTriggerKind.PHONE_USAGE,
            usageMetric = metric,
            createdAt = tier.createdAt,
        )
        if (metric == PhoneUsageMetric.UNLOCKS_UNDER) rule.copy(iconKey = "phone", maxUnlocks = tier.threshold)
        else rule.copy(iconKey = "timer", maxScreenMinutes = tier.threshold)
    }
}
