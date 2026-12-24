package com.self.phonetodo.domain

import com.self.phonetodo.model.PhoneUsageMetric
import com.self.phonetodo.model.RewardTriggerKind
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneUsageDefaultsTest {
    @Test fun editorAndNewProfilesAgreeWithTheContract() {
        val contract = Json.parseToJsonElement(File("contract/phone-usage-tiers.json").readText()).jsonObject
        val seeds = RewardEngine.defaultRules().filter { it.triggerKind == RewardTriggerKind.PHONE_USAGE }
        assertEquals(contract.keys, usageTierDefaults.keys.map { it.name.lowercase() }.toSet())
        for ((metric, defaults) in usageTierDefaults) {
            val spec = contract.getValue(metric.name.lowercase()).jsonObject
            assertEquals(spec.getValue("maxThreshold").jsonPrimitive.int, defaults.maxThreshold)
            assertEquals(spec.getValue("step").jsonPrimitive.int, defaults.step)
            val expected = spec.getValue("tiers").jsonArray.map { row ->
                val fields = row.jsonObject
                UsageTier(fields.getValue("id").jsonPrimitive.content, fields.getValue("createdAt").jsonPrimitive.long,
                    fields.getValue("threshold").jsonPrimitive.int, fields.getValue("points").jsonPrimitive.int)
            }
            assertEquals(expected, defaults.tiers)
            assertEquals(expected, seeds.filter { it.usageMetric == metric }.map { rule ->
                assertTrue(rule.enabled && rule.tierGroup && rule.deletedAt == null)
                val threshold = if (metric == PhoneUsageMetric.UNLOCKS_UNDER) rule.maxUnlocks else rule.maxScreenMinutes
                UsageTier(rule.id, rule.createdAt, threshold, rule.points)
            })
        }
    }

    @Test fun focusGoalExcludesOnlyBuiltInUnlocksNotUserRules() {
        val seeds = RewardEngine.defaultRules()
        val custom = seeds.first { it.triggerKind == RewardTriggerKind.PHONE_USAGE }.copy(id = "custom", points = 7)
        val input = seeds + custom
        assertEquals(input, RewardEngine.phoneRules(input, false))
        val filtered = RewardEngine.phoneRules(input, true)
        assertEquals(input.filterNot { it.id in setOf("rule_usage_unlocks_25", "rule_usage_unlocks_40") }, filtered)
        assertTrue(custom in filtered)
    }
}
