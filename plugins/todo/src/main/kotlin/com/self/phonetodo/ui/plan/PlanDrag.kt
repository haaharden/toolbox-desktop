package com.self.phonetodo.ui.plan

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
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
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.model.Plan
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.studioColors
import kotlinx.coroutines.delay
import kotlin.math.roundToInt

internal data class DragTarget(val drop: PlanDrop, val count: Int, val line: Offset? = null, val width: Float = 0f)

internal fun LaneId.indent(depth: Int): Int =
    if (stage == "later") depth.coerceAtMost(4) * 6 else depth.coerceAtMost(8) * 11

/** Coordinates are read against the viewport every frame, including while the finger is stationary. */
internal class PlanDrag {
    lateinit var viewport: LayoutCoordinates
    val columns = mutableMapOf<LaneId, LayoutCoordinates>()
    val roots = mutableMapOf<LaneId, LayoutCoordinates>()
    val rows = mutableMapOf<PlanRowId, LayoutCoordinates>()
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

    fun bounds(coords: LayoutCoordinates?): Rect? {
        if (coords == null || !coords.isAttached || !viewport.isAttached) return null
        return Rect(viewport.localPositionOf(coords, Offset.Zero), coords.size.toSize())
    }

    fun sourceAt(position: Offset): PlanRowId? =
        rows.entries.firstOrNull { bounds(it.value)?.contains(position) == true }?.key

    fun resolve(
        plans: List<Plan>,
        lanes: Map<LaneId, PlanLane>,
        visible: Map<LaneId, List<PlanRow>>,
        density: Float,
    ): DragTarget? {
        val from = source ?: return null
        if (!moved || point.y !in 0f..viewport.size.height.toFloat()) return null
        val lane = lanes.values.firstOrNull { bounds(columns[it.key])?.contains(point) == true } ?: return null
        if (lane.key.group != from.lane.group) return null
        val items = visible.getValue(lane.key)
        var line: Offset? = null
        var width = 0f
        val index = items.indexOfFirst {
            bounds(rows[PlanRowId(lane.key, it.plan.id)])?.contains(point) == true
        }
        val drop = if (index < 0) {
            from.backgroundDrop(lane.key, bounds(roots[lane.key])?.contains(point) == true)
        } else {
            val rect = bounds(rows[PlanRowId(lane.key, items[index].plan.id)]) ?: return null
            val fraction = (point.y - rect.top) / rect.height
            // Over the title, follow the touched row. The left gutter selects a shallower insertion.
            val x = (point.x - rect.left) / density
            val rowDepth = items[index].depth
            val depth = if (x > lane.key.indent(rowDepth) + 16) rowDepth
                else ((x - 8f) / lane.key.indent(1)).toInt().coerceAtLeast(0)
            val hit = lane.rowDrop(from, items, index, fraction, depth) ?: return null
            if (hit.kind == DropKind.GAP) {
                val x = rect.left + density * (lane.key.indent(hit.depth) + 3)
                line = Offset(x, if (fraction < 0.5f) rect.top else rect.bottom)
                width = minOf(76 * density, rect.right - x - 3 * density)
            }
            hit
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
    scroll: ScrollState,
    plans: List<Plan>,
    lanes: Map<LaneId, PlanLane>,
    visible: Map<LaneId, List<PlanRow>>,
    onExpand: (PlanRowId) -> Unit,
    onMove: (PlanMove) -> Unit,
    content: @Composable () -> Unit,
) {
    val view = LocalView.current
    val density = LocalDensity.current.density
    val focus = remember { FocusRequester() }
    val currentRows by rememberUpdatedState(visible)
    val commit by rememberUpdatedState(onMove)
    val source = drag.source
    BackHandler(enabled = source != null) { drag.clear() }
    LaunchedEffect(source) {
        if (source == null) return@LaunchedEffect
        while (drag.source != null) {
            withFrameNanos { }
            if (!drag.moved) continue
            val y = drag.point.y
            val edge = 48 * density
            val height = drag.viewport.size.height
            val delta = when {
                y < edge -> y - edge
                y > height - edge -> y - height + edge
                else -> 0f
            }
            if (delta != 0f) scroll.scrollBy(delta.coerceIn(-edge, edge) * .16f)
            drag.target = drag.resolve(plans, lanes, currentRows, density)
        }
    }
    val inside = drag.target?.drop?.takeIf { it.kind == DropKind.INTO }?.move
    LaunchedEffect(inside) {
        val id = inside?.parentId ?: return@LaunchedEffect
        delay(400)
        onExpand(PlanRowId(LaneId(inside.to, inside.group), id))
    }
    Box(
        Modifier.fillMaxSize().onGloballyPositioned { drag.viewport = it }
            .onPreviewKeyEvent {
                if (it.key == Key.Escape && drag.source != null) { drag.clear(); true } else false
            }
            .focusRequester(focus).focusable()
            .pointerInput(plans, drag) {
                awaitEachGesture {
                    // Let child click handlers see DOWN first. The long-press detector must start
                    // with the next event, not reinterpret the child's consumed DOWN as a cancel.
                    val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Main)
                    val id = drag.sourceAt(down.position) ?: return@awaitEachGesture
                    val held = awaitLongPressOrCancellation(down.id) ?: return@awaitEachGesture
                    if (drag.sourceAt(held.position) != id) return@awaitEachGesture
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
                                drag.resolve(plans, lanes, currentRows, density)?.let { commit(it.drop.move) }
                                break
                            }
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
                val x = (p.x - 72.dp.toPx()).coerceIn(0f, (drag.viewport.size.width - 172.dp.toPx()).coerceAtLeast(0f))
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
