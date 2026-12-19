package com.self.phonetodo.ui.meals

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.newDietId
import com.self.phonetodo.domain.personalAmount
import com.self.phonetodo.model.*
import com.self.phonetodo.ui.components.TodoPageLayout
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

@Composable
internal fun Checklist(notes: List<String>, modifier: Modifier = Modifier) {
    if (notes.isEmpty()) return
    LazyColumn(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items(notes) {
            Row {
                Text("•", color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(end = 10.dp))
                Text(it, style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}

@Composable
internal fun QuickDietList(page: MealPage, ui: DietWorkspace, bottom: Dp) {
    val notice = page == MealPage.NOTICES
    val kind = when (page) {
        MealPage.NOTICES -> "notice"
        MealPage.SEASONINGS -> "seasoning"
        else -> "ingredient"
    }
    val pending by ui.repo.undoable.collectAsState()
    var query by rememberSaveable(page) { mutableStateOf("") }
    var editing by remember(page) { mutableStateOf<DietEntity?>(null) }
    val rows: List<DietEntity> = if (notice) ui.data.activeNotices() else ui.library.foods.filter {
        it.kind == kind && (it.name.contains(query.trim(), true) || it.safeAmount.contains(query.trim(), true))
    }
    val ids = rows.map { it.id }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val colors = MaterialTheme.colorScheme
    var drag by remember { mutableStateOf<String?>(null) }
    var target by remember { mutableIntStateOf(-1) }
    var y by remember { mutableFloatStateOf(0f) }
    fun move(id: String, index: Int) {
        val order = ids.toMutableList()
        if (index !in order.indices || !order.remove(id)) return
        order.add(index, id)
        ui.attempt { ui.repo.orderNotices(order) }
    }
    fun save(original: DietEntity?, name: String, amount: String, done: () -> Unit) = ui.attempt {
        if (notice) {
            val row = original as? DietNotice ?: DietNotice(newDietId("dnt"), "", category = "注意事项")
            ui.repo.saveNotice(row.copy(text = name))
        } else {
            val row = original as? DietItem ?: DietItem(newDietId("dit"), kind, "",
                safety = "caution", extra = DietItemExtra(pending = true))
            ui.repo.saveItem(row.copy(name = name, safeAmount = personalAmount(amount, (original as? DietItem)?.safeAmount)))
        }
        editing = null
        if (original == null) {
            query = ""
            done()
            scope.launch { list.scrollToItem(if (notice) ids.size else 0) }
        } else focus.clearFocus()
    }

    BackHandler(editing != null) { editing = null; focus.clearFocus() }
    LaunchedEffect(ids) {
        if (editing?.id !in ids) editing = null
        drag = null
    }
    LaunchedEffect(drag) {
        while (drag != null) {
            val visible = list.layoutInfo.visibleItemsInfo
            visible.minByOrNull { abs(it.offset + it.size / 2 - y) }?.let { target = it.index }
            val h = list.layoutInfo.viewportEndOffset
            if (y < 60) list.scrollBy(-14f) else if (y > h - 60) list.scrollBy(14f)
            delay(24)
        }
    }
    Column(Modifier.fillMaxSize().imePadding().padding(TodoPageLayout.padding(bottom)),
        verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!notice) Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { DietSearch("搜索${page.label}", query) { query = it } }
            TextButton({ ui.open("manuals") }) { Text("手册原文") }
        }
        QuickEntry(page, null, ::save)
        if (!notice) DietHint("单餐安全量由你填写，纯数字默认克")
        val undo = pending.filter { it.kind == kind }
        if (undo.isNotEmpty()) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(undo, key = { it.id }) { entry ->
                    FilledTonalButton({ ui.attempt { ui.repo.undo(entry) } }, contentPadding = PaddingValues(horizontal = 12.dp)) {
                        Text(entry.name, Modifier.widthIn(max = 108.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("  撤销", color = colors.primary)
                    }
                }
            }
        }
        if (rows.isEmpty()) Text(
            if (query.isNotBlank()) "没有匹配结果" else if (notice) "在这里写下短句，拍餐时一起查看。" else "在上方添加${page.label}",
            Modifier.padding(vertical = 16.dp), color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
        )
        // Keep the gesture on the list so that the initial row may scroll off screen.
        val reorder = if (!notice || editing != null) Modifier else Modifier.pointerInput(ids) {
            awaitEachGesture {
                val start = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                if (start.position.x > 44.dp.toPx()) return@awaitEachGesture
                val item = list.layoutInfo.visibleItemsInfo.find {
                    start.position.y.toInt() in it.offset until it.offset + it.size
                } ?: return@awaitEachGesture
                val id = ids.getOrNull(item.index) ?: return@awaitEachGesture
                // Claim a vertical drag on the handle before the lazy list consumes touch slop.
                // Ordinary rows retain native scrolling and horizontal swipe-to-delete.
                try {
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        if (event.changes.size != 1) break
                        val change = event.changes.first()
                        if (change.id != start.id || change.isConsumed) break
                        if (!change.pressed) {
                            if (drag == id) {
                                change.consume()
                                val end = list.layoutInfo.visibleItemsInfo.minByOrNull {
                                    abs(it.offset + it.size / 2 - change.position.y)
                                }?.index ?: target
                                move(id, end)
                            }
                            break
                        }
                        if (drag == null) {
                            val shift = change.position - start.position
                            if (abs(shift.x) > viewConfiguration.touchSlop && abs(shift.x) > abs(shift.y)) break
                            if (abs(shift.y) < viewConfiguration.touchSlop) continue
                            target = item.index
                            drag = id
                        }
                        y = change.position.y
                        change.consume()
                    }
                } finally { drag = null }
            }
        }
        LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false)
            .clip(RoundedCornerShape(16.dp)).then(reorder), state = list) {
            itemsIndexed(rows, key = { _, row -> row.id }) { index, row ->
                val editingRow = editing?.takeIf { it.id == row.id }
                if (editingRow != null) {
                    QuickEntry(page, editingRow, ::save)
                    TextButton({ editing = null; focus.clearFocus() }) { Text("取消编辑") }
                } else {
                    val name = if (row is DietItem) row.name else (row as DietNotice).text
                    fun remove() = ui.attempt { ui.repo.deferDelete(row) }
                    SwipeRow(row, ::remove) {
                        if (drag != null && index == target) HorizontalDivider(thickness = 2.dp, color = colors.primary)
                        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                            .background(if (drag == row.id) colors.primaryContainer else colors.surface),
                            verticalAlignment = Alignment.CenterVertically) {
                            if (notice) Box(Modifier.size(42.dp).semantics {
                                customActions = buildList {
                                    if (index > 0) add(CustomAccessibilityAction("上移") { move(row.id, index - 1); true })
                                    if (index < rows.lastIndex) add(CustomAccessibilityAction("下移") { move(row.id, index + 1); true })
                                }
                            }, contentAlignment = Alignment.Center) {
                                Icon(Icons.Rounded.DragHandle, "拖动排序", tint = colors.onSurfaceVariant)
                            }
                            Row(Modifier.weight(1f).clickable { editing = row }.heightIn(min = 48.dp)
                                .padding(horizontal = 6.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                                if (row is DietItem) Text(row.safeAmount, Modifier.weight(1f),
                                    color = colors.primary, textAlign = TextAlign.End, style = MaterialTheme.typography.bodyMedium)
                            }
                            IconButton(::remove) {
                                Icon(Icons.Rounded.DeleteOutline, "删除$name", Modifier.size(20.dp), tint = colors.onSurfaceVariant)
                            }
                        }
                    }
                }
                if (index != rows.lastIndex) HorizontalDivider(thickness = 0.5.dp)
            }
        }
    }
}

@Composable
private fun SwipeRow(row: DietEntity, remove: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    var x by remember { mutableFloatStateOf(0f) }
    val colors = MaterialTheme.colorScheme
    Box(contentAlignment = Alignment.CenterEnd) {
        if (x < 0) Box(Modifier.matchParentSize().background(colors.errorContainer), contentAlignment = Alignment.CenterEnd) {
            Icon(Icons.Rounded.DeleteOutline, null, Modifier.padding(12.dp), tint = colors.onErrorContainer)
        }
        Column(Modifier.fillMaxWidth().graphicsLayer { translationX = x }.pointerInput(row) {
            detectHorizontalDragGestures(
                onDragCancel = { x = 0f },
                onDragEnd = {
                    if (-x > maxOf(90.dp.toPx(), size.width * 0.38f)) remove()
                    x = 0f
                },
            ) { change, distance ->
                x = (x + distance).coerceIn(-size.width.toFloat(), 0f)
                change.consume()
            }
        }, content = content)
    }
}

@Composable
private fun QuickEntry(
    page: MealPage, original: DietEntity?,
    save: (DietEntity?, String, String, () -> Unit) -> Unit,
) {
    val notice = page == MealPage.NOTICES
    val first = remember { FocusRequester() }
    val next = remember { FocusRequester() }
    var name by rememberSaveable(original?.id, page) {
        mutableStateOf((original as? DietItem)?.name ?: (original as? DietNotice)?.text.orEmpty())
    }
    var quantity by rememberSaveable(original?.id, page) { mutableStateOf((original as? DietItem)?.safeAmount.orEmpty()) }
    val valid = name.isNotBlank() && (notice || quantity.isNotBlank() || original != null)
    fun submit() {
        if (valid) save(original, name, quantity) { name = ""; quantity = ""; first.requestFocus() }
    }
    LaunchedEffect(original?.id) { if (original != null) first.requestFocus() }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        @Composable fun Field(value: String, label: String, requester: FocusRequester, last: Boolean, set: (String) -> Unit) {
            OutlinedTextField(value, set, Modifier.weight(1f).focusRequester(requester),
                label = { Text(label, maxLines = 1, style = MaterialTheme.typography.labelMedium) },
                singleLine = true, textStyle = MaterialTheme.typography.bodyMedium, colors = warmStudioTextFieldColors(),
                shape = RoundedCornerShape(12.dp),
                keyboardOptions = KeyboardOptions(imeAction = if (last) ImeAction.Done else ImeAction.Next),
                keyboardActions = KeyboardActions(onNext = { next.requestFocus() }, onDone = { submit() }))
        }
        Field(name, if (notice) "注意事项" else "名称", first, notice) { name = it }
        if (!notice) Field(quantity, "单餐量", next, true) { quantity = it }
        FilledIconButton(::submit, enabled = valid, shape = RoundedCornerShape(12.dp)) {
            if (original == null) Icon(Icons.Rounded.Add, "添加${page.label}")
            else Icon(Icons.Rounded.Check, "保存修改")
        }
    }
}
