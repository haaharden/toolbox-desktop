package com.self.phonetodo.domain

import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

private val syncJson = Json { encodeDefaults = true }

private fun JsonElement.withSortedKeys(): JsonElement = when (this) {
    is JsonObject -> JsonObject(toSortedMap().mapValues { it.value.withSortedKeys() })
    is JsonArray -> JsonArray(map { it.withSortedKeys() })
    else -> this
}

internal fun <T> compareSyncPayload(a: T, b: T, serializer: KSerializer<T>): Int =
    syncJson.encodeToJsonElement(serializer, a).withSortedKeys().toString().compareTo(
        syncJson.encodeToJsonElement(serializer, b).withSortedKeys().toString(),
    )

internal fun <T> syncRecordOrder(
    serializer: KSerializer<T>,
    deletedAt: (T) -> Long?,
    effectiveTs: (T) -> Long,
): Comparator<T> = compareBy(effectiveTs)
    .thenBy { deletedAt(it) != null }
    .thenComparator { a, b -> compareSyncPayload(a, b, serializer) }

// Legacy pairs still use record LWW. A metadata-only write preserves the previous text clock.
internal fun <T> List<T>.mergeText(
    winner: T,
    content: (T) -> String,
    contentAt: (T) -> Long?,
    updatedAt: (T) -> Long,
    apply: (String, Long?) -> T,
): T {
    if (none { contentAt(it) != null }) return winner
    fun stamp(item: T) = contentAt(item) ?: updatedAt(item)
    val latest = maxWith(compareBy<T> { stamp(it) }.thenBy { kotlinx.serialization.json.JsonPrimitive(content(it)).toString() })
    return apply(content(latest), stamp(latest).takeUnless { it == updatedAt(winner) })
}

internal fun <T> mergeSyncRecords(
    local: List<T>,
    remote: List<T>,
    id: (T) -> String,
    deletedAt: (T) -> Long?,
    cutoff: Long,
    order: Comparator<T>,
): List<T> {
    val byId = mutableMapOf<String, T>()
    for (item in local.asSequence() + remote.asSequence()) {
        val key = id(item)
        val previous = byId[key]
        if (previous == null || order.compare(item, previous) > 0) byId[key] = item
    }
    return byId.values.filter { (deletedAt(it) ?: Long.MAX_VALUE) >= cutoff }
}
