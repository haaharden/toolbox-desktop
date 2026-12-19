package com.self.phonetodo.data

import android.content.Context
import com.self.phonetodo.model.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.Serializable
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.collectLatest
import java.io.File
import java.util.UUID

@Serializable
internal data class PendingDietDelete(
    val id: String, val kind: String, val name: String, val revision: Long, val expires: Long,
) {
    fun matches(row: DietEntity): Boolean = row.id == id && row.deletedAt == null && row.updatedAt == revision &&
        when (row) {
            is DietItem -> row.kind == kind
            is DietNotice -> kind == "notice"
            else -> false
        }
}

@Serializable
private data class DeleteQueue(val rows: List<PendingDietDelete>)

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

    // Keep the tombstone out of Drive until the undo deadline, including across process death.
    private val queue = DurableJsonFile(File(dietDir, "undo.json"), json, DeleteQueue.serializer())
    private var saved = loadInitial()
    private val pending = MutableStateFlow(queue.load()?.rows.orEmpty())
    internal val undoable = pending.asStateFlow()
    private val _data = MutableStateFlow(visible())
    internal fun replica() = synchronized(lock) { saved }

    private fun visible(): DietGuideData {
        val hidden = pending.value
        if (hidden.isEmpty()) return saved
        return saved.copy(
            items = saved.items.filterNot { row -> hidden.any { it.matches(row) } },
            notices = saved.notices.filterNot { row -> hidden.any { it.matches(row) } },
        )
    }

    private fun setPending(rows: List<PendingDietDelete>) {
        if (rows != pending.value) queue.write(DeleteQueue(rows))
        pending.value = rows
        _data.value = visible()
    }

    private fun accept(next: DietGuideData) {
        // A remote edit or deletion supersedes a pending local gesture.
        val keep = pending.value.filter { entry ->
            next.items.any(entry::matches) || next.notices.any(entry::matches)
        }
        if (keep == pending.value) store.write(next) else store.writePair(next, queue, DeleteQueue(keep))
        saved = next
        pending.value = keep
        _data.value = visible()
    }

    internal fun deferDelete(row: DietEntity, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        val entry = when (row) {
            is DietItem -> {
                require(row.kind != "minefield" && row in data.value.items)
                PendingDietDelete(row.id, row.kind, row.name, row.updatedAt, now + 5_000)
            }
            is DietNotice -> {
                require(row in data.value.notices)
                PendingDietDelete(row.id, "notice", row.text, row.updatedAt, now + 5_000)
            }
            else -> error("只读")
        }
        require(row.deletedAt == null)
        setPending(pending.value + entry)
    }

    internal fun undo(entry: PendingDietDelete, now: Long = System.currentTimeMillis()) = synchronized(lock) {
        if (entry in pending.value && now < entry.expires) setPending(pending.value - entry)
    }

    internal fun expireDeletes(now: Long = System.currentTimeMillis()) = mutate { current ->
        val due = pending.value.filter { it.expires <= now }
        if (due.isEmpty()) return@mutate current to Unit
        fun stamp(row: DietEntity) = due.firstOrNull { it.matches(row) }?.let { maxOf(it.expires, row.updatedAt + 1) }
        val next = current.copy(
            items = current.items.map { row -> stamp(row)?.let { row.copy(updatedAt = it, deletedAt = it) } ?: row },
            notices = current.notices.map { row -> stamp(row)?.let { row.copy(updatedAt = it, deletedAt = it) } ?: row },
        )
        if (next == current) setPending(pending.value - due.toSet())
        next to Unit
    }

    internal suspend fun runDeleteQueue() = pending.collectLatest { rows ->
        val at = rows.minOfOrNull { it.expires } ?: return@collectLatest
        while (currentCoroutineContext().isActive) {
            delay((at - System.currentTimeMillis()).coerceIn(0, 5_000))
            if (runCatching { expireDeletes() }.isSuccess && rows != pending.value) break
            delay(1_000)
        }
    }

    internal fun orderNotices(ids: List<String>, now: Long = System.currentTimeMillis()) = mutate { current ->
        val shown = visible().activeNotices().map { it.id }
        check(ids.size == shown.size && ids.toSet() == shown.toSet())
        if (ids == shown) current to Unit else current.copy(
            noticeOrder = NoticeOrder(ids.toList(), maxOf(now, (current.noticeOrder?.updatedAt ?: 0) + 1)),
        ) to Unit
    }

    val data: StateFlow<DietGuideData> = _data.asStateFlow()

    @Volatile
    var onDataMutated: ((Boolean) -> Unit)? = null

    private fun loadInitial(): DietGuideData = store.load() ?: DietGuideData()

    internal fun driveReplace(expected: DietGuideData, next: DietGuideData) {
        if (expected == next) return
        synchronized(lock) {
            check(saved == expected)
            accept(next)
        }
        onDataMutated?.invoke(false)
    }

    // Editors carry the version they displayed. A sync during editing must not silently undo a deletion.
    private fun <T> mutate(block: (DietGuideData) -> Pair<DietGuideData, T>): T {
        val result = synchronized(lock) {
            val current = saved
            val (next, value) = block(current)
            if (current == next) return value
            accept(next)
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
