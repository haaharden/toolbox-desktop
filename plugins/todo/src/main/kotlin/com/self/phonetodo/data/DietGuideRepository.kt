package com.self.phonetodo.data

import android.content.Context
import com.self.phonetodo.model.DietGuideData
import com.self.phonetodo.model.DietItem
import com.self.phonetodo.model.DietRecipe
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import java.io.File
import java.util.UUID

class DietGuideRepository internal constructor(private val dietDir: File) {
    constructor(context: Context) : this(File(File(context.filesDir, "phone-todo-data"), "diet"))

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        prettyPrint = true
    }

    private val lock = Any()
    private val store = DurableJsonFile(
        File(dietDir.apply { mkdirs() }, "diet-guide.json"),
        json,
        DietGuideData.serializer(),
    )

    private val _data = MutableStateFlow(loadInitial())
    val data: StateFlow<DietGuideData> = _data.asStateFlow()

    @Volatile
    var onDataMutated: ((Boolean) -> Unit)? = null

    private fun loadInitial(): DietGuideData = store.load() ?: DietGuideData()

    internal fun driveReplace(expected: DietGuideData, next: DietGuideData) {
        if (expected == next) return
        synchronized(lock) {
            check(_data.value == expected)
            store.write(next)
            _data.value = next
        }
        onDataMutated?.invoke(false)
    }

    fun saveRecipe(
        id: String? = null,
        name: String,
        mealTags: List<String>,
        safety: String,
        safePortion: String,
        ingredients: List<String>,
        seasonings: List<String>,
        steps: String,
        note: String,
        pinned: Boolean,
        now: Long = System.currentTimeMillis(),
    ): DietRecipe {
        val cleanName = name.trim()
        require(cleanName.isNotEmpty()) { "请填写菜谱名称" }
        val cleanTags = mealTags.filter { it in setOf("breakfast", "lunch", "dinner", "snack") }.distinct()
        val cleanSafety = if (safety == "caution") "caution" else "safe"
        val saved = synchronized(lock) {
            val current = _data.value
            val existing = id?.let { target -> current.recipes.firstOrNull { it.id == target && it.deletedAt == null } }
            val stamp = maxOf(now, (existing?.updatedAt ?: 0L) + 1L)
            val row = DietRecipe(
                id = existing?.id ?: ("rcp_" + UUID.randomUUID().toString().replace("-", "").take(16)),
                name = cleanName,
                mealTags = cleanTags,
                safety = cleanSafety,
                safePortion = safePortion.trim(),
                ingredients = ingredients.map { it.trim() }.filter { it.isNotEmpty() },
                seasonings = seasonings.map { it.trim() }.filter { it.isNotEmpty() },
                steps = steps.replace("\r\n", "\n").trim(),
                note = note.replace("\r\n", "\n").trim(),
                pinned = pinned,
                createdAt = existing?.createdAt ?: stamp,
                updatedAt = stamp,
                deletedAt = null,
            )
            val nextList = if (existing != null) {
                current.recipes.map { if (it.id == existing.id) row else it }
            } else {
                listOf(row) + current.recipes
            }
            val next = current.copy(recipes = nextList)
            store.write(next)
            _data.value = next
            row
        }
        onDataMutated?.invoke(true)
        return saved
    }

    fun deleteRecipe(recipeId: String, now: Long = System.currentTimeMillis()): Boolean {
        val changed = synchronized(lock) {
            val current = _data.value
            val existing = current.recipes.firstOrNull { it.id == recipeId && it.deletedAt == null } ?: return false
            val stamp = maxOf(now, existing.updatedAt + 1L)
            val next = current.copy(
                recipes = current.recipes.map {
                    if (it.id == recipeId) it.copy(updatedAt = stamp, deletedAt = stamp) else it
                },
            )
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }

    fun saveItem(
        id: String? = null,
        kind: String,
        name: String,
        category: String = "",
        safety: String = "safe",
        safeAmount: String = "",
        reaction: String = "",
        severity: String = "low",
        note: String = "",
        pinned: Boolean = false,
        now: Long = System.currentTimeMillis(),
    ): DietItem {
        val cleanName = name.trim()
        require(cleanName.isNotEmpty()) { "请填写名称" }
        val cleanKind = if (kind in setOf("ingredient", "seasoning", "minefield")) kind else "ingredient"
        val cleanSafety = when {
            cleanKind == "minefield" -> "avoid"
            safety in setOf("safe", "caution", "avoid") -> safety
            else -> "safe"
        }
        val cleanSeverity = if (severity in setOf("high", "medium", "low")) severity else if (cleanKind == "minefield") "high" else "low"
        val saved = synchronized(lock) {
            val current = _data.value
            val existing = id?.let { target -> current.items.firstOrNull { it.id == target && it.deletedAt == null } }
            val stamp = maxOf(now, (existing?.updatedAt ?: 0L) + 1L)
            val row = DietItem(
                id = existing?.id ?: ("dit_" + UUID.randomUUID().toString().replace("-", "").take(16)),
                kind = cleanKind,
                name = cleanName,
                category = category.trim(),
                safety = cleanSafety,
                safeAmount = safeAmount.trim(),
                reaction = reaction.replace("\r\n", "\n").trim(),
                severity = cleanSeverity,
                note = note.replace("\r\n", "\n").trim(),
                pinned = pinned,
                createdAt = existing?.createdAt ?: stamp,
                updatedAt = stamp,
                deletedAt = null,
            )
            val nextList = if (existing != null) {
                current.items.map { if (it.id == existing.id) row else it }
            } else {
                listOf(row) + current.items
            }
            val next = current.copy(items = nextList)
            store.write(next)
            _data.value = next
            row
        }
        onDataMutated?.invoke(true)
        return saved
    }

    fun deleteItem(itemId: String, now: Long = System.currentTimeMillis()): Boolean {
        val changed = synchronized(lock) {
            val current = _data.value
            val existing = current.items.firstOrNull { it.id == itemId && it.deletedAt == null } ?: return false
            val stamp = maxOf(now, existing.updatedAt + 1L)
            val next = current.copy(
                items = current.items.map {
                    if (it.id == itemId) it.copy(updatedAt = stamp, deletedAt = stamp) else it
                },
            )
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }
}
