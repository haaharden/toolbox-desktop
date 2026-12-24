package com.self.phonetodo.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest

private const val MAX_SAFE_JSON_INTEGER = 9_007_199_254_740_991L
private val ENTITY_ID_REGEX = Regex("""^[a-zA-Z0-9_-]{1,64}$""")
private val ENTITY_KIND_REGEX = Regex("""^[a-z][a-z0-9_]{0,31}$""")
private val WHITESPACE_REGEX = Regex("""\s+""")

fun isSafeJsonInteger(value: Long): Boolean = value in -MAX_SAFE_JSON_INTEGER..MAX_SAFE_JSON_INTEGER
fun isValidEntityId(id: String): Boolean = ENTITY_ID_REGEX.matches(id)
fun isValidEntityKind(kind: String): Boolean = ENTITY_KIND_REGEX.matches(kind)

@Serializable
data class EntityLink(
    val id: String,
    val fromKind: String,
    val fromId: String,
    val toKind: String,
    val toId: String,
    val rel: String,
    val note: String = "",
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
    val deletedAt: Long? = null,
    val ext: JsonObject = JsonObject(emptyMap()),
) {
    fun validated(): EntityLink {
        require(isValidEntityId(id)) { "Invalid link id: $id" }
        require(isValidEntityKind(fromKind)) { "Invalid link fromKind: $fromKind" }
        require(isValidEntityId(fromId)) { "Invalid link fromId: $fromId" }
        require(isValidEntityKind(toKind)) { "Invalid link toKind: $toKind" }
        require(isValidEntityId(toId)) { "Invalid link toId: $toId" }
        require(isValidEntityKind(rel)) { "Invalid link rel: $rel" }
        require(isSafeJsonInteger(createdAt) && isSafeJsonInteger(updatedAt)) { "Invalid link timestamps" }
        require(deletedAt == null || isSafeJsonInteger(deletedAt)) { "Invalid link deletedAt" }
        return copy(note = note.replace("\r\n", "\n").replace("\r", "\n").trim())
    }
}

fun normalizeNoteForDigest(note: String): String =
    note.replace("\r\n", "\n").replace("\r", "\n").trim().replace(WHITESPACE_REGEX, " ")

fun computeMealInputDigest(photoHash: String?, note: String): String {
    val hashPart = photoHash?.trim()?.lowercase().orEmpty()
    val notePart = normalizeNoteForDigest(note)
    val bytes = MessageDigest.getInstance("SHA-256")
        .digest("$hashPart\n$notePart".toByteArray(Charsets.UTF_8))
    return bytes.joinToString("") { "%02x".format(it) }
}
