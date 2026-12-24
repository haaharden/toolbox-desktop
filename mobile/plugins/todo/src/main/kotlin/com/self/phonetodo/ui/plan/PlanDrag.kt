package com.self.phonetodo.ui.plan

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitLongPressOrCancellation
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.model.Plan
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.studioColors
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

internal data class DragTarget(val drop: PlanDrop, val count: Int, val line: Offset? = null, val width: Float = 0f)

internal fun LaneId.indent(depth: Int): Int = depth.coerceAtMost(8) * 11

internal fun edgeScroll(x: Float, y: Float, width: Int, height: Int, density: Float): Float {
    if (x !in 0f..width.toFloat() || y !in 0f..height.toFloat()) return 0f
    val edge = minOf(48 * density, height / 4f)
    return when {
        y < edge -> y - edge
        y > height - edge -> y - height + edge
        else -> 0f
    } * .16f
}

/** Use the same viewport and measured cells for long-press, preview and release. */
internal class PlanDrag(val scroll: LazyListState) {
    val viewport get() = scroll.layoutInfo.viewportSize
    var source by mutableStateOf<PlanRowId?>(null)
    var target by mutableStateOf<DragTarget?>(null)
    var point by mutableStateOf(Offset.Zero)
    var moved by mutableStateOf(false)
    private var lastMove: PlanMove? = null
    private var count = 0

    fun clear() {
        source = null
        target = null
        moved = false
        lastMove = null
    }

    private fun hit(position: Offset, density: Float) = scroll.layoutInfo.visibleItemsInfo.firstOrNull {
        position.x >= 12 * density && position.x < viewport.width - 12 * density &&
            position.y >= 0 && position.y < viewport.height &&
            position.y >= it.offset && position.y < it.offset + it.size
    }

    fun sourceAt(position: Offset, board: BoardList, density: Float): PlanRowId? {
        val info = hit(position, density) ?: return null
        return board.measured(info.index, info.key)?.rowId
    }

    fun resolve(
        plans: List<Plan>,
        lanes: Map<LaneId, PlanLane>,
        board: BoardList,
        density: Float,
    ): DragTarget? {
        val from = source ?: return null
        if (!moved) return null
        val info = hit(point, density) ?: return null
        val cell = board.measured(info.index, info.key) ?: return null
        val lane = lanes[cell.lane] ?: return null
        var line: Offset? = null
        var width = 0f
        val drop = when (cell.part) {
            BoardPart.PERIOD -> from.backgroundDrop(lane.key, root = point.x >= viewport.width - 84 * density)
            BoardPart.ROOT -> if (lane.plans.isEmpty()) from.backgroundDrop(lane.key, root = true) else null
            BoardPart.ROW -> {
                val fraction = (point.y - info.offset) / info.size
                val x = point.x / density - 12
                val rowDepth = requireNotNull(cell.row).depth
                val depth = if (x > lane.key.indent(rowDepth) + 16) rowDepth
                    else ((x - 8f) / lane.key.indent(1)).toInt().coerceAtLeast(0)
                val hit = lane.rowDrop(from, board.visible.getValue(lane.key), cell.index, fraction, depth)
                    ?: return null
                if (hit.kind == DropKind.GAP) {
                    val y = if (fraction < 0.5f) info.offset else info.offset + info.size
                    if (y !in 0..viewport.height) return null
                    line = Offset(density * (lane.key.indent(hit.depth) + 15), y.toFloat())
                    width = viewport.width - line.x - 15 * density
                }
                hit
            }
            else -> null
        } ?: return null
        if (lastMove != drop.move) {
            count = planMoveCount(plans, drop.move)
            lastMove = drop.move
        }
        return if (count > 0) DragTarget(drop, count, line, width) else null
    }
}

@Composable
internal fun DragViewport(
    drag: PlanDrag,
    scroll: LazyListState,
    plans: List<Plan>,
    lanes: Map<LaneId, PlanLane>,
    board: BoardList,
    onExpand: (PlanRowId) -> Unit,
    onMove: (PlanMove) -> Unit,
    onInvalid: () -> Unit,
    content: @Composable () -> Unit,
) {
    val view = LocalView.current
    val density = LocalDensity.current.density
    val focus = remember { FocusRequester() }
    val currentRows by rememberUpdatedState(board)
    val commit by rememberUpdatedState(onMove)
    val invalid by rememberUpdatedState(onInvalid)
    val source = drag.source
    BackHandler(enabled = source != null) { drag.clear() }
    LaunchedEffect(source) {
        if (source == null) return@LaunchedEffect
        while (drag.source != null) {
            withFrameNanos { }
            if (!drag.moved) continue
            val delta = edgeScroll(drag.point.x, drag.point.y, drag.viewport.width, drag.viewport.height, density)
            if (delta != 0f) scroll.scrollBy(delta)
            drag.target = drag.resolve(plans, lanes, currentRows, density)
        }
    }
    val inside = drag.target?.drop?.takeIf { it.kind == DropKind.INTO }?.move
    LaunchedEffect(inside) {
        val id = inside?.parentId ?: return@LaunchedEffect
        delay(400)
        onExpand(PlanRowId(LaneId(inside.to), id))
    }
    Box(
        Modifier.fillMaxSize()
            .onPreviewKeyEvent {
                if (it.key == Key.Escape && drag.source != null) { drag.clear(); true } else false
            }
            .focusRequester(focus).focusable()
            .pointerInput(plans, drag, density) {
                awaitEachGesture {
                    // Let child click handlers see DOWN first. The long-press detector must start
                    // with the next event, not reinterpret the child's consumed DOWN as a cancel.
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Main)
                    val id = drag.sourceAt(down.position, currentRows, density) ?: return@awaitEachGesture
                    val held = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
                    if (drag.sourceAt(held.position, currentRows, density) != id) return@awaitEachGesture
                    focus.requestFocus()
                    TodoHaptics.confirm(view)
                    drag.source = id
                    drag.point = held.position
                    try {
                        // Intercept the release before checkbox/disclosure handlers, even without a drag.
                        while (true) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            val change = event.changes.singleOrNull() ?: break
                            if (change.id != held.id || change.isConsumed) break
                            change.consume()
                            if (drag.source == null) break
                            drag.point = change.position
                            if ((change.position - held.position).getDistance() >= viewConfiguration.touchSlop) {
                                drag.moved = true
                            }
                            if (!change.pressed) {
                                val release = drag.resolve(plans, lanes, currentRows, density)
                                if (release != null && release.drop == drag.target?.drop) commit(release.drop.move)
                                else if (drag.moved) invalid()
                                break
                            }
                            drag.target = drag.resolve(plans, lanes, currentRows, density)
                        }
                    } finally {
                        drag.clear()
                    }
                }
            },
    ) {
        content()
        if (source != null) DragPreview(drag)
    }
}

@Composable
private fun DragPreview(drag: PlanDrag) {
    val accent = MaterialTheme.studioColors.terracotta
    val hit = drag.target
    val move = hit?.drop?.move
    val label = when {
        !drag.moved -> "拖至主题或行间"
        move == null -> "无法移至此处"
        else -> {
            val place = when (hit.drop.kind) {
                DropKind.PERIOD -> " · 保留路径"
                DropKind.ROOT -> " · 顶层"
                else -> ""
            }
            "移至${if (move.to == "now") "当前" else "未来"}$place · ${hit.count} 项"
        }
    }
    Box(Modifier.fillMaxSize().drawBehind {
        hit?.line?.let { start ->
            drawLine(accent, start, start + Offset(hit.width, 0f), 1.5.dp.toPx(), StrokeCap.Round)
            drawCircle(accent, 2.5.dp.toPx(), start)
        }
    }) {
        Surface(
            Modifier.offset {
                val p = drag.point
                val x = (p.x - 72.dp.toPx()).coerceIn(0f, (drag.viewport.width - 172.dp.toPx()).coerceAtLeast(0f))
                val y = if (p.y < 74.dp.toPx()) p.y + 32.dp.toPx() else p.y - 68.dp.toPx()
                IntOffset(x.roundToInt(), y.roundToInt())
            },
            shape = RoundedCornerShape(12.dp), shadowElevation = 3.dp,
            color = MaterialTheme.colorScheme.inverseSurface, contentColor = MaterialTheme.colorScheme.inverseOnSurface,
        ) {
            Text(label, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
        }
    }
}
