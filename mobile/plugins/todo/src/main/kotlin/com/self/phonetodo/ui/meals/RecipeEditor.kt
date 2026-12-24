package com.self.phonetodo.ui.meals

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.amountText
import com.self.phonetodo.model.*
import com.self.phonetodo.ui.components.InfoHintButton

@Composable
internal fun RecipeEditor(ui: DietWorkspace, original: DietRecipe) {
    var row by remember { mutableStateOf(original) }
    var extra by remember { mutableStateOf(original.extra ?: DietRecipeExtra()) }
    var ingredients by remember { mutableStateOf(original.ingredients.joinToString("\n")) }
    var seasonings by remember { mutableStateOf(original.seasonings.joinToString("\n")) }
    val existing = ui.data.recipes.any { it.id == row.id }

    // Preserve imported sentences verbatim. Only regenerate rows derived from manually entered parts.
    fun originalLines(kind: String, input: String, previous: List<String>): List<String> {
        fun lines(parts: List<DietPart>) = parts.filter { !it.substitute && it.kind == kind }.map { it.amountText() }
        if (input == previous.joinToString("\n")) {
            if (previous == lines(original.extra?.parts.orEmpty())) return lines(extra.parts)
            return previous
        }
        return input.lines().filter(String::isNotBlank)
    }
    DietSheet(if (existing) "编辑食谱" else "新增食谱", ui.close,
        enabled = row.name.isNotBlank() && extra.parts.none { it.name.isBlank() },
        save = {
            ui.repo.saveRecipe(row.copy(
                extra = extra,
                ingredients = originalLines("ingredient", ingredients, original.ingredients),
                seasonings = originalLines("seasoning", seasonings, original.seasonings),
            ))
            ui.close()
        }, delete = if (!existing) null else { { ui.repo.delete(original); ui.close() } }) {
        DietField("菜名", row.name) { row = row.copy(name = it) }
        DietField("编号", extra.number) { extra = extra.copy(number = it) }
        DietField("分组", extra.group) { extra = extra.copy(group = it) }
        DietField("份数", extra.servings) { extra = extra.copy(servings = it) }
        DietField("个人份量", row.safePortion) { row = row.copy(safePortion = it) }
        DietStrip {
            MealType.entries.forEach { type ->
                DietPillChip(type.label, type.key in row.mealTags, {
                    row = row.copy(mealTags = row.mealTags.toggle(type.key))
                })
            }
        }
        DietToggle("谨慎", row.safety == "caution") { row = row.copy(safety = if (it) "caution" else "safe") }
        DietToggle("收藏", row.pinned) { row = row.copy(pinned = it) }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            DietHeading("逐项用料")
            InfoHintButton("替换项不计入备料与默认记餐。")
        }
        extra.parts.forEachIndexed { index, part ->
            PartEditor(ui, part, remove = {
                extra = extra.copy(parts = extra.parts.toMutableList().apply { removeAt(index) })
            }) { next ->
                extra = extra.copy(parts = extra.parts.toMutableList().apply { set(index, next) })
            }
        }
        DietStrip {
            DietPillChip("＋ 食材", true, { extra = extra.copy(parts = extra.parts + DietPart()) })
            DietPillChip("＋ 调味料", true, { extra = extra.copy(parts = extra.parts + DietPart(kind = "seasoning")) })
        }
        if (existing || extra.parts.isEmpty()) {
            DietField("原文食材（每行一项）", ingredients, 2) { ingredients = it }
            DietField("原文调味料（每行一项）", seasonings, 2) { seasonings = it }
        }
        DietField("通用说明", extra.intro, 2) { extra = extra.copy(intro = it) }
        DietField("分组说明", extra.groupNote, 2) { extra = extra.copy(groupNote = it) }
        DietField("分步做法", row.steps, 4) { row = row.copy(steps = it) }
        DietField("熟度提示", extra.tip, 2) { extra = extra.copy(tip = it) }
        DietField("替换规则", extra.replacement, 2) { extra = extra.copy(replacement = it) }
        DietField("个人备注", row.note, 2) { row = row.copy(note = it) }
    }
}

@Composable
private fun PartEditor(ui: DietWorkspace, part: DietPart, remove: () -> Unit, change: (DietPart) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    val item = ui.library.itemFor(part)
    val label = if (part.kind == "seasoning") "调味料" else "食材"
    DietPanel {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton({ picking = true }, Modifier.weight(1f)) {
                Text(item?.let { "关联 · ${it.name}" } ?: if (part.itemId.isBlank()) "从${label}库选择" else "原关联已失效，重新选择")
            }
            IconButton(remove) { Icon(Icons.Rounded.Close, "移除用料") }
        }
        DietField("${label}名称", part.name) { change(part.copy(name = it, itemId = "")) }
        DietField("用量与条件", part.amount, 2) { change(part.copy(amount = it)) }
        DietStrip {
            DietPillChip("可省", part.optional, { change(part.copy(optional = !part.optional)) })
            DietPillChip("替换项", part.substitute, { change(part.copy(substitute = !part.substitute)) })
        }
    }
    if (picking) FoodPicker(ui, "选择$label", setOfNotNull(item?.id), part.kind, true, { picking = false }) {
        val next = ui.library.items[it.firstOrNull()]
        change(part.copy(itemId = next?.id.orEmpty(), name = next?.name ?: part.name))
        picking = false
    }
}

internal fun List<String>.toggle(value: String) = if (value in this) this - value else this + value
