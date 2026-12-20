package com.self.phonetodo.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.toolbox.coreui.GlyphCanvas
import com.self.toolbox.coreui.drawTick
import com.self.toolbox.coreui.glyphStroke
import kotlin.math.PI
import kotlin.math.sin

private val pivot = Offset(12f, 12f)

@Composable
internal fun AddGlyph(
    open: Boolean,
    description: String?,
    modifier: Modifier = Modifier.size(18.dp),
    tint: Color = LocalContentColor.current,
) {
    val angle by animateFloatAsState(if (open) 45f else 0f, TodoMotion.Settle, label = "add")
    GlyphCanvas(if (description == null) modifier else modifier.semantics { contentDescription = description }) {
        rotate(angle, pivot) {
            drawLine(tint, Offset(4f, 12f), Offset(20f, 12f), 2f, StrokeCap.Round)
            drawLine(tint, Offset(12f, 4f), Offset(12f, 20f), 2f, StrokeCap.Round)
        }
    }
}

@Composable
internal fun FocusGlyph(running: Boolean, tint: Color, size: Dp = 16.dp) {
    // The timer stops and records a session. Its destination is a square, never a pause symbol.
    val progress by animateFloatAsState(if (running) 1f else 0f, tween(220), label = "focus")
    GlyphCanvas(Modifier.size(size)) {
        val p = progress
        val left = 6f
        val right = 20f - 2f * p
        val top = 4f + 2f * p
        val tip = 12f - 6f * p
        val shape = Path().apply {
            moveTo(left, top)
            lineTo(right, tip)
            lineTo(right, 24f - tip)
            lineTo(left, 24f - top)
            close()
        }
        drawPath(shape, tint)
        drawPath(shape, tint, style = glyphStroke)
    }
}

@Composable
internal fun PinGlyph(pinned: Boolean, tint: Color, modifier: Modifier = Modifier.size(16.dp)) {
    val phase by animateFloatAsState(if (pinned) 1f else 0f, TodoMotion.Settle, label = "pin")
    PinDrawing({ phase }, tint, modifier)
}

@Composable
internal fun PinDrawing(phase: () -> Float, tint: Color, modifier: Modifier) {
    GlyphCanvas(modifier) {
        val p = phase()
        translate(top = -2.2f * sin(PI * p).toFloat()) {
            rotate(34f * (1f - p), pivot) {
                val head = Path().apply {
                    moveTo(6f, 3f)
                    lineTo(18f, 3f)
                    lineTo(16f, 6f)
                    lineTo(16f, 10f)
                    quadraticTo(19f, 12f, 19f, 14.5f)
                    lineTo(5f, 14.5f)
                    quadraticTo(5f, 12f, 8f, 10f)
                    lineTo(8f, 6f)
                    close()
                }
                drawPath(head, tint, alpha = p.coerceIn(0f, 1f))
                drawPath(head, tint, style = glyphStroke)
                drawLine(tint, Offset(12f, 14.5f), Offset(12f, 21f), 1.9f, StrokeCap.Round)
            }
        }
    }
}

@Composable
internal fun ReadGlyph(read: Boolean, tint: Color, check: Color) {
    val phase by animateFloatAsState(if (read) 1f else 0f, tween(215), label = "read")
    GlyphCanvas(Modifier.size(13.dp)) {
        val p = phase
        translate(top = -2f * sin(PI * p).toFloat()) {
            val ribbon = Path().apply {
                moveTo(5f, 21f)
                lineTo(5f, 5f)
                quadraticTo(5f, 3f, 7f, 3f)
                lineTo(17f, 3f)
                quadraticTo(19f, 3f, 19f, 5f)
                lineTo(19f, 21f)
                lineTo(12f, 17f)
                close()
            }
            drawPath(ribbon, tint, alpha = p)
            drawPath(ribbon, tint, style = glyphStroke)
            translate(top = -2f) {
                scale(.68f, pivot) { drawTick((p - .26f) / .74f, check) }
            }
        }
    }
}

@Composable
internal fun ReminderGlyph(enabled: Boolean, tint: Color, modifier: Modifier, ring: Boolean) {
    val phase by animateFloatAsState(if (enabled) 1f else 0f, tween(280), label = "bell")
    GlyphCanvas(modifier) {
        val p = phase
        val sway = if (enabled && ring) 21f * sin(p * 3.5f * PI).toFloat() * (1f - p) else 0f
        rotate(sway, Offset(12f, 4f)) {
            drawPath(Path().apply {
                moveTo(4f, 17f)
                quadraticTo(6f, 14f, 6f, 10f)
                cubicTo(6f, 2f, 18f, 2f, 18f, 10f)
                quadraticTo(18f, 14f, 20f, 17f)
                close()
            }, tint, style = glyphStroke)
            drawLine(tint, Offset(12f, 3f), Offset(12f, 4f), 1.9f, StrokeCap.Round)
            drawLine(tint, Offset(10.5f, 20f), Offset(13.5f, 20f), 1.9f, StrokeCap.Round)
            if (p < 1f) drawLine(tint, Offset(3f, 3f), Offset(21f, 21f), 2f, StrokeCap.Round, alpha = 1f - p)
        }
    }
}
