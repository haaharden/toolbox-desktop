package com.self.phonetodo.domain

import com.self.phonetodo.model.*
import java.net.URI
import java.time.LocalTime

internal fun DietPart.amountText(): String = listOf(name, amount).filter(String::isNotBlank).joinToString(" ") +
    if (optional) "（可省）" else ""

internal fun DietRecipe.materials(): List<DietPart> {
    val parts = extra?.parts.orEmpty()
    // A legacy ingredient sentence is display text. It never creates a relationship.
    fun legacy(kind: String, lines: List<String>) = if (parts.any { it.kind == kind && !it.substitute }) emptyList()
        else lines.map { DietPart(kind = kind, name = it) }
    return parts + legacy("ingredient", ingredients) + legacy("seasoning", seasonings)
}

internal fun DietRecipe.mealNote(): String = (listOf(name) + materials()
    .filterNot { it.substitute }.map { it.amountText() }).filter(String::isNotBlank).joinToString("\n")

internal fun DietRecipe.matches(query: String): Boolean {
    if (query.isBlank()) return true
    return (listOf(name, safePortion, steps, note) + ingredients + seasonings +
        extra?.run { listOf(number, group, servings, intro, groupNote, tip, replacement) + parts.map { it.amountText() } }.orEmpty())
        .any { it.contains(query.trim(), ignoreCase = true) }
}

internal fun DietItem.matches(query: String) = query.isBlank() ||
    listOf(name, category, safeAmount, note, reaction, extra?.pairing.orEmpty(), extra?.usage.orEmpty())
        .any { it.contains(query.trim(), ignoreCase = true) }

internal class DietLibrary(val guide: DietGuideData) {
    val recipes = guide.activeRecipes()
    val foods = guide.activeIngredients() + guide.activeSeasonings()
    val items = foods.associateBy { it.id }
    private val risks = guide.activeMinefields().map { it.name.trim().lowercase() }.toSet()
    private val avoided = foods.filter { it.safety == "avoid" }.map { it.kind to it.name.trim().lowercase() }.toSet()

    fun itemFor(part: DietPart): DietItem? = items[part.itemId]?.takeIf { it.kind == part.kind }

    fun linked(recipe: DietRecipe, substitute: Boolean = false): Set<String> =
        recipe.extra?.parts.orEmpty().filter { it.substitute == substitute }.mapNotNull { itemFor(it)?.id }.toSet()

    fun risk(item: DietItem): Boolean = item.safety == "avoid" || item.name.trim().lowercase() in risks

    fun warnings(recipe: DietRecipe, substitutes: Boolean = false): List<String> = buildList {
        if (!substitutes && recipe.name.trim().lowercase() in risks) add(recipe.name)
        recipe.materials().filter { it.substitute == substitutes }.forEach { part ->
            val item = itemFor(part)
            val rawName = part.name.trim()
            val name = rawName.lowercase()
            val prefixHit = part.itemId.isEmpty() && (risks + avoided.filter { it.first == part.kind }.map { it.second }).any { bad ->
                name.startsWith(bad) && rawName.drop(bad.length).firstOrNull()?.let { ch ->
                    ch.isWhitespace() || ch.isDigit() || ch == '（' || ch == '('
                } == true
            }
            if (name in risks || (item != null && risk(item)) || (item == null && (part.kind to name) in avoided) || prefixHit) {
                add(item?.name ?: part.name)
            }
        }
    }.distinctBy { it.trim().lowercase() }

    fun availableRecipes(query: String, group: String?, favorites: Boolean, pantry: Set<String>): List<DietRecipe> =
        recipes.filter {
            (!favorites || it.pinned) && (group == null || group == it.extra?.group.orEmpty()) &&
                (pantry.isEmpty() || linked(it).containsAll(pantry)) && it.matches(query)
        }

    fun recommend(filtered: List<DietRecipe>) = filtered.filter { warnings(it).isEmpty() }.randomOrNull()

    fun linkedNotices(recipe: DietRecipe): List<DietNotice> {
        val ids = linked(recipe)
        return guide.activeNotices().filter { it.enabled && (recipe.id in it.recipeIds || it.itemIds.any(ids::contains)) }
    }
}

internal fun mealAt(time: LocalTime): MealType = when (time.hour) {
    in 5..10 -> MealType.BREAKFAST
    in 11..15 -> MealType.LUNCH
    in 16..20 -> MealType.DINNER
    else -> MealType.SNACK
}

private val webPattern = Regex("""https?://[^\s<>"'\x60\]\)）。，、；]+""", RegexOption.IGNORE_CASE)

internal fun manualReferences(markdown: String): List<String> = webPattern.findAll(markdown).map { it.value }
    .filter { raw ->
        runCatching {
            val uri = URI(raw)
            !uri.host.isNullOrBlank() && uri.userInfo == null && uri.scheme.lowercase() in listOf("http", "https") &&
                raw.none { it in '\u202A'..'\u202E' || it in '\u2066'..'\u2069' }
        }.getOrDefault(false)
    }.distinct().toList()
