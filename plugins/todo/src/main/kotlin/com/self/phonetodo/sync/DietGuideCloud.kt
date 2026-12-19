package com.self.phonetodo.sync

import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.model.*
import com.self.toolbox.pluginapi.CloudDetail
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.CloudScope
import kotlinx.serialization.json.*

private val dietCodec = Json { encodeDefaults = true; ignoreUnknownKeys = true }

// Json accepts quoted numbers in some configurations. Reject those before publishing a repaired copy.
private fun verifyTypes(input: JsonElement, typed: JsonElement) {
    when (input) {
        is JsonPrimitive -> require(input == typed)
        is JsonArray -> input.forEachIndexed { i, child -> verifyTypes(child, typed.jsonArray[i]) }
        is JsonObject -> input.forEach { (key, child) -> typed.jsonObject[key]?.let { verifyTypes(child, it) } }
    }
}

private inline fun <reified T : DietEntity> chooseRows(
    versions: List<T>,
    crossinline hasExtra: (T) -> Boolean = { true },
    crossinline inherit: (T, T) -> T = { row, _ -> row },
): List<T> {
    val order = compareBy<T>({ it.updatedAt }, { it.deletedAt != null }, { dietCodec.encodeToJsonElement(it).toString() })
    return versions.groupBy { it.id }.toSortedMap().values.map { rows ->
        val winner = rows.maxWith(order)
        if (hasExtra(winner)) winner
        else rows.filter { hasExtra(it) }.maxWithOrNull(order)?.let { inherit(winner, it) } ?: winner
    }
}

private fun mergeDiet(docs: List<DietGuideData>) = DietGuideData(
    recipes = chooseRows(docs.flatMap { it.recipes }, { it.extra != null }) { row, other -> row.copy(extra = other.extra) },
    items = chooseRows(docs.flatMap { it.items }, { it.extra != null }) { row, other -> row.copy(extra = other.extra) },
    notices = chooseRows(docs.flatMap { it.notices }),
    checks = docs.flatMap { it.checks }.groupBy { Triple(it.noticeId, it.dateKey, it.meal) }
        .values.map { it.maxBy(DietCheck::confirmedAt) }.sortedWith(compareBy({ it.noticeId }, { it.dateKey }, { it.meal })),
    manuals = chooseRows(docs.flatMap { it.manuals }),
    noticeOrder = docs.mapNotNull { it.noticeOrder }.maxWithOrNull(
        compareBy({ it.updatedAt }, { dietCodec.encodeToJsonElement(it.ids).toString() }),
    ),
)

private fun DietGuideData.validated(): DietGuideData {
    require(version == DIET_GUIDE_VERSION)
    recipes.forEach { it.checkValid() }
    items.forEach { it.checkValid() }
    notices.forEach { it.checkValid() }
    checks.forEach { it.checkValid() }
    manuals.forEach { it.checkValid() }
    noticeOrder?.let {
        require(it.updatedAt in 0..9_007_199_254_740_991L)
        require(it.ids.all(::isValidDietId) && it.ids.distinct().size == it.ids.size)
    }
    return copy(items = items.map { if (it.kind == "minefield") it.copy(safety = "avoid") else it })
}

internal class DietGuideCloud(store: () -> DietGuideRepository) : CloudScope {
    private val repo by lazy(store)
    override val id = "diet"
    override val title = "饮食手册与雷区"

    private fun encode(doc: DietGuideData): JsonObject {
        val fields = dietCodec.encodeToJsonElement(doc).jsonObject
        return if (doc.noticeOrder == null) JsonObject(fields - "noticeOrder") else fields
    }

    private fun decode(doc: JsonObject): DietGuideData {
        require(doc["version"] == JsonPrimitive(DIET_GUIDE_VERSION))
        val data = dietCodec.decodeFromJsonElement<DietGuideData>(doc)
        verifyTypes(doc, encode(data))
        return data.validated()
    }

    override fun snapshot(): JsonObject = encode(mergeDiet(listOf(repo.replica().validated())))

    override fun details(data: JsonObject): List<CloudDetail> {
        val doc = decode(data)
        val lines = mutableListOf("饮食菜单与雷区指南（供参考与同步可读备份）", "")
        val recipes = doc.activeRecipes()
        if (recipes.isNotEmpty()) {
            lines += "## 菜谱 (${recipes.size})"
            recipes.forEach { r ->
                val tags = r.mealTags.joinToString("/") { dietMealTagLabel(it) }
                lines += "- ${r.name}${if (tags.isNotEmpty()) " [$tags]" else ""}${if (r.safePortion.isNotEmpty()) " · 个人份量: ${r.safePortion}" else ""}"
            }
            lines += ""
        }
        val safeItems = doc.activeIngredients() + doc.activeSeasonings()
        if (safeItems.isNotEmpty()) {
            lines += "## 食材与调料 (${safeItems.size})"
            safeItems.forEach { it ->
                lines += "- ${it.name} · ${dietSafetyLabel(it.tolerance)}${if (it.safeAmount.isNotEmpty()) " · ${it.safeAmount}" else ""}"
            }
            lines += ""
        }
        val minefields = doc.activeMinefields()
        if (minefields.isNotEmpty()) {
            lines += "## 雷区清单 (${minefields.size})"
            minefields.forEach { it ->
                lines += "- [${dietSeverityLabel(it.severity)}] ${it.name}${if (it.reaction.isNotEmpty()) " · ${it.reaction}" else ""}"
            }
        }
        return listOf(CloudDetail(listOf("饮食"), "diet.guide", "饮食菜单与雷区.txt", lines.joinToString("\n")))
    }

    override fun describe(data: JsonObject): String {
        val doc = decode(data)
        val r = doc.activeRecipes().size
        val s = doc.activeIngredients().size + doc.activeSeasonings().size
        val m = doc.activeMinefields().size
        return "$r 道菜谱 · $s 项食材调料 · $m 条雷区"
    }

    override fun reconcile(
        local: JsonObject,
        heads: List<JsonObject>,
        first: Boolean,
        files: CloudFiles,
        restore: JsonObject?,
    ): JsonObject {
        val docs = if (restore != null) listOf(decode(restore)) else listOf(decode(local)) + heads.map(::decode)
        return encode(mergeDiet(docs))
    }

    override fun apply(before: JsonObject, result: JsonObject, checkActive: () -> Unit): JsonObject {
        val current = repo.replica()
        check(before == encode(mergeDiet(listOf(current.validated()))))
        val next = decode(result)
        checkActive()
        repo.driveReplace(current, next)
        return result
    }
}
