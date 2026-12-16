package com.self.phonetodo.ui.plan

import androidx.activity.compose.BackHandler
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.PlanMoveUndo
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.model.Plan
import com.self.phonetodo.ui.components.SubtaskCheckbox
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.habitAccentColor
import com.self.phonetodo.ui.theme.studioColors
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

internal class PlanActions(
    val edit: (Plan, String) -> Unit,
    val delete: (Plan) -> Unit,
    val pin: (Plan, LaneId) -> Unit,
    val toggle: (String) -> Unit,
    val send: (Plan) -> Unit,
    val move: (PlanMove) -> PlanMoveUndo?,
    val undo: (PlanMoveUndo) -> Boolean,
)

@Composable
internal fun PlanBoard(
    plans: List<Plan>,
    lanes: Map<LaneId, PlanLane>,
    expandSubplans: Boolean,
    actions: PlanActions,
    header: @Composable () -> Unit,
    footer: @Composable () -> Unit,
) {
    val view = LocalView.current
    val scroll = rememberScrollState()
    val drag = remember { PlanDrag() }
    val originals = remember(plans) { plans.associateBy(Plan::id) }
    val collapse = remember(expandSubplans) { mutableStateMapOf<PlanRowId, Boolean>() }
    val visible by remember(lanes, collapse) {
        derivedStateOf {
            lanes.mapValues { (key, lane) ->
                lane.rows { collapse[PlanRowId(key, it.id)] ?: (!it.isTheme && !expandSubplans) }
            }
        }
    }
    var menu by remember { mutableStateOf<PlanRowId?>(null) }
    var manager by remember { mutableStateOf<LaneId?>(null) }
    var reveal by remember { mutableStateOf<PlanRowId?>(null) }
    var highlight by remember { mutableStateOf<PlanRowId?>(null) }
    var undo by remember { mutableStateOf<PlanMoveUndo?>(null) }
    var feedback by remember { mutableStateOf("") }

    fun move(request: PlanMove) {
        val count = planMoveCount(plans, request)
        if (count == 0) return
        val result = actions.move(request) ?: return
        val target = LaneId(request.to, request.group)
        menu = null
        undo = result
        feedback = "已移至${target.label} · $count 项"
        reveal = PlanRowId(target, request.id)
        TodoHaptics.confirm(view)
    }

    LaunchedEffect(undo, feedback) {
        if (feedback.isNotBlank()) {
            delay(if (undo == null) 2000 else 7000)
            feedback = ""
            undo = null
        }
    }
    LaunchedEffect(menu, lanes) {
        val row = menu ?: return@LaunchedEffect
        if (lanes[row.lane]?.byId?.containsKey(row.id) != true) menu = null
    }
    LaunchedEffect(reveal, lanes) {
        val row = reveal ?: return@LaunchedEffect
        val lane = lanes.getValue(row.lane)
        if (row.id !in lane.byId) return@LaunchedEffect
        for (parent in lane.ancestors(row.id)) collapse[PlanRowId(row.lane, parent.id)] = false
        collapse[row] = false
        withFrameNanos { }
        withFrameNanos { }
        drag.bounds(drag.rows[row])?.let { bounds ->
            if (bounds.top < 0 || bounds.bottom > drag.viewport.size.height - bounds.height) {
                scroll.scrollTo((scroll.value + bounds.top - bounds.height).roundToInt().coerceAtLeast(0))
            }
        }
        highlight = row
        reveal = null
    }
    LaunchedEffect(highlight) {
        if (highlight != null) { delay(1250); highlight = null }
    }

    val groups = lanes.keys.map { it.group }.distinct()
    Box(Modifier.fillMaxSize()) {
        DragViewport(drag, scroll, plans, lanes, visible, { collapse[it] = false }, ::move) {
            Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = 10.dp, vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                header()
                groups.forEach { group ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(if (group == "company") "公司" else "个人", style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        HorizontalDivider(Modifier.weight(1f), thickness = .5.dp)
                    }
                    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        for (stage in listOf("now", "later")) {
                            val key = LaneId(stage, group)
                            val lane = lanes.getValue(key)
                            key(key) {
                                PlanColumn(
                                    modifier = Modifier.weight(if (stage == "now") .67f else .33f).fillMaxHeight(),
                                    lane = lane, other = lanes.getValue(key.opposite()), rows = visible.getValue(key),
                                    originals = originals, drag = drag, highlight = highlight, actions = actions,
                                    isCollapsed = { collapse[it] ?: (lane.byId[it.id]?.isTheme == false && !expandSubplans) },
                                    toggle = { id, next -> collapse[id] = next },
                                    moveMenu = { menu = it },
                                    manage = { manager = key },
                                    jump = { reveal = it },
                                    add = { parent, theme ->
                                        parent?.let { collapse[PlanRowId(key, it.id)] = false }
                                        actions.edit(newChild(key, parent, theme), stage)
                                    },
                                )
                            }
                        }
                    }
                }
                footer()
                Spacer(Modifier.height(36.dp))
            }
        }
        if (feedback.isNotEmpty() && drag.source == null) {
            Surface(Modifier.align(Alignment.BottomCenter).padding(bottom = 6.dp), shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.inverseSurface, contentColor = MaterialTheme.colorScheme.inverseOnSurface) {
                Row(Modifier.padding(horizontal = 14.dp).heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(feedback, style = MaterialTheme.typography.labelLarge)
                    undo?.let { position ->
                        TextButton(onClick = {
                            feedback = if (actions.undo(position)) "已撤销移动" else "位置已变更，无法撤销"
                            undo = null
                        }) { Text("撤销", color = MaterialTheme.colorScheme.inversePrimary) }
                    }
                }
            }
        }
        manager?.let { key ->
            val lane = lanes.getValue(key)
            val themes = remember(lane) { lane.themeChoices(emptySet()) }
            BackHandler { manager = null }
            Surface(Modifier.fillMaxSize()) {
                Column(Modifier.padding(horizontal = 14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("管理主题 · ${key.label}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        TextButton(onClick = {
                            manager = null
                            actions.edit(Plan(id = "", title = "", planGroup = key.group), key.stage)
                        }) { Text("新建主题") }
                        TextButton(onClick = { manager = null }) { Text("关闭") }
                    }
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        themes.rows { collapse[PlanRowId(key, it.id)] == true }.forEach { row ->
                            val plan = row.plan
                            val original = originals.getValue(plan.id)
                            val id = PlanRowId(key, plan.id)
                            val collapsed = collapse[id] == true
                            key(id) {
                                BoardRow(row, key, Modifier, shared = false, selected = false,
                                    collapsed = collapsed, childCount = themes.children[plan.id].orEmpty().size,
                                    onToggle = { collapse[id] = !collapsed },
                                    onEdit = { actions.edit(original, key.stage) }, onDone = {},
                                    onMove = { manager = null; menu = id }, onJump = {},
                                    onPin = { actions.pin(original, key) },
                                    onDelete = { actions.delete(original) }, onSend = {},
                                    onAdd = { theme ->
                                        collapse[id] = false
                                        actions.edit(newChild(key, plan, theme), key.stage)
                                    })
                            }
                        }
                        if (themes.plans.isEmpty()) Text("暂无主题", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
        menu?.let { MovePlanMenu(it, lanes, plans, onDismiss = { menu = null }, onMove = ::move) }
    }
}

@Composable
private fun PlanColumn(
    modifier: Modifier,
    lane: PlanLane,
    other: PlanLane,
    rows: List<PlanRow>,
    originals: Map<String, Plan>,
    drag: PlanDrag,
    highlight: PlanRowId?,
    actions: PlanActions,
    isCollapsed: (PlanRowId) -> Boolean,
    toggle: (PlanRowId, Boolean) -> Unit,
    moveMenu: (PlanRowId) -> Unit,
    manage: () -> Unit,
    jump: (PlanRowId) -> Unit,
    add: (Plan?, Boolean) -> Unit,
) {
    val key = lane.key
    val compact = key.stage == "later"
    val studio = MaterialTheme.studioColors
    val colors = MaterialTheme.colorScheme
    val drop = drag.target?.drop?.takeIf { it.move.to == key.stage && it.move.group == key.group }
    val active = drag.source?.lane?.group == key.group
    val quiet = colors.onSurfaceVariant
    val tint = studio.terracotta.copy(alpha = .13f)
    val count = remember(lane) { lane.plans.count { !it.isTheme } }
    Column(modifier.background(if (compact) studio.surfaceSubtle else Color.Transparent, RoundedCornerShape(12.dp))
        .onGloballyPositioned { drag.columns[key] = it }.padding(horizontal = 2.dp)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 36.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(key.label, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold,
                color = if (compact && drop?.kind != DropKind.PERIOD) quiet else studio.terracotta,
                modifier = Modifier.background(if (drop?.kind == DropKind.PERIOD) tint else Color.Transparent,
                    RoundedCornerShape(6.dp)).padding(horizontal = 4.dp, vertical = 3.dp))
            Text("$count", style = MaterialTheme.typography.labelSmall, maxLines = 1,
                color = quiet, modifier = Modifier.weight(1f))
            Box {
                var show by remember { mutableStateOf(false) }
                SmallAction(Icons.Rounded.Add, "添加${key.label}主题或规划") { show = true }
                DropdownMenu(expanded = show, onDismissRequest = { show = false }) {
                    DropdownMenuItem(text = { Text("新建主题") }, onClick = { show = false; add(null, true) })
                    DropdownMenuItem(text = { Text("新建自由规划") }, onClick = { show = false; add(null, false) })
                    DropdownMenuItem(text = { Text("管理主题") }, onClick = { show = false; manage() })
                }
            }
        }
        rows.forEach { row ->
            val plan = row.plan
            val id = PlanRowId(key, plan.id)
            val original = originals[plan.id] ?: return@forEach
            key(id) {
                DisposableEffect(id) { onDispose { drag.rows.remove(id) } }
                val children = lane.children[plan.id].orEmpty()
                BoardRow(
                    row = row, lane = key, modifier = Modifier.onGloballyPositioned { drag.rows[id] = it },
                    shared = plan.isTheme && other.byId[plan.id]?.isTheme == true,
                    selected = highlight == id || drag.source == id ||
                        (drop?.kind == DropKind.INTO && drop.move.parentId == plan.id),
                    collapsed = isCollapsed(id), childCount = children.size,
                    onToggle = { toggle(id, !isCollapsed(id)) },
                    onEdit = { actions.edit(original, key.stage) },
                    onDone = { actions.toggle(original.id) },
                    onMove = { moveMenu(id) },
                    onJump = { jump(PlanRowId(other.key, id.id)) },
                    onPin = { actions.pin(original, key) },
                    onDelete = { actions.delete(original) },
                    onSend = { actions.send(original) },
                    onAdd = { add(plan, it) },
                )
            }
        }
        Box(Modifier.fillMaxWidth().height(30.dp).onGloballyPositioned { drag.roots[key] = it },
            contentAlignment = Alignment.CenterStart) {
            if (active) Text("↳ 顶层", style = MaterialTheme.typography.labelSmall,
                color = if (drop?.kind == DropKind.ROOT) studio.terracotta else quiet,
                modifier = Modifier.background(if (drop?.kind == DropKind.ROOT) tint else Color.Transparent,
                    RoundedCornerShape(6.dp)).padding(horizontal = 5.dp, vertical = 2.dp))
            else if (rows.isEmpty()) Text("暂无规划", style = MaterialTheme.typography.labelSmall,
                color = quiet, modifier = Modifier.padding(start = 4.dp))
        }
        Box(Modifier.fillMaxWidth().heightIn(min = 32.dp).weight(1f), contentAlignment = Alignment.TopStart) {
            if (active && drag.source?.lane != key) Text("保留路径",
                color = if (drop?.kind == DropKind.PERIOD) studio.terracotta else quiet,
                style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(start = 4.dp))
        }
    }
}

@Composable
private fun SmallAction(icon: ImageVector, label: String, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val hover by interaction.collectIsHoveredAsState()
    Box(Modifier.size(28.dp, 34.dp).clickable(interaction, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center) {
        Icon(icon, label, Modifier.size(17.dp), if (hover) MaterialTheme.studioColors.terracotta else tint)
    }
}

@Composable
private fun BoardRow(
    row: PlanRow, lane: LaneId, modifier: Modifier, shared: Boolean, selected: Boolean,
    collapsed: Boolean, childCount: Int, onToggle: () -> Unit, onEdit: () -> Unit,
    onDone: () -> Unit, onMove: () -> Unit, onJump: () -> Unit, onPin: () -> Unit,
    onDelete: () -> Unit, onSend: () -> Unit, onAdd: (Boolean) -> Unit,
) {
    val plan = row.plan
    val studio = MaterialTheme.studioColors
    val colors = MaterialTheme.colorScheme
    val theme = plan.isTheme
    val compact = lane.stage == "later"
    val done = plan.isCompleted()
    val pinned = row.depth == 0 && plan.pinned
    val line = if (studio.isDark) Color(0xFF4C4942) else Color(0xFFD5D0C8)
    val interaction = remember { MutableInteractionSource() }
    val hovered by interaction.collectIsHoveredAsState()
    val accent = habitAccentColor(plan.color, studio.isDark, studio.terracotta)
    val textColor by animateColorAsState(when {
        selected -> studio.terracotta
        done -> colors.onSurfaceVariant.copy(alpha = .66f)
        hovered || !theme -> colors.onSurface
        pinned -> accent
        else -> colors.onSurfaceVariant
    }, tween(150), label = "plan title")
    val detail = buildList {
        if (plan.milestones.isNotEmpty()) add("里程碑 ${plan.milestones.count { it.done }}/${plan.milestones.size}")
        if (plan.rewardPoints != 0) add("${plan.rewardPoints} 分")
    }.joinToString(" · ")
    val shift = lane.indent(row.depth)
    Row(modifier.fillMaxWidth().heightIn(min = 38.dp).hoverable(interaction)
        .drawBehind {
            if (row.depth == 0) return@drawBehind
            val step = lane.indent(1).dp.toPx()
            val x = shift.dp.toPx() - step / 2f
            val stroke = .8.dp.toPx()
            row.guides.forEachIndexed { i, through ->
                val guide = x - (row.depth - i - 1) * step
                if (through && guide > 0) drawLine(line, Offset(guide, 0f), Offset(guide, size.height), stroke)
            }
            val mid = size.height / 2f
            drawLine(line, Offset(x, 0f), Offset(x, if (row.last) mid else size.height), stroke)
            drawLine(line, Offset(x, mid), Offset(x + step, mid), stroke)
        }.padding(start = shift.dp), verticalAlignment = Alignment.CenterVertically) {
        if (theme) {
            val rotation by animateFloatAsState(if (collapsed || childCount == 0) 0f else 90f, tween(150), label = "branch")
            Box(Modifier.size(if (compact) 21.dp else 28.dp, 36.dp)
                .clickable(enabled = childCount > 0, onClick = onToggle), contentAlignment = Alignment.Center) {
                Icon(if (childCount == 0) Icons.Rounded.FiberManualRecord else Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                    if (childCount == 0) "主题" else if (collapsed) "展开" else "折叠",
                    Modifier.size(if (childCount == 0) 7.dp else 18.dp).rotate(rotation),
                    tint = if (hovered) studio.terracotta else accent)
            }
        } else SubtaskCheckbox(done, onDone, Modifier.width(if (compact) 25.dp else 32.dp))
        Column(Modifier.weight(1f).clickable(remember { MutableInteractionSource() }, indication = null, onClick = onEdit)
            .padding(vertical = 5.dp)) {
            Text(plan.title, color = textColor, style = if (compact) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyMedium,
                fontWeight = if (theme) FontWeight.SemiBold else FontWeight.Normal, maxLines = if (compact) 3 else 2,
                textDecoration = if (done) TextDecoration.LineThrough else null, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.background(if (selected) studio.terracotta.copy(alpha = .12f) else Color.Transparent, RoundedCornerShape(5.dp)))
            if (!theme && plan.note.isNotBlank()) Text(plan.note, style = MaterialTheme.typography.labelSmall,
                maxLines = 1, overflow = TextOverflow.Ellipsis, color = colors.onSurfaceVariant)
            if (detail.isNotEmpty()) Text(detail, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
            if (pinned) Text("已置顶", style = MaterialTheme.typography.labelSmall, color = studio.terracotta)
        }
        if (!theme && childCount > 0) Text("$childCount", Modifier.clickable(onClick = onToggle).padding(4.dp))
        if (shared && !compact) SmallAction(Icons.AutoMirrored.Rounded.ArrowForward, "定位未来同一主题", onClick = onJump)
        if (theme && !compact) SmallAction(Icons.Rounded.Add, "新增下级规划") { onAdd(false) }
        Column {
            if (shared && compact) SmallAction(Icons.AutoMirrored.Rounded.ArrowBack, "定位当前同一主题", onClick = onJump)
            Box {
                var menu by remember { mutableStateOf(false) }
                SmallAction(Icons.Rounded.MoreHoriz, "更多操作") { menu = true }
                DropdownMenu(menu, onDismissRequest = { menu = false }) {
                    @Composable fun action(label: String, click: () -> Unit) {
                        DropdownMenuItem(text = { Text(label) }, onClick = { menu = false; click() })
                    }
                    action("移动到…", onMove)
                    if (theme) {
                        action("新增规划") { onAdd(false) }
                        action("新增子主题") { onAdd(true) }
                        if (row.depth == 0) action(if (pinned) "取消置顶" else "置顶", onPin)
                    } else action("发送到今天", onSend)
                    action("编辑", onEdit)
                    action(if (theme) "删除主题，保留下级" else "删除", onDelete)
                }
            }
        }
    }
}
