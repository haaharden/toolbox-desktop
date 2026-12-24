package com.self.toolbox.coreui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale

val glyphStroke = Stroke(width = 1.9f, cap = StrokeCap.Round, join = StrokeJoin.Round)

/** Artwork uses a 24-unit square. Layout and touch bounds stay with the caller. */
@Composable
fun GlyphCanvas(modifier: Modifier, draw: DrawScope.() -> Unit) {
    Canvas(modifier) {
        scale(size.minDimension / 24f, Offset.Zero, draw)
    }
}

/** Trace each leg at the same speed. Reversing progress unwrites the stroke. */
fun DrawScope.drawTick(progress: Float, tint: Color) {
    if (progress <= 0f) return
    val t = progress.coerceAtMost(1f)
    val first = (t / .345f).coerceAtMost(1f)
    val second = ((t - .345f) / .655f).coerceAtLeast(0f)
    drawPath(Path().apply {
        moveTo(5f, 12f)
        lineTo(5f + 5f * first, 12f + 5f * first)
        if (second > 0f) lineTo(10f + 9f * second, 17f - 10f * second)
    }, tint, style = glyphStroke)
}

/** Only the active operation owns a clock. An unreported result returns to idle. */
@Composable
fun SyncGlyph(
    busy: Boolean,
    tint: Color,
    modifier: Modifier,
    success: Boolean = false,
    failed: Boolean = false,
    cloud: Boolean = false,
) {
    val spinning = if (busy) rememberInfiniteTransition(label = "sync").animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(940, easing = LinearEasing)),
        label = "rotation",
    ) else null
    val complete = success && !busy && !failed
    val tick by animateFloatAsState(if (complete) 1f else 0f, tween(220), label = "sync result")
    GlyphCanvas(modifier) {
        if (complete) {
            drawTick(tick, tint)
        } else if (busy || !cloud && !failed) {
            rotate(spinning?.value ?: 0f, Offset(12f, 12f)) {
                repeat(2) { half ->
                    rotate(180f * half, Offset(12f, 12f)) {
                        drawArc(tint, 196f, 131f, false, Offset(4f, 4f), Size(16f, 16f), style = glyphStroke)
                        drawPath(Path().apply {
                            moveTo(18.9f, 3f)
                            lineTo(18.9f, 8f)
                            lineTo(14f, 8f)
                        }, tint, style = glyphStroke)
                    }
                }
            }
        } else {
            drawPath(Path().apply {
                moveTo(7f, 19f)
                cubicTo(1f, 19f, .5f, 10f, 6f, 9f)
                cubicTo(7.5f, 2f, 17.5f, 3f, 18f, 10f)
                cubicTo(23.8f, 10.4f, 23f, 19f, 18f, 19f)
                close()
            }, tint, style = glyphStroke)
            if (failed) {
                drawLine(tint, Offset(12f, 9f), Offset(12f, 12.2f), 1.9f, StrokeCap.Round)
                drawCircle(tint, 1f, Offset(12f, 15.4f))
            }
        }
    }
}
