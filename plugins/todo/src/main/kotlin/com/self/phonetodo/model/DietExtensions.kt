package com.self.phonetodo.model

import kotlinx.serialization.Serializable
import java.time.LocalDate

// Keep declaration order consistent with contract/diet-v1.md. It is the final LWW tie breaker.
interface DietEntity {
    val id: String
    val createdAt: Long
    val updatedAt: Long
    val deletedAt: Long?
}

@Serializable
data class DietItemExtra(
    val pending: Boolean = false,
    val pairing: String = "",
    val usage: String = "",
    val base: String = "",
)

@Serializable
data class DietRecipeExtra(
    val number: String = "",
    val group: String = "",
    val servings: String = "",
    val intro: String = "",
    val groupNote: String = "",
    val tip: String = "",
    val replacement: String = "",
    val parts: List<DietPart> = emptyList(),
    val base: String = "",
)

@Serializable
data class DietPart(
    val itemId: String = "",
    val kind: String = "ingredient",
    val name: String = "",
    val amount: String = "",
    val optional: Boolean = false,
    val substitute: Boolean = false,
)

@Serializable
data class DietNotice(
    override val id: String,
    val text: String,
    val category: String = "",
    val important: Boolean = false,
    val pinned: Boolean = false,
    val enabled: Boolean = true,
    val frequency: String = "meal",
    val mealTags: List<String> = emptyList(),
    val triggers: List<String> = listOf("record"),
    val time: String = "",
    val itemIds: List<String> = emptyList(),
    val recipeIds: List<String> = emptyList(),
    val base: String = "",
    override val createdAt: Long = 0,
    override val updatedAt: Long = createdAt,
    override val deletedAt: Long? = null,
) : DietEntity

@Serializable
data class DietCheck(
    val noticeId: String,
    val dateKey: String,
    val meal: String,
    val confirmedAt: Long,
)

@Serializable
data class DietManual(
    override val id: String,
    val title: String,
    val markdown: String,
    override val createdAt: Long = 0,
    override val updatedAt: Long = createdAt,
    override val deletedAt: Long? = null,
) : DietEntity

internal val dietMealKeys = MealType.entries.map { it.key }
internal val dietTimePattern = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
private const val JS_MAX_TIME = 9_007_199_254_740_991L
internal fun DietEntity.checkValid() {
    require(isValidDietId(id))
    require(createdAt in 0..JS_MAX_TIME && updatedAt in 0..JS_MAX_TIME && (deletedAt ?: 0L) in 0..JS_MAX_TIME)
    when (this) {
        is DietRecipe -> {
            require(mealTags.all { it in dietMealKeys } && safety in listOf("safe", "caution"))
            extra?.parts?.forEach {
                require(it.name.isNotBlank())
                require(it.kind == "ingredient" || it.kind == "seasoning")
                require(it.itemId.isEmpty() || isValidDietId(it.itemId))
            }
        }
        is DietItem -> {
            require(kind in listOf("ingredient", "seasoning", "minefield"))
            require(safety in listOf("safe", "caution", "avoid") && severity in listOf("high", "medium", "low"))
        }
        is DietNotice -> {
            require(text.isNotBlank() && frequency in listOf("meal", "daily", "selected", "manual"))
            require(mealTags.all { it in dietMealKeys } && (frequency != "selected" || mealTags.isNotEmpty()))
            require(itemIds.all(::isValidDietId) && recipeIds.all(::isValidDietId))
            require(triggers.all { it in listOf("recipe", "record", "time") })
            require(frequency == "manual" || triggers.isNotEmpty())
            require((time.isEmpty() && "time" !in triggers) || time.matches(dietTimePattern))
        }
    }
}

internal fun DietCheck.checkValid() {
    require(isValidDietId(noticeId) && (meal.isEmpty() || meal in dietMealKeys))
    require(dateKey.length == 10 && runCatching { LocalDate.parse(dateKey).toString() == dateKey }.getOrDefault(false))
    require(confirmedAt in 0..JS_MAX_TIME)
}

internal val DietItem.tolerance: String
    get() = if (safety == "caution" && extra?.pending == true) "pending" else safety

internal fun DietNotice.checkMeal(type: MealType) = if (frequency == "daily" || frequency == "manual") "" else type.key

internal fun DietGuideData.isConfirmed(notice: DietNotice, dateKey: String, type: MealType) =
    checks.any { it.noticeId == notice.id && it.dateKey == dateKey && it.meal == notice.checkMeal(type) }
