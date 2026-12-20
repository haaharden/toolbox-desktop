package com.self.phonetodo.domain

import com.self.phonetodo.model.RewardData
import com.self.phonetodo.model.RewardLedgerEntry
import com.self.phonetodo.model.RewardLedgerKind

data class ExerciseRewardSettlement(
    val data: RewardData,
    val newEntries: List<RewardLedgerEntry>,
)

/** Daily cumulative-minute tiers. A later tier only contributes its difference. */
object ExerciseRewardEngine {
    val defaultTiers: List<Pair<Int, Int>> = listOf(15 to 5, 30 to 10, 60 to 20, 120 to 30)

    fun settleDay(
        data: RewardData,
        dayKey: String,
        totalMinutes: Int,
        nowMs: Long,
        tiers: List<Pair<Int, Int>> = defaultTiers,
    ): ExerciseRewardSettlement {
        val clean = totalMinutes.coerceAtLeast(0)
        val ordered = tiers.filter { it.first > 0 && it.second > 0 }.sortedBy { it.first }
        if (ordered.isEmpty()) return ExerciseRewardSettlement(data, emptyList())
        val already = data.ledger.filter { it.revokedAt == null && it.sourceKey?.startsWith("exercise-day:$dayKey:") == true }
            .sumOf { it.pointsDelta }
        val target = ordered.lastOrNull { clean >= it.first }?.second ?: 0
        val delta = (target - already).coerceAtLeast(0)
        if (delta <= 0) return ExerciseRewardSettlement(data, emptyList())
        val tier = ordered.lastOrNull { clean >= it.first } ?: return ExerciseRewardSettlement(data, emptyList())
        val source = "exercise-day:$dayKey:tier:${tier.first}"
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
