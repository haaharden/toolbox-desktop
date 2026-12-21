package com.self.phonetodo.model

import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle
import java.util.Locale
import java.util.UUID
import kotlinx.serialization.Serializable

private val STRICT_OCCURRED_AT_FORMAT: DateTimeFormatter =
    DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)

@Serializable
data class Symptom(
    val id: String,
    val occurredAt: String,
    val labels: List<String>,
    val severity: String,
    val note: String,
    val createdAt: Long,
    val updatedAt: Long,
    val deletedAt: Long?,
) {
    fun validate() {
        require(id.matches(Regex("[a-f0-9-]{36}")))
        require(occurredAt.matches(Regex("[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}")))
        require(runCatching { LocalDateTime.parse(occurredAt, STRICT_OCCURRED_AT_FORMAT) }.isSuccess)
        require(labels.isNotEmpty() && labels.all { it.isNotBlank() })
        require(severity in listOf("", "轻", "中", "重"))
        require(createdAt in 1..updatedAt && updatedAt <= 9007199254740991L && (deletedAt == null || deletedAt == updatedAt))
    }

    companion object {
        fun draft(day: String, now: LocalDateTime = LocalDateTime.now()) = Symptom(
            UUID.randomUUID().toString(), day + "T" + now.format(DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)),
            emptyList(), "", "", 0, 0, null,
        )
    }
}

@Serializable
data class SymptomData(val version: Int, val records: List<Symptom>) {
    init {
        require(version == 1 && records.distinctBy { it.id }.size == records.size)
        records.forEach { it.validate() }
    }
}
