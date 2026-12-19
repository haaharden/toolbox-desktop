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
private fun Section(label: String, text: String?) {
    if (!text.isNullOrBlank()) {
        DietHeading(label)
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun ItemDetails(ui: DietWorkspace, item: DietItem) {
    DietSheet(item.name, ui.close, action = "编辑", save = { ui.edit(item, item.kind) }) {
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
    }
}

@Composable
internal fun ItemEditor(ui: DietWorkspace, original: DietItem) {
    var row by remember { mutableStateOf(original) }
    val mine = row.kind == "minefield"
    if (!mine) {
        DietSheet("编辑用量", ui.close, save = {
            ui.repo.saveItem(row.copy(safeAmount = personalAmount(row.safeAmount, original.safeAmount)))
            ui.close()
        }, enabled = row.name.isNotBlank()) {
            DietField("名称", row.name) { row = row.copy(name = it) }
            DietField("单餐安全量", row.safeAmount) { row = row.copy(safeAmount = it) }
        }
        return
    }
    val label = "雷区"
    val groups = MINEFIELD_PRESETS
    val existing = ui.data.items.any { it.id == original.id }
    DietSheet((if (existing) "编辑" else "新增") + label, ui.close,
        enabled = row.name.isNotBlank(), save = { ui.repo.saveItem(row); ui.close() },
        delete = if (!existing) null else { { ui.repo.delete(original); ui.close() } }) {
        DietField("名称", row.name) { row = row.copy(name = it) }
        DietField("分类", row.category) { row = row.copy(category = it) }
        DietStrip {
            groups.forEach { value -> DietPillChip(value, row.category == value, { row = row.copy(category = value) }) }
        }
        DietStrip {
            listOf("high", "medium", "low").forEach { level ->
                DietPillChip(dietSeverityLabel(level), row.severity == level, { row = row.copy(severity = level) })
            }
        }
        DietField("耐受上限", row.safeAmount, 2) { row = row.copy(safeAmount = it) }
        DietField("个人反应", row.reaction, 2) { row = row.copy(reaction = it) }
        DietField("替代方案与备注", row.note, 2) { row = row.copy(note = it) }
        DietToggle("置顶", row.pinned) { row = row.copy(pinned = it) }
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
    }
}

@Composable
internal fun MealTypeChoices(value: MealType, choose: (MealType) -> Unit) {
    DietStrip {
        MealType.entries.forEach { type -> DietPillChip(type.label, value == type, { choose(type) }) }
    }
}
