package com.self.toolbox

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.unit.dp
import com.self.toolbox.coreui.GlyphCanvas
import com.self.toolbox.coreui.glyphStroke

@Composable
internal fun AppearanceGlyph(dark: Boolean, tint: Color) {
    val phase by animateFloatAsState(if (dark) 1f else 0f, tween(240), label = "daylight")
    GlyphCanvas(Modifier.size(21.dp)) {
        val p = phase
        val radius = 5f + 3.6f * p
        val center = Offset(12f, 12f)
        rotate(15f * p, center) {
            if (p < 1f) repeat(8) { i ->
                rotate(i * 45f, center) {
                    drawLine(tint, Offset(12f, 2f), Offset(12f, 4f - 2f * p),
                        1.9f, StrokeCap.Round, alpha = 1f - p)
                }
            }
            // Fold the north-east arc inward to cut a crescent out of the sun.
            val outer = radius * .5523f
            val inner = outer - 13f * p
            drawPath(Path().apply {
                moveTo(12f, 12f - radius)
                cubicTo(12f + inner, 12f - radius, 12f + radius, 12f - inner, 12f + radius, 12f)
                cubicTo(12f + radius, 12f + outer, 12f + outer, 12f + radius, 12f, 12f + radius)
                cubicTo(12f - outer, 12f + radius, 12f - radius, 12f + outer, 12f - radius, 12f)
                cubicTo(12f - radius, 12f - outer, 12f - outer, 12f - radius, 12f, 12f - radius)
                close()
            }, tint, style = glyphStroke)
        }
    }
}
