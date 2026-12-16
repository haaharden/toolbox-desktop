package com.self.phonetodo.data

import com.self.phonetodo.model.Symptom
import com.self.phonetodo.model.SymptomData
import java.io.File
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json

class SymptomRepository(private val directory: File) {
    private val store = DurableJsonFile(File(directory.apply { mkdirs() }, "symptoms.json"), Json, SymptomData.serializer())
    private val current = MutableStateFlow(store.load() ?: SymptomData(1, emptyList()))
    val data = current.asStateFlow()
    var edited: () -> Unit = {}

    @Synchronized
    fun replace(before: SymptomData, next: SymptomData) {
        check(before == current.value)
        if (before == next) return
        store.write(next)
        current.value = next
    }

    fun edit(draft: Symptom, remove: Boolean = false, now: Long = System.currentTimeMillis()): Symptom {
        val before = current.value
        val old = before.records.find { it.id == draft.id }
        check(old?.deletedAt == null && draft.updatedAt == (old?.updatedAt ?: 0L) && (!remove || old != null))
        val stamp = maxOf(now, draft.updatedAt + 1)
        val row = (if (remove) requireNotNull(old) else draft).copy(
            createdAt = old?.createdAt ?: stamp, updatedAt = stamp, deletedAt = stamp.takeIf { remove },
        )
        replace(before, SymptomData(1, (before.records.filterNot { it.id == row.id } + row).sortedBy { it.id }))
        edited()
        return row
    }
}
