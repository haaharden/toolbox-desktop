package com.self.phonetodo.sync

import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.model.*
import com.self.toolbox.pluginapi.CloudDetail
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.CloudScope
import kotlinx.serialization.json.*

private val dietCodec = Json { encodeDefaults = true; ignoreUnknownKeys = true }

// Reject quoted numbers and non-integral floats while accepting integral numbers like 100.0 identically to JS.
private fun verifyTypes(input: JsonElement, typed: JsonElement) {
    if (input is JsonNull) {
        require(typed is JsonNull)
        return
    }
    when (input) {
        is JsonPrimitive -> {
            require(typed is JsonPrimitive && typed !is JsonNull)
            require(input.isString == typed.isString)
            if (input.isString) require(input.content == typed.content)
            else if (input.booleanOrNull != null) require(input.booleanOrNull == typed.booleanOrNull)
            else {
                val a = input.doubleOrNull
                val b = typed.doubleOrNull
                require(a != null && b != null && a == b)
            }
        }
        is JsonArray -> input.forEachIndexed { i, child -> verifyTypes(child, typed.jsonArray[i]) }
        is JsonObject -> input.forEach { (key, child) -> typed.jsonObject[key]?.let { verifyTypes(child, it) } }
    }
}

private fun String.normLine(): String = replace("\r\n", "\n").replace("\r", "\n").trim()

private fun DietGuideData.normalized(): DietGuideData = copy(
    recipes = recipes.map { r ->
        r.copy(
            name = r.name.trim(),
            mealTags = r.mealTags.distinct(),
            safePortion = r.safePortion.trim(),
            ingredients = r.ingredients.map(String::trim).filter(String::isNotEmpty),
            seasonings = r.seasonings.map(String::trim).filter(String::isNotEmpty),
            steps = r.steps.normLine(),
            note = r.note.normLine(),
        )
    },
    items = items.map { it ->
        it.copy(
            name = it.name.trim(),
            category = it.category.trim(),
            safety = if (it.kind == "minefield") "avoid" else it.safety,
            safeAmount = it.safeAmount.trim(),
            reaction = it.reaction.normLine(),
            note = it.note.normLine(),
        )
    },
)

private inline fun <reified T : DietEntity> chooseRows(
    versions: List<T>,
    crossinline hasExtra: (T) -> Boolean = { true },
    crossinline inherit: (T, T) -> T = { row, _ -> row },
): List<T> {
    val order = compareBy<T>(
        { it.updatedAt },
        { it.deletedAt != null },
        { dietCodec.encodeToJsonElement(it).toString() },
    )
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
    val clean = normalized()
    clean.recipes.forEach { it.checkValid() }
    clean.items.forEach { it.checkValid() }
    clean.notices.forEach { it.checkValid() }
    clean.checks.forEach { it.checkValid() }
    clean.manuals.forEach { it.checkValid() }
    clean.noticeOrder?.let {
        require(it.updatedAt in 0..9_007_199_254_740_991L)
        require(it.ids.all(::isValidDietId) && it.ids.distinct().size == it.ids.size)
    }
    return clean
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
        val clean = data.validated()
        verifyTypes(doc, encode(data))
        return clean
    }

    override fun snapshot(): JsonObject = encode(mergeDiet(listOf(repo.replica().validated())))

    override fun details(data: JsonObject): List<CloudDetail> {
        val doc = decode(data)
        val recipes = doc.activeRecipes()
        val ingredients = doc.activeIngredients()
        val seasonings = doc.activeSeasonings()
        val minefields = doc.activeMinefields()
        val lines = mutableListOf("饮食菜单与雷区指南（供参考与同步可读备份）", "")
        if (recipes.isNotEmpty()) {
            lines += "## 菜谱 (${recipes.size})"
            recipes.forEach { r ->
                val tags = r.mealTags.joinToString("/") { dietMealTagLabel(it) }
                lines += "- ${r.name}${if (tags.isNotEmpty()) " [$tags]" else ""}${if (r.safePortion.isNotEmpty()) " · 参考量: ${r.safePortion}" else ""}${if (r.safety == "caution") " (限量)" else ""}"
                if (r.ingredients.isNotEmpty()) lines += "  食材: ${r.ingredients.joinToString("、")}"
                if (r.seasonings.isNotEmpty()) lines += "  调料: ${r.seasonings.joinToString("、")}"
                if (r.steps.isNotEmpty()) lines += "  做法: ${r.steps.replace(Regex("\n+"), " / ")}"
                if (r.note.isNotEmpty()) lines += "  备注: ${r.note.replace(Regex("\n+"), " / ")}"
            }
            lines += ""
        }
        if (ingredients.isNotEmpty()) {
            lines += "## 食材库 (${ingredients.size})"
            ingredients.forEach { it ->
                lines += "- ${it.name}${if (it.category.isNotEmpty()) " [${it.category}]" else ""} · ${dietSafetyLabel(it.tolerance)}${if (it.safeAmount.isNotEmpty()) " · 参考量: ${it.safeAmount}" else ""}${if (it.note.isNotEmpty()) " · ${it.note}" else ""}"
            }
            lines += ""
        }
        if (seasonings.isNotEmpty()) {
            lines += "## 调料库 (${seasonings.size})"
            seasonings.forEach { it ->
                lines += "- ${it.name}${if (it.category.isNotEmpty()) " [${it.category}]" else ""} · ${dietSafetyLabel(it.tolerance)}${if (it.safeAmount.isNotEmpty()) " · 参考量: ${it.safeAmount}" else ""}${if (it.note.isNotEmpty()) " · ${it.note}" else ""}"
            }
            lines += ""
        }
        if (minefields.isNotEmpty()) {
            lines += "## 雷区清单 (${minefields.size})"
            minefields.forEach { it ->
                lines += "- [${dietSeverityLabel(it.severity)}] ${it.name}${if (it.category.isNotEmpty()) " (${it.category})" else ""}${if (it.reaction.isNotEmpty()) " · 反应: ${it.reaction}" else ""}${if (it.note.isNotEmpty()) " · 替代/备注: ${it.note}" else ""}"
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
