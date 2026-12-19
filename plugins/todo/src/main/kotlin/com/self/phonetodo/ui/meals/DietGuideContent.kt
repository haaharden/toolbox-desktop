package com.self.phonetodo.ui.meals

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.*
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

internal val INGREDIENT_PRESETS = listOf("主食", "蛋白", "蔬菜", "水果", "饮品")
internal val SEASONING_PRESETS = listOf("油类", "基础咸鲜", "香料/葱姜", "酱汁")
internal val MINEFIELD_PRESETS = listOf("高硫", "高FODMAP", "辛辣刺激", "重油重盐", "发酵/酱料", "乳糖/麸质", "习惯")

internal fun buildCopyableDietMenu(guide: DietGuideData): String {
    val lines = mutableListOf("【饮食清单】")
    val recipes = guide.activeRecipes()
    if (recipes.isNotEmpty()) {
        lines += ""
        lines += "一、食谱"
        recipes.forEach { r ->
            val tags = r.mealTags.joinToString("/") { dietMealTagLabel(it) }
            val head = buildList {
                add("• ${r.name}${if (tags.isNotEmpty()) "（$tags）" else ""}")
                if (r.safePortion.isNotEmpty()) add("参考量：${r.safePortion}")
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
        lines += "二、食材参考"
        ingredients.forEach { it ->
            lines += "• ${it.name}${if (it.safeAmount.isNotEmpty()) "（参考量：${it.safeAmount}）" else ""} [${dietSafetyLabel(it.tolerance)}]${if (it.note.isNotEmpty()) " - ${it.note}" else ""}"
        }
    }
    val seasonings = guide.activeSeasonings()
    if (seasonings.isNotEmpty()) {
        lines += ""
        lines += "三、调味料"
        seasonings.forEach { it ->
            lines += "• ${it.name}${if (it.safeAmount.isNotEmpty()) "（参考量：${it.safeAmount}）" else ""} [${dietSafetyLabel(it.tolerance)}]${if (it.note.isNotEmpty()) " - ${it.note}" else ""}"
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
internal fun DietPillChip(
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
                placeholder = { Text("反应或备注（可选）", style = MaterialTheme.typography.bodySmall) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                DietPillChip("高危", severity == "high", { severity = "high" }, accent = colors.error)
                DietPillChip("中度", severity == "medium", { severity = "medium" }, accent = studio.warning)
                DietPillChip("轻度", severity == "low", { severity = "low" })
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
internal fun DietEmptyCard(message: String) {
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
            }
            DietHint(listOf(item.category, item.safeAmount.takeIf { it.isNotBlank() }?.let { "上限 $it" }.orEmpty())
                .filter(String::isNotBlank).joinToString(" · "))
            if (item.reaction.isNotEmpty()) {
                Text(item.reaction, style = MaterialTheme.typography.bodySmall, color = colors.onSurface.copy(alpha = 0.9f))
            }
            if (item.note.isNotEmpty()) {
                Text("替代/备注：${item.note}", style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
            }
        }
    }
}
