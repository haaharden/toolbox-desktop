package com.self.phonetodo.ui.meals

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*
import com.self.phonetodo.permission.XiaomiPermissionHelper
import com.self.phonetodo.ui.theme.studioColors

private val frequencies = linkedMapOf("meal" to "每餐", "daily" to "每日", "selected" to "指定餐别", "manual" to "按需")
private val events = linkedMapOf("time" to "指定时间", "recipe" to "打开食谱", "record" to "记饮食")

private fun DietNotice.description(): String = buildList {
    if (pinned) add("置顶")
    if (important) add("重要")
    if (category.isNotBlank()) add(category)
    add(frequencies[frequency].orEmpty())
    if (frequency == "selected") add(mealTags.joinToString("/") { dietMealTagLabel(it) })
    if (frequency != "manual") triggers.forEach { add(if (it == "time") time else events[it].orEmpty()) }
    if (linked) add("仅关联时")
}.joinToString(" · ")

@Composable
internal fun NoticePrompt(ui: DietWorkspace, context: DietContext? = null) {
    val day = ui.now.toLocalDate().toString()
    val all = ui.data.dietOccurrences(ui.now, context).filter { it.at <= ui.now.toInstant().toEpochMilli() }
    val pending = all.filterNot { ui.data.isConfirmed(it.notice, it.day, it.type) }
    if (pending.isEmpty()) return
    if (context != null) LaunchedEffect(context, day, pending.map { it.key }) { ui.device.event(context) }
    var selected by remember(day, context) { mutableIntStateOf(0) }
    var expanded by remember(day, context) { mutableStateOf(false) }
    var paused by remember(day, context) { mutableStateOf(false) }
    val index = selected.mod(pending.size)
    val current = pending[index]
    if (paused) {
        TextButton({ paused = false }) { Text("查看注意事项 · ${pending.size} 条未确认") }
        return
    }
    DietPanel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("注意事项 · ${index + 1}/${pending.size}", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            DietHint("已确认 ${all.size - pending.size}/${all.size}")
        }
        (if (expanded) pending else listOf(current)).forEach { entry ->
            val row = entry.notice
            val caption = listOf(if (row.important) "重要" else "", row.category,
                if (row.checkMeal(entry.type).isEmpty()) frequencies[row.frequency].orEmpty() else entry.type.label,
                if (context == null) row.time else "").filter(String::isNotBlank).joinToString(" · ")
            DietHint(caption, if (row.important) MaterialTheme.colorScheme.error else MaterialTheme.studioColors.terracotta)
            Text(row.text, style = MaterialTheme.typography.bodyMedium)
            DietStrip {
                FilledTonalButton({
                    ui.attempt { ui.repo.confirm(row, day, entry.type) }
                }) { Text("已确认") }
                if (!expanded && pending.size > 1) TextButton({ selected = (index + 1) % pending.size }) { Text("下一条") }
                if (!expanded) TextButton({ paused = true }) { Text("跳过") }
            }
        }
        if (pending.size > 1) TextButton({ expanded = !expanded }) { Text(if (expanded) "收起" else "展开全部") }
    }
}

@Composable
internal fun NoticeRow(ui: DietWorkspace, notice: DietNotice) {
    var reviewing by rememberSaveable { mutableStateOf(false) }
    DietPanel({ ui.editNotice(notice) }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                DietHint(notice.description(), if (notice.important) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
                Text(notice.text, style = MaterialTheme.typography.bodyMedium)
            }
            Switch(notice.enabled, { ui.attempt { ui.repo.saveNotice(notice.copy(enabled = it)) } })
        }
        DietStrip {
            DietPillChip(if (notice.pinned) "取消置顶" else "置顶", notice.pinned,
                { ui.attempt { ui.repo.saveNotice(notice.copy(pinned = !notice.pinned)) } })
            DietPillChip("编辑", false, { ui.editNotice(notice) })
            if (notice.enabled) DietPillChip("手动查看", false, { reviewing = true })
            if (ui.device.enabled(notice.id)) DietHint("本机通知")
        }
    }
    if (reviewing && notice.enabled) {
        var type by rememberSaveable { mutableStateOf(mealAt(ui.now.toLocalTime())) }
        val day = ui.now.toLocalDate().toString()
        val applicable = notice.frequency != "selected" || type.key in notice.mealTags
        val confirmed = ui.data.isConfirmed(notice, day, type)
        DietSheet("注意事项", { reviewing = false }) {
            DietHint(notice.description())
            Text(notice.text)
            if (notice.checkMeal(type).isNotEmpty()) MealTypeChoices(type) { type = it }
            if (!applicable) DietHint("当前餐别不适用")
            else if (confirmed) DietHint("本次已确认")
            else Button({ ui.attempt { ui.repo.confirm(notice, day, type) } }) { Text("已确认") }
        }
    }
}

@Composable
internal fun NoticeEditor(ui: DietWorkspace, original: DietNotice) {
    var row by remember { mutableStateOf(original) }
    var system by remember { mutableStateOf(ui.device.enabled(original.id)) }
    var picker by remember { mutableStateOf("") }
    val manual = row.frequency == "manual"
    val existing = ui.data.notices.any { it.id == row.id }
    val validTime = "time" !in row.triggers || row.time.matches(dietTimePattern)
    val valid = row.text.isNotBlank() && (manual || (row.triggers.isNotEmpty() && validTime)) &&
        (row.frequency != "selected" || row.mealTags.isNotEmpty())
    DietSheet(if (existing) "编辑注意事项" else "新增注意事项", ui.close, enabled = valid, save = {
        val next = row.copy(triggers = if (manual) emptyList() else row.triggers,
            time = if (manual || "time" !in row.triggers) "" else row.time)
        if (!existing || next != original) ui.repo.saveNotice(next)
        ui.device.setEnabled(row.id, system && !manual)
        ui.close()
    }, delete = if (!existing) null else { {
        ui.repo.delete(original)
        ui.device.setEnabled(row.id, false)
        ui.close()
    } }) {
        DietField("提醒内容", row.text, 3) { row = row.copy(text = it) }
        DietField("场景分类", row.category) { row = row.copy(category = it) }
        DietStrip {
            listOf("采购", "备料", "烹饪", "用餐", "餐后").forEach { label ->
                DietPillChip(label, row.category == label, { row = row.copy(category = label) })
            }
        }
        DietStrip {
            DietPillChip("普通", !row.important, { row = row.copy(important = false) })
            DietPillChip("重要", row.important, { row = row.copy(important = true) })
            DietPillChip("置顶", row.pinned, { row = row.copy(pinned = !row.pinned) })
        }
        DietToggle("启用", row.enabled) { row = row.copy(enabled = it) }
        DietHeading("提醒频率")
        DietStrip {
            frequencies.forEach { (key, label) -> DietPillChip(label, key == row.frequency, { row = row.copy(frequency = key) }) }
        }
        if (row.frequency == "selected") {
            DietStrip {
                MealType.entries.forEach { meal ->
                    DietPillChip(meal.label, meal.key in row.mealTags, { row = row.copy(mealTags = row.mealTags.toggle(meal.key)) })
                }
            }
            if (row.mealTags.isEmpty()) DietHint("请选择至少一个餐别")
        }
        if (!manual) {
            DietHeading("何时提醒")
            DietStrip {
                events.forEach { (key, label) ->
                    DietPillChip(label, key in row.triggers, { row = row.copy(triggers = row.triggers.toggle(key)) })
                }
            }
            if (row.triggers.isEmpty()) DietHint("请选择至少一种触发方式")
            if ("time" in row.triggers) {
                DietField("本地时间（如 12:15）", row.time) { row = row.copy(time = it.trim()) }
                if (!validTime) DietHint("请输入 24 小时制时间", MaterialTheme.colorScheme.error)
                if (row.linked) DietHint("定时没有食谱或用料信息，关联后仅在匹配的食谱或记餐中提醒。")
            }
        }
        DietHeading("仅关联时提醒")
        DietStrip {
            DietPillChip("食材与调味料 · ${row.itemIds.size}", row.itemIds.isNotEmpty(), { picker = "items" })
            DietPillChip("食谱 · ${row.recipeIds.size}", row.recipeIds.isNotEmpty(), { picker = "recipes" })
        }
        val labels = row.itemIds.map { ui.library.items[it]?.name ?: "失效的用料" } +
            row.recipeIds.map { id -> ui.library.recipes.firstOrNull { it.id == id }?.name ?: "失效的食谱" }
        DietHint(labels.joinToString("、").ifBlank { "不指定关联时对所有餐次生效。" })
        if (!manual) {
            DietToggle("本机系统通知", system) { system = it }
            if (system) NotificationAccess()
            DietHint("本机单独开启。通知不显示具体内容，确认后本次不再提醒。")
        } else DietHint("仅在手动查看时显示。")
    }
    if (picker == "items") FoodPicker(ui, "选择食材与调味料", row.itemIds.toSet(), close = { picker = "" }) {
        row = row.copy(itemIds = it.toList())
        picker = ""
    }
    if (picker == "recipes") ChoiceList("关联食谱", ui.library.recipes.map { it.id to it.name },
        row.recipeIds.toSet(), false, { picker = "" }) {
        row = row.copy(recipeIds = it.toList())
        picker = ""
    }
}

@Composable
private fun NotificationAccess() {
    val context = LocalContext.current
    var access by remember { mutableStateOf(XiaomiPermissionHelper.reminderAccess(context)) }
    LifecycleResumeEffect(context) {
        access = XiaomiPermissionHelper.reminderAccess(context)
        onPauseOrDispose {}
    }
    DietHint(access.message + if (access.allowed) "" else "，仍可使用应用内提醒")
    access.settingsId?.let { id ->
        TextButton({ XiaomiPermissionHelper.openPermissionPage(context, id) }) { Text("去设置") }
    }
}
