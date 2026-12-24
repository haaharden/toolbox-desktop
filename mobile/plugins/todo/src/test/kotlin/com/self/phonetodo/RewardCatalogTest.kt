package com.self.phonetodo

import com.self.phonetodo.data.RewardRepository
import com.self.phonetodo.domain.RewardEngine
import com.self.phonetodo.model.RewardData
import com.self.phonetodo.model.RewardItem
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class RewardCatalogTest {
    @get:Rule val temporary = TemporaryFolder()

    @Serializable
    private data class Catalog(val initial: List<RewardItem>, val additional: List<RewardItem>)

    @Test
    fun initialCatalogUsesAllNineStableSeedsInAndroidOrder() {
        val catalog = Json.decodeFromString<Catalog>(File("contract/reward-catalog.json").readText())
        val actual = RewardEngine.defaultRewardData().rewards
        assertEquals(
            listOf("reward_video_20m", "reward_coffee", "reward_treat", "reward_game", "reward_interest_time",
                "reward_short_video", "reward_movie_break", "reward_project_materials", "reward_half_day_fun"),
            actual.map { it.id },
        )
        assertEquals((1L..9L).toList(), actual.map { it.createdAt })
        assertEquals((1L..9L).toList(), actual.map { it.updatedAt })
        assertEquals((catalog.initial + catalog.additional).sortedBy { it.createdAt }, actual)
    }

    @Test
    fun reopeningFillsOnlyMissingItemsAndRespectsEditsAndDeletions() {
        val dir = temporary.newFolder()
        val defaults = RewardEngine.defaultRewards()
        val edited = defaults.single { it.id == "reward_short_video" }
            .copy(name = "自定义", cost = 41, enabled = false, updatedAt = 100L)
        val deleted = defaults.single { it.id == "reward_interest_time" }.copy(deletedAt = 110L, updatedAt = 110L)
        val old = RewardData(rewards = listOf(edited, deleted))
        File(dir, "rewards.json").writeText(Json.encodeToString(RewardData.serializer(), old))
        val expected = listOf(edited, deleted) + defaults.filterNot { it.id == edited.id || it.id == deleted.id }
        repeat(2) { assertEquals(expected, RewardRepository(dir).data.value.rewards) }
    }
}
