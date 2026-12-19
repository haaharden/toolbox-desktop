package com.self.phonetodo.ui.meals

import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.data.newDietId
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*
import com.self.phonetodo.ui.components.TodoPageLayout
import java.time.ZonedDateTime

internal class DietWorkspace(
    val library: DietLibrary,
    val repo: DietGuideRepository,
    val device: DietDeviceActions,
    val now: ZonedDateTime,
    val open: (String) -> Unit,
    val close: () -> Unit,
    val copy: (String) -> Unit,
    val message: (String) -> Unit,
) {
    val data get() = library.guide
    fun attempt(block: () -> Unit) {
        runCatching(block).onFailure { message("无法保存，请重新打开最新记录。") }
    }
    fun recipe(id: String) = open("recipe:$id")
    fun item(id: String) = open("item:$id")
    fun edit(item: DietItem?, kind: String) = open("edit-$kind:${item?.id.orEmpty()}")
    fun editRecipe(recipe: DietRecipe?) = open("edit-recipe:${recipe?.id.orEmpty()}")
    fun editNotice(notice: DietNotice?) = open("edit-notice:${notice?.id.orEmpty()}")
}

@Composable
internal fun rememberDietWorkspace(
    guide: DietGuideData, repo: DietGuideRepository, device: DietDeviceActions,
    now: ZonedDateTime, stack: MutableState<List<String>>, copy: (String) -> Unit,
): DietWorkspace {
    val ctx = LocalContext.current
    return DietWorkspace(remember(guide) { DietLibrary(guide) }, repo, device, now,
        open = { if (stack.value.lastOrNull() != it) stack.value = stack.value + it },
        close = { stack.value = stack.value.dropLast(1) }, copy = copy,
        message = { Toast.makeText(ctx, it, Toast.LENGTH_SHORT).show() })
}

@Composable
internal fun DietOverlays(
    ui: DietWorkspace, stack: MutableState<List<String>>, meals: MealRepository, date: String,
    capturedAt: (String) -> Long, recorded: (String) -> Unit,
) {
    val route = stack.value.lastOrNull() ?: return
    val destination = route.substringBefore(':')
    val id = route.substringAfter(':', "").substringBefore(':')
    val recipe = ui.library.recipes.find { it.id == id }
    val item = ui.data.items.find { it.id == id && it.deletedAt == null }
    val notice = ui.data.activeNotices().find { it.id == id }
    val manual = ui.data.activeManuals().find { it.id == id }
    key(route) {
        when {
            destination == "recipe" && recipe != null -> RecipeDetails(ui, recipe)
            destination == "item" && item != null -> ItemDetails(ui, item)
            destination == "manuals" -> ManualList(ui)
            destination == "manual" && manual != null -> ManualText(ui, manual)
            destination == "record" && recipe != null -> RecipeMealSheet(ui, recipe, meals, date,
                MealType.fromKey(route.substringAfterLast(':')) ?: mealAt(ui.now.toLocalTime()), capturedAt) {
                stack.value = emptyList()
                recorded(it)
            }
            destination == "edit-notice" && (id.isEmpty() || notice != null) ->
                NoticeEditor(ui, remember { notice ?: DietNotice(newDietId("dnt"), "") })
            destination == "edit-recipe" && (id.isEmpty() || recipe != null) ->
                RecipeEditor(ui, remember { recipe ?: DietRecipe(newDietId("rcp"), "") })
            destination.startsWith("edit-") && destination.removePrefix("edit-") in listOf("ingredient", "seasoning", "minefield") &&
                (id.isEmpty() || item != null) -> ItemEditor(ui, remember {
                val kind = destination.removePrefix("edit-")
                item ?: DietItem(newDietId("dit"), kind, "", safety = if (kind == "minefield") "avoid" else "caution",
                    severity = if (kind == "minefield") "high" else "low", extra = DietItemExtra(pending = kind != "minefield"))
            })
            else -> LaunchedEffect(route) { ui.close() }
        }
    }
}

@Composable
internal fun DietCollection(page: MealPage, ui: DietWorkspace, bottom: Dp) {
    var query by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf<String?>(null) }
    var favorites by rememberSaveable { mutableStateOf(false) }
    var pantry by rememberSaveable { mutableStateOf(listOf<String>()) }
    var picking by rememberSaveable { mutableStateOf(false) }
    val isRecipe = page == MealPage.RECIPES
    val isNotice = page == MealPage.NOTICES
    val kind = if (page == MealPage.SEASONINGS) "seasoning" else "ingredient"
    val foods = ui.library.foods.filter { it.kind == kind }
    val categories = when {
        isRecipe -> ui.library.recipes.map { it.extra?.group.orEmpty() }
        isNotice -> ui.data.activeNotices().map { it.category }
        else -> foods.map { it.category }
    }.distinct().sorted()
    val selected = pantry.filter { it in ui.library.items }.toSet()
    val recipes = if (isRecipe) ui.library.availableRecipes(query, category, favorites, selected) else emptyList()
    val filtered = foods.filter { (!favorites || it.pinned) && (category == null || it.category == category) && it.matches(query) }
    val notices = ui.data.activeNotices().filter {
        (category == null || category == it.category) && (it.text.contains(query.trim(), true) || it.category.contains(query.trim(), true))
    }
    val count = when {
        isNotice -> notices.size
        isRecipe -> recipes.size
        else -> filtered.size
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize().imePadding(),
        contentPadding = TodoPageLayout.padding(bottom, top = TodoPageLayout.top),
        verticalArrangement = Arrangement.spacedBy(TodoPageLayout.gap),
    ) {
        if (isNotice && ui.data.pendingDiet(ui.now).isNotEmpty()) item("today") { NoticePrompt(ui) }
        item("filters") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                DietSearch("搜索${page.label}", query) { query = it }
                DietStrip {
                    DietPillChip("＋ ${page.label}", true, {
                        when {
                            isRecipe -> ui.editRecipe(null)
                            isNotice -> ui.editNotice(null)
                            else -> ui.edit(null, kind)
                        }
                    })
                    if (!isNotice) DietPillChip("仅收藏", favorites, { favorites = !favorites })
                    DietPillChip("手册原文", false, { ui.open("manuals") })
                    if (isRecipe) DietPillChip("复制清单", false, { ui.copy(buildCopyableDietMenu(ui.data)) })
                }
                if (categories.isNotEmpty() || category != null) DietStrip {
                    DietPillChip("全部", category == null, { category = null })
                    categories.forEach { value ->
                        DietPillChip(value.ifBlank { "未分类" }, value == category, { category = value })
                    }
                }
                if (isRecipe) {
                    DietStrip {
                        DietPillChip(if (selected.isEmpty()) "现有食材" else "已选 ${selected.size} 项", selected.isNotEmpty(), { picking = true })
                        DietPillChip("随机推荐一道", true, {
                            ui.library.recommend(recipes)?.let { ui.recipe(it.id) }
                                ?: ui.message("没有可推荐的食谱，已排除雷区和标为避免的用料。")
                        })
                        if (pantry.isNotEmpty()) DietPillChip("清空", false, { pantry = emptyList() })
                    }
                    if (selected.isNotEmpty()) DietHint("同时包含 " + selected.mapNotNull { ui.library.items[it]?.name }.joinToString("、"))
                    DietHint("随机推荐会排除个人雷区和标为避免的用料。")
                }
                DietHint("共 $count ${if (isRecipe) "道" else "条"}")
            }
        }
        if (count == 0) item("empty") {
            DietEmptyCard(if (query.isNotEmpty() || category != null || favorites || selected.isNotEmpty())
                "没有匹配结果，试试调整筛选条件。" else "暂无${page.label}，可手动新增或通过饮食同步接收。")
        }
        when {
            isNotice -> items(notices, key = { "notice-" + it.id }) { NoticeRow(ui, it) }
            isRecipe -> items(recipes, key = { "recipe-" + it.id }) { RecipeRow(ui, it) }
            else -> items(filtered, key = { "food-" + it.id }) { ItemRow(ui, it) }
        }
    }
    if (picking) FoodPicker(ui, "现有食材与调味料", selected, close = { picking = false }) {
        pantry = it.toList()
        picking = false
    }
}

@Composable
internal fun FoodPicker(
    ui: DietWorkspace, title: String, current: Set<String>, kind: String? = null,
    single: Boolean = false, close: () -> Unit, apply: (Set<String>) -> Unit,
) {
    val foods = ui.library.foods.filter { kind == null || it.kind == kind }
    ChoiceList(title, foods.map { it.id to listOf(it.name, it.category, if (it.kind == "seasoning") "调味料" else "食材")
        .filter(String::isNotBlank).joinToString(" · ") }, current, single, close, apply)
}

@Composable
internal fun ChoiceList(
    title: String, choices: List<Pair<String, String>>, current: Set<String>, single: Boolean,
    close: () -> Unit, apply: (Set<String>) -> Unit,
) {
    var chosen by remember { mutableStateOf(current) }
    var query by remember { mutableStateOf("") }
    DietSheet(title, close, action = "确定", save = { apply(chosen) }, scroll = false) {
        DietSearch("搜索", query) { query = it }
        DietStrip {
            DietHint("已选 ${chosen.size} 项")
            TextButton({ chosen = emptySet() }) { Text("清空") }
        }
        val results = choices.filter { it.second.contains(query.trim(), true) }
        if (results.isEmpty()) DietHint("没有匹配的条目")
        LazyColumn {
            items(results, key = { it.first }) { (id, label) ->
                Row(Modifier.fillMaxWidth().clickable {
                    chosen = when {
                        id in chosen -> chosen - id
                        single -> setOf(id)
                        else -> chosen + id
                    }
                }.padding(vertical = 12.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Checkbox(id in chosen, null, Modifier.padding(end = 12.dp))
                    Text(label)
                }
            }
        }
    }
}

@Composable
private fun ManualList(ui: DietWorkspace) {
    DietSheet("离线手册", ui.close) {
        if (ui.data.activeManuals().isEmpty()) DietHint("暂无手册。同步饮食分组后可在这里查看。")
        ui.data.activeManuals().forEach { row ->
            DietPanel({ ui.open("manual:${row.id}") }) {
                DietHeading(row.title)
                DietHint("查看原文与参考资料")
            }
        }
    }
}

@Composable
private fun ManualText(ui: DietWorkspace, row: DietManual) {
    val links = remember(row) { manualReferences(row.markdown) }
    var references by rememberSaveable { mutableStateOf(false) }
    DietSheet(row.title, ui.close, scroll = false) {
        DietStrip {
            DietPillChip("全文", !references, { references = false })
            DietPillChip("参考资料 ${links.size}", references, { references = true })
        }
        if (references) {
            DietHint("仅显示网址，复制后可自行查看。")
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(links) { url ->
                    DietPanel {
                        SelectionContainer { Text(url) }
                        TextButton({ ui.copy(url) }) { Text("复制链接") }
                    }
                }
            }
        } else {
            val lines = remember(row) { row.markdown.lines() }
            SelectionContainer {
                LazyColumn { items(lines) { Text(it, style = MaterialTheme.typography.bodyMedium) } }
            }
        }
    }
}
