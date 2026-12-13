package com.self.phonetodo.model

import kotlinx.serialization.Serializable

const val DIET_GUIDE_VERSION = 1

@Serializable
data class DietRecipe(
    val id: String,
    val name: String,
    val mealTags: List<String> = emptyList(),
    val safety: String = "safe",
    val safePortion: String = "",
    val ingredients: List<String> = emptyList(),
    val seasonings: List<String> = emptyList(),
    val steps: String = "",
    val note: String = "",
    val pinned: Boolean = false,
    val createdAt: Long = 0L,
    val updatedAt: Long = createdAt,
    val deletedAt: Long? = null,
)

@Serializable
data class DietItem(
    val id: String,
    val kind: String = "ingredient", // "ingredient" | "seasoning" | "minefield"
    val name: String,
    val category: String = "",
    val safety: String = "safe", // "safe" | "caution" | "avoid"
    val safeAmount: String = "",
    val reaction: String = "",
    val severity: String = "low", // "high" | "medium" | "low"
    val note: String = "",
    val pinned: Boolean = false,
    val createdAt: Long = 0L,
    val updatedAt: Long = createdAt,
    val deletedAt: Long? = null,
)

@Serializable
data class DietGuideData(
    val version: Int = DIET_GUIDE_VERSION,
    val recipes: List<DietRecipe> = emptyList(),
    val items: List<DietItem> = emptyList(),
) {
    fun activeRecipes(): List<DietRecipe> = recipes
        .filter { it.deletedAt == null }
        .sortedWith(compareByDescending<DietRecipe> { it.pinned }.thenByDescending { it.updatedAt })

    fun activeIngredients(): List<DietItem> = items
        .filter { it.deletedAt == null && it.kind == "ingredient" }
        .sortedWith(compareByDescending<DietItem> { it.pinned }.thenByDescending { it.updatedAt })

    fun activeSeasonings(): List<DietItem> = items
        .filter { it.deletedAt == null && it.kind == "seasoning" }
        .sortedWith(compareByDescending<DietItem> { it.pinned }.thenByDescending { it.updatedAt })

    fun activeMinefields(): List<DietItem> = items
        .filter { it.deletedAt == null && it.kind == "minefield" }
        .sortedWith(
            compareByDescending<DietItem> { it.pinned }
                .thenBy { dietSeverityRank(it.severity) }
                .thenByDescending { it.updatedAt },
        )
}

internal fun dietSeverityRank(severity: String): Int = when (severity) {
    "high" -> 0
    "medium" -> 1
    else -> 2
}

internal fun dietMealTagLabel(tag: String): String = when (tag) {
    "breakfast" -> "早"
    "lunch" -> "午"
    "dinner" -> "晚"
    "snack" -> "加"
    else -> tag
}

internal fun dietSafetyLabel(safety: String): String = when (safety) {
    "safe" -> "安全常吃"
    "caution" -> "限量尝试"
    "avoid" -> "雷区避开"
    else -> safety
}

internal fun dietSeverityLabel(severity: String): String = when (severity) {
    "high" -> "高危红线"
    "medium" -> "中度敏感"
    else -> "轻度注意"
}

internal fun isValidDietId(id: String): Boolean = id.matches(Regex("^[a-zA-Z0-9_-]{1,64}$"))
