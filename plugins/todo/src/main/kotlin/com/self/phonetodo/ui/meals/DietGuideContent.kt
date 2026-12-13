package com.self.phonetodo.ui.meals

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.*
import com.self.phonetodo.ui.components.EditorSheetContainer
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

private val MEAL_TAG_KEYS = listOf("breakfast", "lunch", "dinner", "snack")
private val INGREDIENT_PRESETS = listOf("主食", "蛋白", "蔬菜", "水果", "饮品")
private val SEASONING_PRESETS = listOf("油类", "基础咸鲜", "香料/葱姜", "酱汁")
private val MINEFIELD_PRESETS = listOf("高硫", "高FODMAP", "辛辣刺激", "重油重盐", "发酵/酱料", "乳糖/麸质", "习惯")

internal fun buildCopyableDietMenu(guide: DietGuideData): String {
    val lines = mutableListOf("【安全饮食菜单与忌口清单】")
    val recipes = guide.activeRecipes()
    if (recipes.isNotEmpty()) {
        lines += ""
        lines += "一、推荐菜谱"
        recipes.forEach { r ->
            val tags = r.mealTags.joinToString("/") { dietMealTagLabel(it) }
            val head = buildList {
                add("• ${r.name}${if (tags.isNotEmpty()) "（$tags）" else ""}")
                if (r.safePortion.isNotEmpty()) add("安全量：${r.safePortion}")
                if (r.safety == "caution") add("[限量]")
            }.joinToString(" · ")
            lines += head
            if (r.ingredients.isNotEmpty()) lines += "  食材：${r.ingredients.joinToString("、")}"
            if (r.seasonings.isNotEmpty()) lines += "  调料：${r.seasonings.joinToString("、")}"
            if (r.steps.isNotEmpty()) lines += "  做法：${r.steps.replace(Regex("\n+"), "；")}"
            if (r.note.isNotEmpty()) lines += "  注意：${r.note.replace(Regex("\n+"), "；")}"
        }
    }
    val ingredients = guide.activeIngredients()
    if (ingredients.isNotEmpty()) {
        lines += ""
        lines += "二、安全食材参考"
        ingredients.forEach { it ->
            lines += "• ${it.name}${if (it.safeAmount.isNotEmpty()) "（安全量：${it.safeAmount}）" else ""}${if (it.safety == "caution") " [限量]" else ""}${if (it.note.isNotEmpty()) " - ${it.note}" else ""}"
        }
    }
    val seasonings = guide.activeSeasonings()
    if (seasonings.isNotEmpty()) {
        lines += ""
        lines += "三、可用调料"
        seasonings.forEach { it ->
            lines += "• ${it.name}${if (it.safeAmount.isNotEmpty()) "（安全量：${it.safeAmount}）" else ""}${if (it.safety == "caution") " [限量]" else ""}${if (it.note.isNotEmpty()) " - ${it.note}" else ""}"
        }
    }
    val minefields = guide.activeMinefields()
    if (minefields.isNotEmpty()) {
        lines += ""
        lines += "四、雷区忌口（务必避开）"
        minefields.forEach { it ->
            lines += "• [${dietSeverityLabel(it.severity)}] ${it.name}${if (it.reaction.isNotEmpty()) "：${it.reaction}" else ""}${if (it.note.isNotEmpty()) "（${it.note}）" else ""}"
        }
    }
    return lines.joinToString("\n")
}

@Composable
private fun DietPillChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    accent: Color? = null,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val tint = accent ?: studio.terracotta
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = if (selected) tint.copy(alpha = if (studio.isDark) 0.22f else 0.13f) else studio.surfaceSubtle,
        border = BorderStroke(
            width = if (selected) 1.dp else 0.5.dp,
            color = if (selected) tint.copy(alpha = 0.55f) else colors.outlineVariant,
        ),
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            color = if (selected) tint else colors.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
        )
    }
}

internal fun LazyListScope.dietMenuLibraryItems(
    guide: DietGuideData,
    section: String,
    onSectionChange: (String) -> Unit,
    query: String,
    onQueryChange: (String) -> Unit,
    onCopyMenu: () -> Unit,
    onOpenRecipeEditor: (DietRecipe?) -> Unit,
    onOpenItemEditor: (DietItem?, String) -> Unit,
) {
    val q = query.trim().lowercase()
    val recipes = guide.activeRecipes().filter { r ->
        q.isEmpty() || listOf(r.name, r.safePortion, r.steps, r.note, r.ingredients.joinToString(" "), r.seasonings.joinToString(" "))
            .joinToString(" ").lowercase().contains(q)
    }
    val ingredients = guide.activeIngredients().filter { it ->
        q.isEmpty() || listOf(it.name, it.category, it.safeAmount, it.note, it.reaction)
            .joinToString(" ").lowercase().contains(q)
    }
    val seasonings = guide.activeSeasonings().filter { it ->
        q.isEmpty() || listOf(it.name, it.category, it.safeAmount, it.note, it.reaction)
            .joinToString(" ").lowercase().contains(q)
    }

    item(key = "diet_menu_toolbar") {
        val colors = MaterialTheme.colorScheme
        val studio = MaterialTheme.studioColors
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = colors.surface,
            border = BorderStroke(0.5.dp, colors.outlineVariant),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    DietPillChip("全部 ${recipes.size + ingredients.size + seasonings.size}", section == "all", { onSectionChange("all") })
                    DietPillChip("菜谱 ${recipes.size}", section == "recipe", { onSectionChange("recipe") })
                    DietPillChip("食材 ${ingredients.size}", section == "ingredient", { onSectionChange("ingredient") })
                    DietPillChip("调料 ${seasonings.size}", section == "seasoning", { onSectionChange("seasoning") })
                }

                OutlinedTextField(
                    value = query,
                    onValueChange = onQueryChange,
                    singleLine = true,
                    placeholder = { Text("搜索菜谱、食材、调料、安全量…", style = MaterialTheme.typography.bodySmall) },
                    leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
                    trailingIcon = if (query.isNotEmpty()) {
                        { IconButton(onClick = { onQueryChange("") }) { Icon(Icons.Rounded.Close, contentDescription = "清除", modifier = Modifier.size(16.dp)) } }
                    } else null,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    DietPillChip("+ 菜谱", true, { onOpenRecipeEditor(null) }, accent = studio.terracotta)
                    DietPillChip("+ 食材/调料", false, { onOpenItemEditor(null, if (section == "seasoning") "seasoning" else "ingredient") })
                    Spacer(Modifier.weight(1f))
                    DietPillChip("复制菜单", false, onCopyMenu)
                }
            }
        }
    }

    if (section == "all" || section == "recipe") {
        item(key = "diet_recipes_header") {
            DietSectionHeader(
                title = "安全菜谱",
                count = recipes.size,
                actionLabel = "+ 菜谱",
                onAction = { onOpenRecipeEditor(null) },
            )
        }
        if (recipes.isEmpty()) {
            item(key = "diet_recipes_empty") {
                DietEmptyCard("还没有整理菜谱 · 把常吃的清淡菜谱、食材、调料和安全量记在这里，方便随时查阅或一键发给家人。")
            }
        } else {
            items(count = recipes.size, key = { "diet_rcp_${recipes[it].id}" }) { idx ->
                val r = recipes[idx]
                RecipeCard(recipe = r, onClick = { onOpenRecipeEditor(r) })
            }
        }
    }

    if (section == "all" || section == "ingredient") {
        item(key = "diet_ing_header") {
            DietSectionHeader(
                title = "食材安全库",
                count = ingredients.size,
                actionLabel = "+ 食材",
                onAction = { onOpenItemEditor(null, "ingredient") },
            )
        }
        if (ingredients.isEmpty()) {
            item(key = "diet_ing_empty") {
                DietEmptyCard("暂无食材记录 · 记录主食、肉蛋、蔬菜的安全量。")
            }
        } else {
            item(key = "diet_ing_card") {
                DietSafeItemsGroupCard(items = ingredients, onClick = { onOpenItemEditor(it, "ingredient") })
            }
        }
    }

    if (section == "all" || section == "seasoning") {
        item(key = "diet_seas_header") {
            DietSectionHeader(
                title = "调料安全库",
                count = seasonings.size,
                actionLabel = "+ 调料",
                onAction = { onOpenItemEditor(null, "seasoning") },
            )
        }
        if (seasonings.isEmpty()) {
            item(key = "diet_seas_empty") {
                DietEmptyCard("暂无调料记录 · 整理油、盐、香料的安全用量。")
            }
        } else {
            item(key = "diet_seas_card") {
                DietSafeItemsGroupCard(items = seasonings, onClick = { onOpenItemEditor(it, "seasoning") })
            }
        }
    }
}

internal fun LazyListScope.dietMinefieldItems(
    guide: DietGuideData,
    severityFilter: String,
    onSeverityFilterChange: (String) -> Unit,
    query: String,
    onQueryChange: (String) -> Unit,
    onQuickAdd: (name: String, reaction: String, severity: String) -> Unit,
    onOpenItemEditor: (DietItem?, String) -> Unit,
) {
    val q = query.trim().lowercase()
    val minefields = guide.activeMinefields()
        .filter { severityFilter == "all" || it.severity == severityFilter }
        .filter { it ->
            q.isEmpty() || listOf(it.name, it.category, it.reaction, it.note, it.safeAmount)
                .joinToString(" ").lowercase().contains(q)
        }

    item(key = "diet_minefield_quick_add") {
        QuickMinefieldAddCard(onQuickAdd = onQuickAdd)
    }

    item(key = "diet_minefield_filters") {
        val colors = MaterialTheme.colorScheme
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                DietPillChip("全部 ${guide.activeMinefields().size}", severityFilter == "all", { onSeverityFilterChange("all") })
                DietPillChip("高危红线", severityFilter == "high", { onSeverityFilterChange("high") }, accent = colors.error)
                DietPillChip("中度敏感", severityFilter == "medium", { onSeverityFilterChange("medium") }, accent = MaterialTheme.studioColors.warning)
                DietPillChip("轻度注意", severityFilter == "low", { onSeverityFilterChange("low") })
                Spacer(Modifier.width(4.dp))
                DietPillChip("+ 详细记录", false, { onOpenItemEditor(null, "minefield") })
            }
            OutlinedTextField(
                value = query,
                onValueChange = onQueryChange,
                singleLine = true,
                placeholder = { Text("搜索雷区、反应、替代方案…", style = MaterialTheme.typography.bodySmall) },
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
                trailingIcon = if (query.isNotEmpty()) {
                    { IconButton(onClick = { onQueryChange("") }) { Icon(Icons.Rounded.Close, contentDescription = "清除", modifier = Modifier.size(16.dp)) } }
                } else null,
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }

    if (minefields.isEmpty()) {
        item(key = "diet_minefield_empty") {
            DietEmptyCard(if (query.isNotEmpty() || severityFilter != "all") "没有匹配的雷区记录。" else "还没有手动雷区 · 在上方输入食物和反应，点记录即可归档。")
        }
    } else {
        items(count = minefields.size, key = { "diet_mf_${minefields[it].id}" }) { idx ->
            val it = minefields[idx]
            MinefieldCard(item = it, onClick = { onOpenItemEditor(it, "minefield") })
        }
    }
}

@Composable
private fun QuickMinefieldAddCard(
    onQuickAdd: (name: String, reaction: String, severity: String) -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    var name by remember { mutableStateOf("") }
    var reaction by remember { mutableStateOf("") }
    var severity by remember { mutableStateOf("high") }

    fun submit() {
        val clean = name.trim()
        if (clean.isEmpty()) return
        TodoHaptics.confirm(view)
        onQuickAdd(clean, reaction.trim(), severity)
        name = ""
        reaction = ""
    }

    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colors.surface,
        border = BorderStroke(0.75.dp, colors.error.copy(alpha = 0.35f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                singleLine = true,
                placeholder = { Text("快速记雷区（如：大白菜、深色酱油）…", style = MaterialTheme.typography.bodySmall) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = reaction,
                onValueChange = { reaction = it },
                singleLine = true,
                placeholder = { Text("原因/反应（可选，如：含硫高、加重KC）", style = MaterialTheme.typography.bodySmall) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                DietPillChip("高危", severity == "high", { severity = "high" }, accent = colors.error)
                DietPillChip("中度", severity == "medium", { severity = "medium" }, accent = studio.warning)
                DietPillChip("轻度", severity == "low", { severity = "low" })
                Spacer(Modifier.weight(1f))
                Button(
                    onClick = { submit() },
                    enabled = name.trim().isNotEmpty(),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.error, contentColor = colors.onError),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                    modifier = Modifier.height(34.dp),
                ) {
                    Text("记入雷区", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun DietSectionHeader(title: String, count: Int, actionLabel: String, onAction: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = colors.onSurface)
        Text("$count", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
        Spacer(Modifier.weight(1f))
        Text(
            text = actionLabel,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.studioColors.terracotta,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onAction).padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun DietEmptyCard(message: String) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = colors.surface,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = message,
            style = MaterialTheme.typography.bodySmall,
            color = colors.onSurfaceVariant,
            modifier = Modifier.padding(14.dp),
        )
    }
}

@Composable
private fun RecipeCard(recipe: DietRecipe, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val dotColor = if (recipe.safety == "caution") studio.warning else studio.success
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colors.surface,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 11.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(dotColor))
                Text(
                    text = recipe.name,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                recipe.mealTags.forEach { tag ->
                    Surface(shape = RoundedCornerShape(5.dp), color = studio.surfaceSubtle) {
                        Text(
                            text = dietMealTagLabel(tag),
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp),
                        )
                    }
                }
                Spacer(Modifier.weight(1f))
                if (recipe.safePortion.isNotEmpty()) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = studio.success.copy(alpha = if (studio.isDark) 0.18f else 0.11f),
                        border = BorderStroke(0.5.dp, studio.success.copy(alpha = 0.32f)),
                    ) {
                        Text(
                            text = "安全量 ${recipe.safePortion}",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = studio.success,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            if (recipe.ingredients.isNotEmpty()) {
                Text(
                    text = "食材：${recipe.ingredients.joinToString(" · ")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurface.copy(alpha = 0.88f),
                )
            }
            if (recipe.seasonings.isNotEmpty()) {
                Text(
                    text = "调料：${recipe.seasonings.joinToString(" · ")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                )
            }
            val detail = recipe.steps.ifEmpty { recipe.note }
            if (detail.isNotEmpty()) {
                HorizontalDivider(color = colors.outlineVariant.copy(alpha = 0.5f), thickness = 0.5.dp)
                Text(
                    text = detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun DietSafeItemsGroupCard(items: List<DietItem>, onClick: (DietItem) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colors.surface,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            items.forEachIndexed { idx, it ->
                if (idx > 0) HorizontalDivider(color = colors.outlineVariant.copy(alpha = 0.55f), thickness = 0.5.dp)
                val dot = when (it.safety) {
                    "caution" -> studio.warning
                    "avoid" -> colors.error
                    else -> studio.success
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onClick(it) }
                        .padding(horizontal = 13.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(dot))
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(it.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = colors.onSurface)
                            if (it.category.isNotEmpty()) {
                                Surface(shape = RoundedCornerShape(5.dp), color = studio.surfaceSubtle) {
                                    Text(it.category, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant, modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp))
                                }
                            }
                            if (it.safety == "caution") {
                                Surface(shape = RoundedCornerShape(5.dp), color = studio.warning.copy(alpha = 0.14f)) {
                                    Text("限量", style = MaterialTheme.typography.labelSmall, color = studio.warning, modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp))
                                }
                            }
                        }
                        val sub = it.note.ifEmpty { it.reaction }
                        if (sub.isNotEmpty()) {
                            Text(sub, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    if (it.safeAmount.isNotEmpty()) {
                        Surface(shape = RoundedCornerShape(999.dp), color = studio.surfaceSubtle) {
                            Text(
                                text = it.safeAmount,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Medium,
                                color = colors.onSurface,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MinefieldCard(item: DietItem, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val badgeColor = when (item.severity) {
        "high" -> colors.error
        "medium" -> studio.warning
        else -> colors.onSurfaceVariant
    }
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = colors.surface,
        border = BorderStroke(0.5.dp, if (item.severity == "high") colors.error.copy(alpha = 0.35f) else colors.outlineVariant),
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick),
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 11.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = badgeColor.copy(alpha = if (studio.isDark) 0.20f else 0.12f),
                    border = BorderStroke(0.5.dp, badgeColor.copy(alpha = 0.4f)),
                ) {
                    Text(
                        text = dietSeverityLabel(item.severity),
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = badgeColor,
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                    )
                }
                Text(
                    text = item.name,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                    modifier = Modifier.weight(1f, fill = false),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (item.category.isNotEmpty()) {
                    Surface(shape = RoundedCornerShape(5.dp), color = studio.surfaceSubtle) {
                        Text(item.category, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant, modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp))
                    }
                }
                Spacer(Modifier.weight(1f))
                if (item.safeAmount.isNotEmpty()) {
                    Text("上限 ${item.safeAmount}", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                }
            }
            if (item.reaction.isNotEmpty()) {
                Text(item.reaction, style = MaterialTheme.typography.bodySmall, color = colors.onSurface.copy(alpha = 0.9f))
            }
            if (item.note.isNotEmpty()) {
                Text("替代/备注：${item.note}", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
internal fun DietRecipeEditorSheet(
    recipe: DietRecipe?,
    onDismiss: () -> Unit,
    onSave: (
        id: String?,
        name: String,
        mealTags: List<String>,
        safety: String,
        safePortion: String,
        ingredients: List<String>,
        seasonings: List<String>,
        steps: String,
        note: String,
        pinned: Boolean,
    ) -> Unit,
    onDelete: ((String) -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    var name by remember(recipe?.id) { mutableStateOf(recipe?.name.orEmpty()) }
    var mealTags by remember(recipe?.id) { mutableStateOf(recipe?.mealTags ?: listOf("lunch", "dinner")) }
    var safety by remember(recipe?.id) { mutableStateOf(recipe?.safety ?: "safe") }
    var safePortion by remember(recipe?.id) { mutableStateOf(recipe?.safePortion.orEmpty()) }
    var ingredientsText by remember(recipe?.id) { mutableStateOf(recipe?.ingredients?.joinToString("、").orEmpty()) }
    var seasoningsText by remember(recipe?.id) { mutableStateOf(recipe?.seasonings?.joinToString("、").orEmpty()) }
    var steps by remember(recipe?.id) { mutableStateOf(recipe?.steps.orEmpty()) }
    var note by remember(recipe?.id) { mutableStateOf(recipe?.note.orEmpty()) }
    var pinned by remember(recipe?.id) { mutableStateOf(recipe?.pinned ?: false) }
    var confirmDelete by remember { mutableStateOf(false) }

    EditorSheetContainer(
        topInsetPadding = 48.dp,
        initialHeightDp = 640.dp,
        surfaceModifier = Modifier.imePadding(),
        onAutoSaveAndClose = { it.closeWithAnimation(onDismiss) },
        headerContent = { ctrl ->
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = if (recipe == null) "新增菜谱" else "编辑菜谱",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                if (recipe != null && onDelete != null) {
                    TextButton(onClick = { confirmDelete = true }) { Text("删除", color = colors.error) }
                }
                Button(
                    onClick = {
                        val clean = name.trim()
                        if (clean.isNotEmpty()) {
                            val splitRegex = Regex("[,，、\\n]+")
                            onSave(
                                recipe?.id,
                                clean,
                                mealTags,
                                safety,
                                safePortion.trim(),
                                ingredientsText.split(splitRegex).map { it.trim() }.filter { it.isNotEmpty() },
                                seasoningsText.split(splitRegex).map { it.trim() }.filter { it.isNotEmpty() },
                                steps,
                                note,
                                pinned,
                            )
                            ctrl.closeWithAnimation(onDismiss)
                        }
                    },
                    enabled = name.trim().isNotEmpty(),
                ) { Text("保存") }
            }
            HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
        },
        bodyContent = { _ ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("菜谱名称") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = safePortion,
                    onValueChange = { safePortion = it },
                    label = { Text("安全量（如 150g / 半条）") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    MEAL_TAG_KEYS.forEach { tag ->
                        val on = tag in mealTags
                        DietPillChip(dietMealTagLabel(tag), on, {
                            mealTags = if (on) mealTags - tag else mealTags + tag
                        })
                    }
                    Spacer(Modifier.width(4.dp))
                    DietPillChip("安全常吃", safety == "safe", { safety = "safe" }, accent = MaterialTheme.studioColors.success)
                    DietPillChip("限量尝试", safety == "caution", { safety = "caution" }, accent = MaterialTheme.studioColors.warning)
                }
                OutlinedTextField(
                    value = ingredientsText,
                    onValueChange = { ingredientsText = it },
                    label = { Text("食材（顿号/逗号分隔）") },
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = seasoningsText,
                    onValueChange = { seasoningsText = it },
                    label = { Text("调料（顿号/逗号分隔）") },
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = steps,
                    onValueChange = { steps = it },
                    label = { Text("做法 / 烹饪叮嘱") },
                    minLines = 2,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    label = { Text("备注（可选）") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = pinned, onCheckedChange = { pinned = it })
                    Text("置顶为常吃招牌菜", style = MaterialTheme.typography.bodyMedium)
                }
            }
        },
        footerContent = {},
    )

    if (confirmDelete && recipe != null && onDelete != null) {
        WarmStudioAlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("删除菜谱？") },
            text = { Text("将删除「${recipe.name}」。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    onDelete(recipe.id)
                    onDismiss()
                }) { Text("删除", color = colors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("取消") } },
        )
    }
}

@Composable
internal fun DietItemEditorSheet(
    item: DietItem?,
    defaultKind: String,
    onDismiss: () -> Unit,
    onSave: (
        id: String?,
        kind: String,
        name: String,
        category: String,
        safety: String,
        safeAmount: String,
        reaction: String,
        severity: String,
        note: String,
        pinned: Boolean,
    ) -> Unit,
    onDelete: ((String) -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    var kind by remember(item?.id, defaultKind) { mutableStateOf(item?.kind ?: defaultKind) }
    var name by remember(item?.id) { mutableStateOf(item?.name.orEmpty()) }
    var category by remember(item?.id) { mutableStateOf(item?.category.orEmpty()) }
    var safety by remember(item?.id, defaultKind) { mutableStateOf(item?.safety ?: if (defaultKind == "minefield") "avoid" else "safe") }
    var severity by remember(item?.id) { mutableStateOf(item?.severity ?: "high") }
    var safeAmount by remember(item?.id) { mutableStateOf(item?.safeAmount.orEmpty()) }
    var reaction by remember(item?.id) { mutableStateOf(item?.reaction.orEmpty()) }
    var note by remember(item?.id) { mutableStateOf(item?.note.orEmpty()) }
    var pinned by remember(item?.id) { mutableStateOf(item?.pinned ?: false) }
    var confirmDelete by remember { mutableStateOf(false) }

    val presets = when (kind) {
        "ingredient" -> INGREDIENT_PRESETS
        "seasoning" -> SEASONING_PRESETS
        else -> MINEFIELD_PRESETS
    }

    EditorSheetContainer(
        topInsetPadding = 48.dp,
        initialHeightDp = 640.dp,
        surfaceModifier = Modifier.imePadding(),
        onAutoSaveAndClose = { it.closeWithAnimation(onDismiss) },
        headerContent = { ctrl ->
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = if (item == null) (if (kind == "minefield") "记录饮食雷区" else "新增条目") else "编辑条目",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                if (item != null && onDelete != null) {
                    TextButton(onClick = { confirmDelete = true }) { Text("删除", color = colors.error) }
                }
                Button(
                    onClick = {
                        val clean = name.trim()
                        if (clean.isNotEmpty()) {
                            onSave(
                                item?.id,
                                kind,
                                clean,
                                category.trim(),
                                if (kind == "minefield") "avoid" else safety,
                                safeAmount.trim(),
                                reaction.trim(),
                                if (kind == "minefield") severity else "low",
                                note.trim(),
                                pinned,
                            )
                            ctrl.closeWithAnimation(onDismiss)
                        }
                    },
                    enabled = name.trim().isNotEmpty(),
                ) { Text("保存") }
            }
            HorizontalDivider(thickness = 0.5.dp, color = colors.outlineVariant)
        },
        bodyContent = { _ ->
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DietPillChip("食材", kind == "ingredient", { kind = "ingredient"; if (safety == "avoid") safety = "safe" })
                    DietPillChip("调料", kind == "seasoning", { kind = "seasoning"; if (safety == "avoid") safety = "safe" })
                    DietPillChip("雷区", kind == "minefield", { kind = "minefield"; safety = "avoid" }, accent = colors.error)
                }

                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("名称") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = safeAmount,
                    onValueChange = { safeAmount = it },
                    label = { Text(if (kind == "minefield") "耐受上限（可选）" else "安全量（如 150g / 1茶匙）") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = category,
                    onValueChange = { category = it },
                    label = { Text("分类标签") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    presets.forEach { preset ->
                        DietPillChip(preset, category == preset, { category = preset })
                    }
                }

                if (kind == "minefield") {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        DietPillChip("高危红线", severity == "high", { severity = "high" }, accent = colors.error)
                        DietPillChip("中度敏感", severity == "medium", { severity = "medium" }, accent = studio.warning)
                        DietPillChip("轻度注意", severity == "low", { severity = "low" })
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        DietPillChip("安全常吃", safety == "safe", { safety = "safe" }, accent = studio.success)
                        DietPillChip("限量尝试", safety == "caution", { safety = "caution" }, accent = studio.warning)
                    }
                }

                if (kind == "minefield" || safety == "caution") {
                    OutlinedTextField(
                        value = reaction,
                        onValueChange = { reaction = it },
                        label = { Text(if (kind == "minefield") "触发反应 / 雷区原因" else "过量提示") },
                        minLines = 2,
                        colors = warmStudioTextFieldColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    label = { Text(if (kind == "minefield") "替代方案 / 备注" else "备注") },
                    singleLine = true,
                    colors = warmStudioTextFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = pinned, onCheckedChange = { pinned = it })
                    Text(if (kind == "minefield") "置顶为首要红线" else "置顶常用", style = MaterialTheme.typography.bodyMedium)
                }
            }
        },
        footerContent = {},
    )

    if (confirmDelete && item != null && onDelete != null) {
        WarmStudioAlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("删除记录？") },
            text = { Text("将删除「${item.name}」。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    onDelete(item.id)
                    onDismiss()
                }) { Text("删除", color = colors.error) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("取消") } },
        )
    }
}
