package com.self.phonetodo.data

import android.content.Context
import com.self.phonetodo.model.*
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

    // Editors carry the version they displayed. A sync during editing must not silently undo a deletion.
    private fun <T> mutate(block: (DietGuideData) -> Pair<DietGuideData, T>): T {
        val result = synchronized(lock) {
            val current = _data.value
            val (next, value) = block(current)
            if (current == next) return value
            store.write(next)
            _data.value = next
            value
        }
        onDataMutated?.invoke(true)
        return result
    }

    private fun <T : DietEntity> List<T>.upsert(
        draft: T, now: Long, stamp: (created: Long, updated: Long) -> T,
    ): Pair<List<T>, T> {
        val old = firstOrNull { it.id == draft.id }
        check(old?.deletedAt == null && (old?.updatedAt ?: 0) == draft.updatedAt && draft.deletedAt == null)
        val updated = maxOf(now, draft.updatedAt + 1)
        val row = stamp(old?.createdAt ?: updated, updated)
        row.checkValid()
        return (if (old == null) this + row else map { if (it.id == row.id) row else it }) to row
    }

    fun saveRecipe(draft: DietRecipe, now: Long = System.currentTimeMillis()): DietRecipe = mutate { data ->
        require(draft.name.isNotBlank())
        val (rows, saved) = data.recipes.upsert(draft, now) { created, updated ->
            draft.copy(name = draft.name.trim(), createdAt = created, updatedAt = updated)
        }
        data.copy(recipes = rows) to saved
    }

    fun saveItem(draft: DietItem, now: Long = System.currentTimeMillis()): DietItem = mutate { data ->
        require(draft.name.isNotBlank())
        val (rows, saved) = data.items.upsert(draft, now) { created, updated ->
            draft.copy(name = draft.name.trim(), safety = if (draft.kind == "minefield") "avoid" else draft.safety,
                createdAt = created, updatedAt = updated)
        }
        data.copy(items = rows) to saved
    }

    fun saveNotice(draft: DietNotice, now: Long = System.currentTimeMillis()): DietNotice = mutate { data ->
        val (rows, saved) = data.notices.upsert(draft, now) { created, updated ->
            draft.copy(text = draft.text.trim(), createdAt = created, updatedAt = updated)
        }
        data.copy(notices = rows) to saved
    }

    fun delete(target: DietEntity, now: Long = System.currentTimeMillis()) = mutate { data ->
        val stamp = maxOf(now, target.updatedAt + 1)
        val next = when (target) {
            is DietItem -> {
                check(target in data.items)
                data.copy(items = data.items.map { if (it == target) it.copy(deletedAt = stamp, updatedAt = stamp) else it })
            }
            is DietRecipe -> {
                check(target in data.recipes)
                data.copy(recipes = data.recipes.map { if (it == target) it.copy(deletedAt = stamp, updatedAt = stamp) else it })
            }
            is DietNotice -> {
                check(target in data.notices)
                data.copy(notices = data.notices.map { if (it == target) it.copy(deletedAt = stamp, updatedAt = stamp) else it })
            }
            else -> error("只读")
        }
        next to Unit
    }

    fun confirm(notice: DietNotice, dateKey: String, type: MealType, now: Long = System.currentTimeMillis()) = mutate { data ->
        check(notice in data.notices && notice.enabled && notice.deletedAt == null)
        require(notice.frequency != "selected" || type.key in notice.mealTags)
        val row = DietCheck(notice.id, dateKey, notice.checkMeal(type), now)
        row.checkValid()
        if (data.isConfirmed(notice, dateKey, type)) data to false
        else data.copy(checks = data.checks + row) to true
    }
}

internal fun newDietId(prefix: String) = prefix + "_" + UUID.randomUUID().toString().replace("-", "")
