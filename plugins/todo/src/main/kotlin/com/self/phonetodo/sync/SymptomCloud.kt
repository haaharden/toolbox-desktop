package com.self.phonetodo.sync

import com.self.phonetodo.data.SymptomRepository
import com.self.phonetodo.model.Symptom
import com.self.phonetodo.model.SymptomData
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.CloudScope
import kotlinx.serialization.json.*

class SymptomCloud(store: () -> SymptomRepository) : CloudScope {
    private val repo by lazy(store)
    override val id = "symptoms"
    override val title = "SIBO 症状"
    override fun describe(data: JsonObject) = "独立记录"
    private fun encode(data: SymptomData) = Json.encodeToJsonElement(data).jsonObject
    private fun decode(data: JsonObject) = Json.decodeFromJsonElement<SymptomData>(data)
    override fun snapshot() = encode(repo.data.value)

    override fun reconcile(
        local: JsonObject, heads: List<JsonObject>, first: Boolean, files: CloudFiles, restore: JsonObject?,
    ): JsonObject {
        val docs = if (restore != null) listOf(restore) else listOf(local) + heads
        val rows = docs.flatMap { decode(it).records }.groupBy { it.id }.values.map { versions ->
            versions.maxWith(compareBy<Symptom>({ it.updatedAt }, { it.deletedAt != null }, { Json.encodeToString(Symptom.serializer(), it) }))
        }
        return encode(SymptomData(1, rows.sortedBy { it.id }))
    }

    override fun apply(before: JsonObject, result: JsonObject, checkActive: () -> Unit): JsonObject {
        val next = decode(result)
        checkActive()
        repo.replace(decode(before), next)
        return result
    }
}
