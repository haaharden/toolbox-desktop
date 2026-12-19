package com.self.phonetodo.ui.meals

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*

@Composable
internal fun ItemRow(ui: DietWorkspace, item: DietItem) {
    val risk = ui.library.risk(item)
    DietPanel({ ui.item(item.id) }, risk) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                DietHeading(item.name)
                DietHint(listOf(item.category, dietSafetyLabel(item.tolerance)).filter(String::isNotBlank).joinToString(" · "))
            }
            FavoriteButton(item.pinned) { ui.attempt { ui.repo.saveItem(item.copy(pinned = !item.pinned)) } }
        }
        if (risk) DietHint("个人雷区或标记为避免", MaterialTheme.colorScheme.error)
        if (item.safeAmount.isNotBlank()) Text(item.safeAmount, style = MaterialTheme.typography.bodyMedium)
        val summary = item.note.ifBlank { item.extra?.pairing.orEmpty() }
        if (summary.isNotBlank()) Text(summary, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun Section(label: String, text: String?) {
    if (!text.isNullOrBlank()) {
        DietHeading(label)
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun ItemDetails(ui: DietWorkspace, item: DietItem) {
    DietSheet(item.name, ui.close, action = "编辑", save = { ui.edit(item, item.kind) }) {
        DietHint(listOf(item.category, dietSafetyLabel(item.tolerance)).filter(String::isNotBlank).joinToString(" · "))
        if (ui.library.risk(item)) DietHint("个人雷区或标记为避免", MaterialTheme.colorScheme.error)
        Section("参考量", item.safeAmount)
        Section("搭配与条件", item.extra?.pairing)
        Section("用法", item.extra?.usage)
        Section("个人反应", item.reaction)
        Section("个人备注", item.note)
        val using = ui.library.recipes.filter { item.id in ui.library.linked(it) }
        val swaps = ui.library.recipes.filter { item.id in ui.library.linked(it, true) }
        DietHeading("用到它的食谱 · ${using.size}")
        using.forEach { RecipeRow(ui, it) }
        DietHeading("作为替换项 · ${swaps.size}")
        swaps.forEach { RecipeRow(ui, it) }
        val related = ui.data.activeNotices().filter { it.enabled && item.id in it.itemIds }
        if (related.isNotEmpty()) {
            DietHeading("关联注意事项")
            related.forEach { DietHint(it.text) }
        }
    }
}

@Composable
internal fun ItemEditor(ui: DietWorkspace, original: DietItem) {
    var row by remember { mutableStateOf(original) }
    val mine = row.kind == "minefield"
    val extra = row.extra ?: DietItemExtra()
    val label = when (row.kind) {
        "seasoning" -> "调味料"
        "minefield" -> "雷区"
        else -> "食材"
    }
    val groups = when (row.kind) {
        "seasoning" -> SEASONING_PRESETS
        "minefield" -> MINEFIELD_PRESETS
        else -> INGREDIENT_PRESETS
    }
    val existing = ui.data.items.any { it.id == original.id }
    DietSheet((if (existing) "编辑" else "新增") + label, ui.close,
        enabled = row.name.isNotBlank(), save = { ui.repo.saveItem(row); ui.close() },
        delete = if (!existing) null else { { ui.repo.delete(original); ui.close() } }) {
        DietField("名称", row.name) { row = row.copy(name = it) }
        DietField("分类", row.category) { row = row.copy(category = it) }
        DietStrip {
            groups.forEach { value -> DietPillChip(value, row.category == value, { row = row.copy(category = value) }) }
        }
        if (mine) {
            DietStrip {
                listOf("high", "medium", "low").forEach { level ->
                    DietPillChip(dietSeverityLabel(level), row.severity == level, { row = row.copy(severity = level) })
                }
            }
        } else {
            DietHeading("个人耐受")
            DietStrip {
                listOf("pending", "safe", "caution", "avoid").forEach { state ->
                    DietPillChip(dietSafetyLabel(state), row.tolerance == state, {
                        row = row.copy(safety = if (state == "pending") "caution" else state, extra = extra.copy(pending = state == "pending"))
                    })
                }
            }
        }
        DietField(if (mine) "耐受上限" else "参考量（生重、熟重、干重等）", row.safeAmount, 2) { row = row.copy(safeAmount = it) }
        if (!mine) {
            DietField("搭配、组合与可选条件", extra.pairing, 2) { row = row.copy(extra = extra.copy(pairing = it)) }
            DietField("用法", extra.usage, 2) { row = row.copy(extra = extra.copy(usage = it)) }
        }
        DietField("个人反应", row.reaction, 2) { row = row.copy(reaction = it) }
        DietField(if (mine) "替代方案与备注" else "个人备注", row.note, 2) { row = row.copy(note = it) }
        DietToggle(if (mine) "置顶" else "收藏", row.pinned) { row = row.copy(pinned = it) }
    }
}

private fun DietRecipe.summary() = listOf(extra?.number.orEmpty(), extra?.group.orEmpty(), extra?.servings.orEmpty(),
    mealTags.joinToString("/") { dietMealTagLabel(it) }, if (safety == "caution") "谨慎" else "")
    .filter(String::isNotBlank).joinToString(" · ")

@Composable
internal fun RecipeRow(ui: DietWorkspace, recipe: DietRecipe) {
    val warnings = ui.library.warnings(recipe)
    DietPanel({ ui.recipe(recipe.id) }, warnings.isNotEmpty()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                DietHeading(recipe.name)
                DietHint(recipe.summary())
            }
            FavoriteButton(recipe.pinned) { ui.attempt { ui.repo.saveRecipe(recipe.copy(pinned = !recipe.pinned)) } }
        }
        if (warnings.isNotEmpty()) RiskLine(warnings)
        Text(recipe.materials().filterNot { it.substitute }.joinToString("、") { it.amountText() },
            style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun RiskLine(names: List<String>, swap: Boolean = false) {
    if (names.isNotEmpty()) Text((if (swap) "替换项" else "用料") + "涉及个人雷区或避免项 · " + names.joinToString("、"),
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
}

@Composable
internal fun RecipeDetails(ui: DietWorkspace, recipe: DietRecipe) {
    val parts = remember(recipe) { recipe.materials() }
    val materials = parts.filterNot { it.substitute }
    val swaps = parts.filter { it.substitute }
    var checked by rememberSaveable(recipe.id, recipe.updatedAt) { mutableStateOf(listOf<Int>()) }
    var type by rememberSaveable { mutableStateOf(mealAt(ui.now.toLocalTime())) }
    DietSheet(recipe.name, ui.close, action = "编辑", save = { ui.editRecipe(recipe) }) {
        DietHint(recipe.summary())
        RiskLine(ui.library.warnings(recipe))
        Section("个人份量", recipe.safePortion)
        MealTypeChoices(type) { type = it }
        NoticePrompt(ui, DietContext("recipe", type, recipe.id, ui.library.linked(recipe)))
        Button({ ui.open("record:${recipe.id}:${type.key}") }, Modifier.fillMaxWidth()) { Text("记录这一餐") }
        Section("通用说明", recipe.extra?.intro)
        Section("分组说明", recipe.extra?.groupNote)
        if (materials.isNotEmpty()) {
            DietHeading("备料 · ${checked.size}/${materials.size}")
            materials.forEachIndexed { index, part ->
                val item = ui.library.itemFor(part)
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Checkbox(index in checked, { checked = if (it) checked + index else checked - index })
                    Column(Modifier.weight(1f).then(if (item == null) Modifier else Modifier.clickable { ui.item(item.id) })) {
                        Text(part.amountText())
                        DietHint((if (part.kind == "seasoning") "调味料" else "食材") +
                            if (item == null) "" else " · 查看${item.name}")
                    }
                }
            }
        }
        Section("分步做法", recipe.steps)
        Section("熟度提示", recipe.extra?.tip)
        Section("替换规则", recipe.extra?.replacement)
        if (swaps.isNotEmpty()) {
            DietHeading("可替换用料")
            RiskLine(ui.library.warnings(recipe, true), true)
            swaps.forEach { part ->
                val item = ui.library.itemFor(part)
                if (item == null) Text(part.amountText())
                else TextButton({ ui.item(item.id) }) { Text(part.amountText() + " ›") }
            }
        }
        if (recipe.extra?.parts?.isNotEmpty() == true) {
            Section("原文食材", recipe.ingredients.joinToString("\n"))
            Section("原文调味料", recipe.seasonings.joinToString("\n"))
        }
        Section("个人备注", recipe.note)
        val linked = ui.library.linkedNotices(recipe)
        if (linked.isNotEmpty()) {
            var showRelated by remember { mutableStateOf(false) }
            TextButton({ showRelated = !showRelated }) {
                Text(if (showRelated) "收起关联注意事项" else "查看关联注意事项 · ${linked.size}")
            }
            if (showRelated) linked.forEach { row -> DietHint(row.text) }
        }
    }
}

@Composable
internal fun MealTypeChoices(value: MealType, choose: (MealType) -> Unit) {
    DietStrip {
        MealType.entries.forEach { type -> DietPillChip(type.label, value == type, { choose(type) }) }
    }
}
