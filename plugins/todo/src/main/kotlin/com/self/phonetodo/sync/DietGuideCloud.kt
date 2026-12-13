package com.self.phonetodo.sync

import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.model.DIET_GUIDE_VERSION
import com.self.phonetodo.model.DietGuideData
import com.self.phonetodo.model.DietItem
import com.self.phonetodo.model.DietRecipe
import com.self.phonetodo.model.dietMealTagLabel
import com.self.phonetodo.model.dietSafetyLabel
import com.self.phonetodo.model.dietSeverityLabel
import com.self.phonetodo.model.isValidDietId
import com.self.toolbox.pluginapi.CloudDetail
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.CloudScope
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

private val dietCodec = Json { encodeDefaults = true; ignoreUnknownKeys = true }

private fun DietRecipe.validated(): DietRecipe {
    require(isValidDietId(id))
    return copy(
        name = name.trim(),
        mealTags = mealTags.filter { it in setOf("breakfast", "lunch", "dinner", "snack") }.distinct(),
        safety = if (safety == "caution") "caution" else "safe",
        safePortion = safePortion.trim(),
        ingredients = ingredients.map { it.trim() }.filter { it.isNotEmpty() },
        seasonings = seasonings.map { it.trim() }.filter { it.isNotEmpty() },
        steps = steps.replace("\r\n", "\n").trim(),
        note = note.replace("\r\n", "\n").trim(),
    )
}

private fun DietItem.validated(): DietItem {
    require(isValidDietId(id))
    val cleanKind = if (kind in setOf("ingredient", "seasoning", "minefield")) kind else "ingredient"
    val cleanSafety = when {
        cleanKind == "minefield" -> "avoid"
        safety in setOf("safe", "caution", "avoid") -> safety
        else -> "safe"
    }
    val cleanSeverity = if (severity in setOf("high", "medium", "low")) severity else if (cleanKind == "minefield") "high" else "low"
    return copy(
        kind = cleanKind,
        name = name.trim(),
        category = category.trim(),
        safety = cleanSafety,
        safeAmount = safeAmount.trim(),
        reaction = reaction.replace("\r\n", "\n").trim(),
        severity = cleanSeverity,
        note = note.replace("\r\n", "\n").trim(),
    )
}

internal class DietGuideCloud(store: () -> DietGuideRepository) : CloudScope {
    private val repo by lazy(store)
    override val id = "diet"
    override val title = "饮食菜单与雷区"

    private fun encode(doc: DietGuideData): JsonObject = buildJsonObject {
        put("version", DIET_GUIDE_VERSION)
        put("recipes", dietCodec.encodeToJsonElement(doc.recipes.map { it.validated() }.sortedBy { it.id }))
        put("items", dietCodec.encodeToJsonElement(doc.items.map { it.validated() }.sortedBy { it.id }))
    }

    private fun decode(doc: JsonObject): DietGuideData {
        require(doc.getValue("version").jsonPrimitive.int == DIET_GUIDE_VERSION)
        val recipes: List<DietRecipe> = doc["recipes"]?.let { dietCodec.decodeFromJsonElement(it) } ?: emptyList()
        val items: List<DietItem> = doc["items"]?.let { dietCodec.decodeFromJsonElement(it) } ?: emptyList()
        return DietGuideData(
            version = DIET_GUIDE_VERSION,
            recipes = recipes.map { it.validated() }.sortedBy { it.id },
            items = items.map { it.validated() }.sortedBy { it.id },
        )
    }

    override fun snapshot(): JsonObject = encode(repo.data.value)

    override fun details(data: JsonObject): List<CloudDetail> {
        val doc = decode(data)
        val lines = mutableListOf("饮食菜单与雷区指南（供参考与同步可读备份）", "")
        val recipes = doc.activeRecipes()
        if (recipes.isNotEmpty()) {
            lines += "## 菜谱 (${recipes.size})"
            recipes.forEach { r ->
                val tags = r.mealTags.joinToString("/") { dietMealTagLabel(it) }
                lines += "- ${r.name}${if (tags.isNotEmpty()) " [$tags]" else ""}${if (r.safePortion.isNotEmpty()) " · 安全量: ${r.safePortion}" else ""}"
            }
            lines += ""
        }
        val safeItems = doc.activeIngredients() + doc.activeSeasonings()
        if (safeItems.isNotEmpty()) {
            lines += "## 食材与调料 (${safeItems.size})"
            safeItems.forEach { it ->
                lines += "- ${it.name} · ${dietSafetyLabel(it.safety)}${if (it.safeAmount.isNotEmpty()) " · ${it.safeAmount}" else ""}"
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
        val mergedRecipes = docs.flatMap { it.recipes }.groupBy { it.id }.values.map { versions ->
            versions.maxWith(
                compareBy<DietRecipe>(
                    { it.updatedAt },
                    { it.deletedAt != null },
                    { dietCodec.encodeToString(DietRecipe.serializer(), it) },
                ),
            )
        }
        val mergedItems = docs.flatMap { it.items }.groupBy { it.id }.values.map { versions ->
            versions.maxWith(
                compareBy<DietItem>(
                    { it.updatedAt },
                    { it.deletedAt != null },
                    { dietCodec.encodeToString(DietItem.serializer(), it) },
                ),
            )
        }
        return encode(DietGuideData(DIET_GUIDE_VERSION, mergedRecipes, mergedItems))
    }

    override fun apply(before: JsonObject, result: JsonObject, checkActive: () -> Unit): JsonObject {
        val current = repo.data.value
        check(before == encode(current))
        val next = decode(result)
        checkActive()
        repo.driveReplace(current, next)
        return result
    }
}
