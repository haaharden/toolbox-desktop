package com.self.phonetodo.core

/**
 * Full-head LWW merge: groups ALL versions across ALL heads by key first, selects the
 * deterministic winner, and ONLY THEN prunes expired tombstones. Prevents order-dependent
 * tombstone resurrection across out-of-order sync heads.
 */
fun <T> mergeAllHeads(
    lists: List<List<T>>,
    keyOf: (T) -> String,
    comparator: Comparator<T>,
    deletedAtOf: ((T) -> Long?)? = null,
    retentionMs: Long? = null,
    nowMs: Long? = null,
    normalizeWinner: ((T) -> T)? = null,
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
            if (comparator.compare(winner, candidate) < 0) {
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
