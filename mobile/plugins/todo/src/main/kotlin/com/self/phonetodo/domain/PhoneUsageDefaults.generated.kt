// Generated from contract/phone-usage-tiers.json by desktop/tools/workspace.mjs sync. Do not edit.
package com.self.phonetodo.domain

import com.self.phonetodo.model.PhoneUsageMetric

internal val usageTierDefaults = mapOf(
    PhoneUsageMetric.UNLOCKS_UNDER to UsageTierDefaults(
        maxThreshold = 10000, step = 15, tiers = listOf(
            UsageTier("rule_usage_unlocks_25", 31L, 25, 30),
            UsageTier("rule_usage_unlocks_40", 32L, 40, 15),
        ),
    ),
    PhoneUsageMetric.SCREEN_MINUTES_UNDER to UsageTierDefaults(
        maxThreshold = 1440, step = 60, tiers = listOf(
            UsageTier("rule_usage_screen_120", 33L, 120, 30),
            UsageTier("rule_usage_screen_210", 34L, 210, 15),
        ),
    ),
)
