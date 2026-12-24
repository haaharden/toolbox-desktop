package com.self.phonetodo

import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.LocalTime
import java.time.ZonedDateTime
import kotlinx.serialization.json.Json
import java.io.File

class DietLibraryTest {
    @get:Rule val store = TemporaryFolder()
    private val guide = Json.decodeFromString<DietGuideData>(File("contract/drive/diet.json").readText())
    private val recipe = guide.activeRecipes().single()
    private val library = DietLibrary(guide)
    private val day = ZonedDateTime.parse("2026-12-19T12:16:00+08:00[Asia/Shanghai]")
    private val selected = guide.activeNotices().single()
    private val lunch = DietContext("recipe", MealType.LUNCH, recipe.id, library.linked(recipe))

    @Test fun partsKeepPreciseAmountsAndDoNotAddSubstitutesToDefaultNote() {
        assertEquals("星豆小碗\n星豆 15 克\n星粉 1 撮（可省）", recipe.mealNote())
        assertFalse(recipe.mealNote().contains("月豆"))
        assertFalse(recipe.mealNote().contains("30 克"))
        assertTrue(recipe.matches("熟度"))
        assertTrue(recipe.matches("01"))
        assertTrue(guide.items.first().matches("任选"))
    }

    @Test fun pantryAndReverseLinksNeverInferAliasesOrCrossKinds() {
        assertEquals(listOf(recipe), library.availableRecipes("星", "小碗", false, setOf("i1", "s1")))
        assertTrue(library.availableRecipes("", null, true, emptySet()).isEmpty())
        assertTrue(library.availableRecipes("", null, false, setOf("i2")).isEmpty())
        assertNull(library.itemFor(DietPart(name = "星豆")))
        assertNull(library.itemFor(DietPart(itemId = "s1", kind = "ingredient")))
        val legacy = DietRecipe("old", "虚构菜", ingredients = listOf("星豆 50 克"))
        assertEquals("虚构菜\n星豆 50 克", legacy.mealNote())
        assertTrue(library.linked(legacy).isEmpty())
    }

    @Test fun avoidAndPersonalRisksExcludePrimaryPartsWithoutPromotingOptionalSubstitutes() {
        val mine = DietItem("m", "minefield", "星粉", safety = "avoid")
        val risks = DietLibrary(guide.copy(items = guide.items + mine))
        assertTrue(risks.risk(guide.items.last()))
        assertEquals(listOf("星粉"), risks.warnings(recipe))
        assertNull(risks.recommend(listOf(recipe)))
        val alternate = DietLibrary(guide.copy(items = guide.items + mine.copy(name = "月豆")))
        assertEquals(listOf("月豆"), alternate.warnings(recipe, true))
        assertEquals(recipe, alternate.recommend(listOf(recipe)))
        val avoided = DietLibrary(guide.copy(items = guide.items.map { it.copy(safety = "avoid") }))
        assertNull(avoided.recommend(listOf(recipe)))
        assertNull(library.recommend(emptyList()))
    }

    @Test fun oldSafetyIsNotReclassifiedWhenPendingIsAbsent() {
        assertEquals("safe", DietItem("x", name = "例").tolerance)
        assertEquals("caution", DietItem("x", name = "例", safety = "caution").tolerance)
        assertEquals("avoid", guide.items.first().copy(safety = "avoid").tolerance)
        assertEquals("pending", guide.items.first().tolerance)
    }

    @Test fun referencesArePlainHttpAddressesOnly() {
        val text = "[a](https://example.org/path) <script>alert(1)</script> javascript:evil file:///tmp/x " +
            "https://example.org/path https://a@example.org/ content://x [b](http://example.com/)"
        assertEquals(listOf("https://example.org/path", "http://example.com/"), manualReferences(text))
    }

    @Test fun explicitReferenceOrAnyValidPartMatchesButNoImplicitGlobalFallback() {
        assertEquals(selected, guide.pendingDiet(day, lunch).single().notice)
        assertTrue(selected.matches(lunch.copy(recipeId = null, itemIds = setOf("s1"))))
        assertFalse(selected.matches(lunch.copy(recipeId = null, itemIds = setOf("i2"))))
        assertFalse(selected.matches(lunch.copy(type = MealType.BREAKFAST)))
        assertFalse(selected.matches(lunch.copy(trigger = "time")))
        assertTrue(guide.pendingDiet(day).isEmpty())
        assertFalse(selected.copy(itemIds = listOf("deleted"), recipeIds = emptyList()).matches(lunch))
        assertFalse(selected.copy(enabled = false).matches(lunch))
        assertFalse(selected.copy(frequency = "manual").matches(lunch))
        assertFalse(guide.notices.last().matches(lunch))
    }

    @Test fun timeWindowUsesLocalClockAtAllFourMealBoundaries() {
        for (hour in 0..23) {
            val expected = when (hour) {
                in 5..10 -> "breakfast"
                in 11..15 -> "lunch"
                in 16..20 -> "dinner"
                else -> "snack"
            }
            assertEquals(expected, mealAt(LocalTime.of(hour, 0)).key)
            assertEquals(expected, mealAt(LocalTime.of(hour, 59)).key)
        }
    }

    @Test fun skipWritesNothingAndConfirmationDeduplicatesAcrossTriggersButRecoversNextDayAndMeal() {
        val repo = DietGuideRepository(store.newFolder())
        repo.driveReplace(DietGuideData(), guide)
        val seen = repo.data.value.pendingDiet(day, lunch)
        assertEquals(seen, repo.data.value.pendingDiet(day, lunch))
        assertEquals(guide, repo.data.value)
        assertTrue(repo.confirm(selected, "2026-12-19", MealType.LUNCH))
        assertFalse(repo.confirm(selected, "2026-12-19", MealType.LUNCH))
        assertTrue(repo.data.value.pendingDiet(day, lunch.copy(trigger = "record")).isEmpty())
        assertEquals(1, repo.data.value.pendingDiet(day.plusDays(1), lunch).size)
        assertEquals(1, repo.data.value.pendingDiet(day, lunch.copy(type = MealType.DINNER)).size)
        assertTrue(runCatching { repo.confirm(selected, "2026-12-19", MealType.BREAKFAST) }.isFailure)
        val updated = repo.saveNotice(selected.copy(enabled = false))
        assertTrue(runCatching { repo.confirm(selected, "2026-12-20", MealType.LUNCH) }.isFailure)
        repo.delete(updated)
        assertTrue(repo.data.value.pendingDiet(day.plusDays(1), lunch).isEmpty())
    }

    @Test fun dailyAndManualConfirmationsHaveNoMealAndNeverAffectOtherNotices() {
        val repo = DietGuideRepository(store.newFolder())
        val a = repo.saveNotice(DietNotice("a", "甲", frequency = "daily"))
        val b = repo.saveNotice(DietNotice("b", "乙", frequency = "manual", triggers = emptyList()))
        assertTrue(repo.confirm(a, "2026-12-19", MealType.LUNCH))
        assertFalse(repo.confirm(a, "2026-12-19", MealType.DINNER))
        assertTrue(repo.confirm(b, "2026-12-19", MealType.DINNER))
        assertTrue(repo.data.value.checks.all { it.meal == "" })
        assertTrue(repo.data.value.pendingDiet(day, lunch.copy(trigger = "record")).isEmpty())
    }

    @Test fun timeEventsRespectOptInLocalDeliveryReplayEditsAndAcknowledgement() {
        val timed = selected.copy(itemIds = emptyList(), recipeIds = emptyList())
        val data = guide.copy(notices = listOf(timed))
        val early = day.minusMinutes(2)
        assertTrue(data.pendingDiet(early).isEmpty())
        val occurrence = data.pendingDiet(early, includeFuture = true).single()
        assertEquals(occurrence, data.pendingDiet(day).single())
        assertFalse(occurrence.shouldNotify(null, emptySet()))
        assertFalse(occurrence.shouldNotify(occurrence.at + 1, emptySet()))
        assertTrue(occurrence.shouldNotify(occurrence.at - 1, emptySet()))
        assertFalse(occurrence.shouldNotify(0L, setOf(occurrence.key)))
        assertFalse(occurrence.copy(notice = timed.copy(updatedAt = occurrence.at + 1)).shouldNotify(0L, emptySet()))
        val confirmed = data.copy(checks = listOf(DietCheck("n1", "2026-12-19", "lunch", 300)))
        assertTrue(confirmed.pendingDiet(day).isEmpty())
        assertEquals(1, confirmed.pendingDiet(day.plusDays(1)).size)
    }

    @Test fun recipeDraftIsIdempotentEvenAfterReloadAndDoesNotResurrectDeletedMeals() {
        val dir = store.newFolder()
        val repo = MealRepository(dir)
        val meal = repo.addCapturedMeal(MealType.LUNCH, byteArrayOf(1, 2), note = recipe.mealNote(), idOverride = "draft")
        val second = MealRepository(dir)
        assertEquals(meal, second.addCapturedMeal(MealType.DINNER, byteArrayOf(3), idOverride = "draft"))
        assertArrayEquals(byteArrayOf(1, 2), second.imageFileFor(meal)!!.readBytes())
        assertEquals(1, second.data.value.records.size)
        second.deleteMeal(meal.id)
        assertTrue(runCatching { second.addCapturedMeal(MealType.LUNCH, byteArrayOf(4), idOverride = "draft") }.isFailure)
        assertTrue(second.data.value.activeRecords().isEmpty())
    }
}
