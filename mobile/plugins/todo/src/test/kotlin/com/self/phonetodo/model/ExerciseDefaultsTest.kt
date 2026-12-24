package com.self.phonetodo.model

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ExerciseDefaultsTest {
    @Test fun absentFieldsUseContractWithoutWritingDefaultsToOldProfiles() {
        val spec = Json.parseToJsonElement(File("contract/exercise-scoring.json").readText()).jsonObject
        val goal = Json.decodeFromString(FitnessGoalSettings.serializer(), "{}").normalized()
        val stored = Json { encodeDefaults = true }.encodeToJsonElement(FitnessGoalSettings.serializer(), goal).jsonObject
        for (key in spec.keys) assertFalse(key, stored.containsKey(key))
        assertEquals(spec.getValue("dailyRateEnabled").jsonPrimitive.boolean, goal.effectiveDailyRateEnabled())
        assertEquals(spec.getValue("anaerobicEnabled").jsonPrimitive.boolean, goal.effectiveAnaerobicEnabled())
        fun check(key: String, effective: Int, setting: ExerciseSetting) {
            val field = spec.getValue(key).jsonObject
            assertEquals(key, field.getValue("default").jsonPrimitive.int, effective)
            assertEquals(key, field.getValue("min").jsonPrimitive.int..field.getValue("max").jsonPrimitive.int, setting.range)
        }
        check("dailyUnitMinutes", goal.effectiveDailyUnitMinutes(), ExerciseScoringDefaults.dailyUnitMinutes)
        check("dailyUnitPoints", goal.effectiveDailyUnitPoints(), ExerciseScoringDefaults.dailyUnitPoints)
        check("anaerobicMinMinutes", goal.effectiveAnaerobicMinMinutes(), ExerciseScoringDefaults.anaerobicMinMinutes)
        check("anaerobicPoints", goal.effectiveAnaerobicPoints(), ExerciseScoringDefaults.anaerobicPoints)
    }

    @Test fun explicitValuesAreClampedWithoutReplacingFalseOrZero() {
        val goal = FitnessGoalSettings(
            dailyRateEnabled = false, dailyUnitMinutes = -1, dailyUnitPoints = 0,
            anaerobicEnabled = false, anaerobicMinMinutes = 500, anaerobicPoints = 10001,
        ).normalized()
        assertFalse(goal.effectiveDailyRateEnabled())
        assertFalse(goal.effectiveAnaerobicEnabled())
        assertEquals(1, goal.effectiveDailyUnitMinutes())
        assertEquals(0, goal.effectiveDailyUnitPoints())
        assertEquals(300, goal.effectiveAnaerobicMinMinutes())
        assertEquals(1000, goal.effectiveAnaerobicPoints())
    }
}
