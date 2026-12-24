package com.self.phonetodo.ui.journal

/** A delayed writer may only acknowledge the revision it actually wrote. */
internal fun flushReflectionDraft(
    drafts: MutableMap<String, String>,
    key: String,
    expected: String? = drafts[key],
    save: (String) -> Unit,
): Boolean {
    if (expected == null || drafts[key] != expected) return true
    try {
        save(expected)
    } catch (_: Exception) {
        return drafts[key] != expected
    }
    if (drafts[key] == expected) drafts.remove(key)
    return true
}

internal data class CheckinDraft(
    val breath: Int?,
    val aerobic: Int?,
    val aerobicText: String,
    val strength: Boolean?,
    val anaerobic: Int? = null,
    val anaerobicText: String = "",
    val exerciseItems: String = "",
)
