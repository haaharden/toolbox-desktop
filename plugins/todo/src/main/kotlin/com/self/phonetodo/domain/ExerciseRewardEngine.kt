package com.self.phonetodo.domain

import com.self.phonetodo.model.DEFAULT_EXERCISE_TIERS
import com.self.phonetodo.model.ExerciseTier
import com.self.phonetodo.model.RewardData
import com.self.phonetodo.model.RewardLedgerEntry
import com.self.phonetodo.model.RewardLedgerKind
import com.self.phonetodo.model.normalizeExerciseTiers

data class ExerciseRewardSettlement(
    val data: RewardData,
    val newEntries: List<RewardLedgerEntry>,
)

/** Daily cumulative-minute tiers (unified across Windows & Android). A later tier only contributes its difference. */
object ExerciseRewardEngine {
    val defaultTiers: List<Pair<Int, Int>> = DEFAULT_EXERCISE_TIERS.map { it.minutes to it.points }

    fun settleDay(
        data: RewardData,
        dayKey: String,
        totalMinutes: Int,
        nowMs: Long,
        tiers: List<Pair<Int, Int>> = data.fitnessGoal.effectiveDailyTiers().map { it.minutes to it.points },
    ): ExerciseRewardSettlement {
        val clean = totalMinutes.coerceAtLeast(0)
        val ordered = normalizeExerciseTiers(tiers.map { ExerciseTier(it.first, it.second) })
        if (ordered.isEmpty() || clean <= 0) return ExerciseRewardSettlement(data, emptyList())
        val already = data.ledger.filter { it.revokedAt == null && it.sourceKey?.startsWith("exercise-day:$dayKey:") == true }
            .sumOf { it.pointsDelta }
        val tier = ordered.lastOrNull { clean >= it.minutes } ?: return ExerciseRewardSettlement(data, emptyList())
        val delta = (tier.points - already).coerceAtLeast(0)
        if (delta <= 0) return ExerciseRewardSettlement(data, emptyList())
        val source = "exercise-day:$dayKey:tier:${tier.minutes}"
        if (data.ledger.any { it.sourceKey == source && it.revokedAt == null }) {
            return ExerciseRewardSettlement(data, emptyList())
        }
        val entry = RewardLedgerEntry(
            id = "points:$source",
            kind = RewardLedgerKind.EARN,
            pointsDelta = delta,
            title = "运动分钟奖励",
            detail = "$dayKey：累计运动 $clean 分钟",
            dayKey = dayKey,
            sourceKey = source,
            createdAt = nowMs.coerceAtLeast(0L),
        )
        return ExerciseRewardSettlement(
            data.copy(ledger = RewardEngine.normalizeLedger(data.ledger + entry)),
            listOf(entry),
        )
    }
}
