package com.self.phonetodo.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

fun canonicalJson(element: JsonElement): String = when (element) {
    is JsonObject -> element.entries
        .sortedBy { it.key }
        .joinToString(prefix = "{", postfix = "}", separator = ",") { (k, v) ->
            "${JsonPrimitive(k)}:${canonicalJson(v)}"
        }
    is JsonArray -> element.joinToString(prefix = "[", postfix = "]", separator = ",") { canonicalJson(it) }
    is JsonNull -> "null"
    is JsonPrimitive -> element.toString()
}

fun <T> mergeAllHeads(
    lists: List<List<T>>,
    keyOf: (T) -> String,
    comparator: Comparator<T>,
    deletedAtOf: ((T) -> Long?)? = null,
    retentionMs: Long? = null,
    nowMs: Long? = null,
    normalizeWinner: ((T) -> T)? = null,
    canonicalOf: ((T) -> String)? = null,
): List<T> {
    val byKey = LinkedHashMap<String, MutableList<T>>()
    for (list in lists) {
        for (item in list) {
            byKey.getOrPut(keyOf(item)) { mutableListOf() }.add(item)
        }
    }
    val cutoff = if (retentionMs != null && nowMs != null) nowMs - retentionMs else null
    val merged = ArrayList<T>(byKey.size)
    for (versions in byKey.values) {
        var winner = versions[0]
        for (i in 1 until versions.size) {
            val candidate = versions[i]
            val cmp = comparator.compare(winner, candidate)
            if (cmp < 0 || (cmp == 0 && canonicalOf != null && canonicalOf(winner) < canonicalOf(candidate))) {
                winner = candidate
            }
        }
        val normalized = normalizeWinner?.invoke(winner) ?: winner
        if (cutoff != null && deletedAtOf != null) {
            val deletedAt = deletedAtOf(normalized)
            if (deletedAt != null && deletedAt < cutoff) continue
        }
        merged.add(normalized)
    }
    return merged.sortedBy(keyOf)
}
