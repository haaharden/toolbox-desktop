package com.self.phonetodo.ui.plan

import com.self.phonetodo.ui.components.TodoMotion
import androidx.compose.animation.core.animateFloatAsState
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.model.Plan
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

@Composable
internal fun PlanThemePicker(
    tree: PlanLane,
    selected: String?,
    freeLabel: String,
    onSelect: (String?) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val focus = LocalFocusManager.current
    var open by remember(tree.key) { mutableStateOf(false) }

    fun choose(id: String?) {
        onSelect(id)
        open = false
        focus.clearFocus()
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(
            Modifier.fillMaxWidth().background(studio.surfaceSubtle, RoundedCornerShape(12.dp))
                .clickable { open = !open }.padding(start = 12.dp, end = 6.dp).heightIn(min = 44.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(tree.path(selected) ?: freeLabel, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f).padding(vertical = 6.dp))
            if (selected != null) {
                IconButton(onClick = { choose(null) }, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Rounded.Close, "清空上级主题", Modifier.size(17.dp))
                }
            }
            val angle by animateFloatAsState(if (open) 180f else 0f, TodoMotion.Settle, label = "tree")
            Icon(Icons.Rounded.KeyboardArrowDown, if (open) "收起主题树" else "选择上级主题",
                Modifier.size(24.dp).rotate(angle), tint = colors.onSurfaceVariant)
        }
        if (open) {
            var query by remember { mutableStateOf("") }
            var expanded by remember(selected) { mutableStateOf(tree.ancestors(selected).map { it.id }.toSet()) }
            val rows = remember(tree, query, expanded) { tree.pickerRows(query, expanded) }
            var cursor by remember { mutableStateOf(rows.indexOfFirst { it.plan.id == selected }) }
            val scroll = rememberLazyListState()
            val requester = remember { FocusRequester() }
            val current = rows.getOrNull(cursor)?.plan
            fun toggle(id: String) {
                expanded = if (id in expanded) expanded - id else expanded + id
            }
            fun commit() {
                if (cursor == -1 || current != null) choose(current?.id)
            }
            BackHandler { open = false }
            LaunchedEffect(Unit) { requester.requestFocus() }
            LaunchedEffect(cursor, rows) {
                val item = (cursor + 1).coerceIn(0, rows.size)
                val info = scroll.layoutInfo
                if (info.visibleItemsInfo.none { it.index == item && it.offset >= 0 && it.offset + it.size <= info.viewportEndOffset }) {
                    scroll.scrollToItem(item)
                }
            }
            OutlinedTextField(
                value = query,
                onValueChange = { query = it; cursor = if (it.isBlank()) -1 else 0 },
                placeholder = { Text("搜索主题或父级路径") },
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                colors = warmStudioTextFieldColors(),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { commit() }),
                modifier = Modifier.fillMaxWidth().focusRequester(requester).onPreviewKeyEvent { event ->
                    if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                    when (event.key) {
                        Key.DirectionDown -> cursor = minOf(cursor + 1, rows.lastIndex)
                        Key.DirectionUp -> cursor = maxOf(-1, cursor - 1)
                        Key.Enter, Key.NumPadEnter -> commit()
                        Key.Escape -> { open = false; focus.clearFocus() }
                        Key.DirectionRight, Key.DirectionLeft -> {
                            if (query.isNotEmpty() || current == null) return@onPreviewKeyEvent false
                            if (event.key == Key.DirectionRight) {
                                if (current.id in expanded) {
                                    if (rows.getOrNull(cursor + 1)?.plan?.parentId == current.id) cursor++
                                } else expanded += current.id
                            } else if (current.id in expanded) expanded -= current.id
                            else cursor = rows.indexOfFirst { it.plan.id == current.parentId }
                        }
                        else -> return@onPreviewKeyEvent false
                    }
                    true
                },
            )
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 236.dp), state = scroll) {
                item {
                    Text(freeLabel, color = if (selected == null) studio.terracotta else colors.onSurfaceVariant,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.fillMaxWidth()
                            .background(if (cursor == -1) studio.surfaceSubtle else colors.surface)
                            .clickable { choose(null) }.padding(12.dp))
                }
                itemsIndexed(rows, key = { _, row -> row.plan.id }) { i, row ->
                    val plan = row.plan
                    val active = selected == plan.id
                    Row(
                        Modifier.fillMaxWidth().background(if (cursor == i) studio.surfaceSubtle else colors.surface)
                            .padding(start = if (query.isBlank()) (row.depth.coerceAtMost(8) * 14).dp else 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (query.isBlank()) {
                            if (plan.id in tree.children) {
                                val show = plan.id in expanded
                                val rotation by animateFloatAsState(if (show) 90f else 0f, TodoMotion.Settle, label = "branch")
                                IconButton(onClick = { cursor = i; toggle(plan.id) }, modifier = Modifier.size(36.dp)) {
                                    Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, if (show) "折叠" else "展开",
                                        Modifier.size(18.dp).rotate(rotation))
                                }
                            } else Spacer(Modifier.width(36.dp))
                        }
                        Column(Modifier.weight(1f).clickable { choose(plan.id) }.padding(vertical = 10.dp)) {
                            Text(plan.title, color = if (active) studio.terracotta else colors.onSurface,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                                style = MaterialTheme.typography.bodyMedium)
                            if (query.isNotBlank()) Text(tree.path(plan.parentId) ?: "顶层",
                                style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                        }
                        if (active) Icon(Icons.Rounded.Check, "已选中", Modifier.size(18.dp), tint = studio.terracotta)
                    }
                }
                if (rows.isEmpty()) item {
                    Text(if (query.isBlank()) "暂无可选主题" else "没有匹配的主题",
                        style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(12.dp))
                }
            }
        }
    }
}

@Composable
internal fun MovePlanMenu(
    source: PlanRowId,
    lanes: Map<LaneId, PlanLane>,
    plans: List<Plan>,
    onDismiss: () -> Unit,
    onMove: (PlanMove) -> Unit,
) {
    val origin = lanes.getValue(source.lane)
    val item = origin.byId[source.id] ?: return
    var destination by remember(source) { mutableStateOf(source.lane) }
    val lane = lanes.getValue(destination)
    val cross = destination != source.lane
    val excluded = remember(origin, lane, source) { origin.branch(source.id) + lane.branch(source.id) }
    val choices = remember(lane, excluded) { lane.themeChoices(excluded) }
    var keepPath by remember(destination) { mutableStateOf(cross) }
    var parent by remember(destination) { mutableStateOf(item.parentId?.takeIf { it in choices.byId }) }
    var before by remember(destination, parent, keepPath) { mutableStateOf<String?>(null) }
    val siblings = lane.children[parent].orEmpty().filter { it.id != source.id }
    val move = PlanMove(source.id, source.lane.stage, destination.stage,
        keepPath = keepPath, parentId = parent.takeUnless { keepPath }, beforeId = before.takeUnless { keepPath })
    val count = remember(plans, move) { planMoveCount(plans, move) }
    val unsafe = remember(plans, move) {
        count == 0 && !item.isTheme && move.parentId != null &&
            com.self.phonetodo.domain.personalPlanIds(plans).let { move.parentId in it && item.id !in it }
    }
    val studio = MaterialTheme.studioColors
    BackHandler(onBack = onDismiss)
    Surface(Modifier.fillMaxSize().imePadding().onPreviewKeyEvent {
        if (it.key == Key.Escape && it.type == KeyEventType.KeyDown) { onDismiss(); true } else false
    }) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("移动到", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                TextButton(onClick = onDismiss) { Text("取消") }
            }
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                item {
                    Text(item.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("now", "later").forEach { stage ->
                            val target = source.lane.copy(stage = stage)
                            FilterChip(selected = destination == target, onClick = { destination = target },
                                label = { Text(target.label) }, colors = warmStudioFilterChipColors(),
                                border = warmStudioFilterChipBorder(destination == target))
                        }
                    }
                    if (cross) Row(Modifier.fillMaxWidth().clickable { keepPath = !keepPath },
                        verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = keepPath, onCheckedChange = { keepPath = it })
                        Text("保留原主题路径", style = MaterialTheme.typography.bodyMedium)
                    }
                }
                if (!keepPath) {
                    item {
                        Text("上级主题", style = MaterialTheme.typography.labelLarge)
                        PlanThemePicker(choices, parent, "顶层") { parent = it }
                    }
                    item { Text("插入位置", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 10.dp)) }
                    itemsIndexed(siblings + listOf(null)) { index, sibling ->
                        val active = before == sibling?.id
                        Row(Modifier.fillMaxWidth().clickable { before = sibling?.id }.padding(vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(if (sibling == null) "末尾" else "${index + 1} · 在「${sibling.title}」之前",
                                style = MaterialTheme.typography.bodyMedium,
                                color = if (active) studio.terracotta else MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.weight(1f))
                            if (active) Icon(Icons.Rounded.Check, null, Modifier.size(18.dp), tint = studio.terracotta)
                        }
                    }
                }
            }
            if (unsafe) Text("此处无法保留原有可见范围，请选择其他主题或顶层。", color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall)
            Button(enabled = count > 0, onClick = { onMove(move) },
                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                Text(if (count > 0) "移至${destination.label} · $count 项" else "位置未变或不可用，请重新选择")
            }
        }
    }
}
