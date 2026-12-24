// Generated from contract/exercise-scoring.json by desktop/tools/workspace.mjs sync. Do not edit.
package com.self.phonetodo.model

internal object ExerciseScoringDefaults {
    const val dailyRateEnabled = true
    val dailyUnitMinutes = ExerciseSetting(10, 1..180)
    val dailyUnitPoints = ExerciseSetting(5, 0..1000)
    const val anaerobicEnabled = true
    val anaerobicMinMinutes = ExerciseSetting(20, 1..300)
    val anaerobicPoints = ExerciseSetting(10, 0..1000)
}
