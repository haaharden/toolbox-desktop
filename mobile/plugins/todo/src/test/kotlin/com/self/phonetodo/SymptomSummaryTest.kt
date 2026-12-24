package com.self.phonetodo

import com.self.phonetodo.model.SymptomData
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

class SymptomSummaryTest {
    @Serializable
    private data class Fixture(val data: SymptomData, val days: List<Day>)

    @Serializable
    private data class Day(val day: String, val rows: List<Row>)

    @Serializable
    private data class Row(val time: String, val labels: String, val severity: String, val note: String)

    // Native model validation + test-only projection. This does not execute Compose.
    @Test
    fun summaryByLocalDay() {
        val fixture = Json.decodeFromString<Fixture>(File("contract/golden/cases/symptom-summary.json").readText())
        val live = fixture.data.records.filter { it.deletedAt == null }
        assertEquals(4, live.size)
        assertEquals(live.size, fixture.days.sumOf { it.rows.size })
        for ((day, rows) in fixture.days) {
            val actual = live.filter { it.occurredAt.take(10) == day }
                .sortedWith(compareBy({ it.occurredAt.takeLast(5) }, { it.createdAt }))
                .map { symptom ->
                    Row(
                        symptom.occurredAt.takeLast(5),
                        symptom.labels.joinToString("、"),
                        if (symptom.severity.isBlank()) "" else symptom.severity + "度",
                        symptom.note,
                    )
                }
            assertEquals(day, rows, actual)
        }
    }
}
