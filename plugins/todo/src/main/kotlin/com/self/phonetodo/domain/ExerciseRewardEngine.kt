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
        val already = data.ledger
            .filter {
                it.revokedAt == null &&
                    it.sourceKey?.startsWith("exercise-day:$dayKey:") == true &&
                    it.sourceKey != "exercise-day:$dayKey:anaerobic"
            }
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

    /**
     * Unified daily exercise scoring (Windows & Android):
     * 1) Daily rate: +dailyUnitPoints per dailyUnitMinutes of total movement (cumulative diff per day).
     * 2) Anaerobic bonus: +anaerobicPoints once per day when anaerobicMinutes >= anaerobicMinMinutes.
     */
    fun settleDailyExercise(
        data: RewardData,
        dayKey: String,
        totalMinutes: Int,
        anaerobicMinutes: Int,
        nowMs: Long,
    ): ExerciseRewardSettlement {
        val goal = data.fitnessGoal.normalized()
        val cleanTotal = totalMinutes.coerceAtLeast(0)
        val cleanAnaerobic = anaerobicMinutes.coerceAtLeast(0)
        val created = mutableListOf<RewardLedgerEntry>()
        var ledger = data.ledger

        if (goal.effectiveDailyRateEnabled() && cleanTotal > 0) {
            val unitMin = goal.effectiveDailyUnitMinutes()
            val unitPts = goal.effectiveDailyUnitPoints()
            val units = cleanTotal / unitMin
            val target = units * unitPts
            if (units > 0 && target > 0) {
                val already = ledger
                    .filter {
                        it.revokedAt == null &&
                            it.sourceKey?.startsWith("exercise-day:$dayKey:") == true &&
                            it.sourceKey != "exercise-day:$dayKey:anaerobic"
                    }
                    .sumOf { it.pointsDelta }
                val delta = (target - already).coerceAtLeast(0)
                val source = "exercise-day:$dayKey:rate:${units * unitMin}"
                if (delta > 0 && ledger.none { it.sourceKey == source && it.revokedAt == null }) {
                    val entry = RewardLedgerEntry(
                        id = "points:$source",
                        kind = RewardLedgerKind.EARN,
                        pointsDelta = delta,
                        title = "每日运动",
                        detail = "$dayKey：累计运动 $cleanTotal 分钟",
                        dayKey = dayKey,
                        sourceKey = source,
                        createdAt = nowMs.coerceAtLeast(0L),
                    )
                    created += entry
                    ledger = RewardEngine.normalizeLedger(ledger + entry)
                }
            }
        }

        if (goal.effectiveAnaerobicEnabled() && cleanAnaerobic >= goal.effectiveAnaerobicMinMinutes()) {
            val pts = goal.effectiveAnaerobicPoints()
            val source = "exercise-day:$dayKey:anaerobic"
            if (pts > 0 && ledger.none { it.sourceKey == source && it.revokedAt == null }) {
                val entry = RewardLedgerEntry(
                    id = "points:$source",
                    kind = RewardLedgerKind.EARN,
                    pointsDelta = pts,
                    title = "无氧运动",
                    detail = "$dayKey：无氧 $cleanAnaerobic 分钟",
                    dayKey = dayKey,
                    sourceKey = source,
                    createdAt = nowMs.coerceAtLeast(0L),
                )
                created += entry
                ledger = RewardEngine.normalizeLedger(ledger + entry)
            }
        }

        if (created.isEmpty()) return ExerciseRewardSettlement(data, emptyList())
        return ExerciseRewardSettlement(data.copy(ledger = ledger), created)
    }
}
