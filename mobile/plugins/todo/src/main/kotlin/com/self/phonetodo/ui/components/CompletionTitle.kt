package com.self.phonetodo.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** Draw over the actual laid-out lines. No extra text node, reflow, or stale title. */
@Composable
internal fun CompletionTitle(
    text: String,
    done: Boolean,
    color: Color,
    style: TextStyle,
    modifier: Modifier = Modifier,
    fontWeight: FontWeight? = null,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
) {
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val phase by animateFloatAsState(if (done) 1f else 0f, tween(225), label = "strike")
    Text(
        text, style = style, color = color, fontWeight = fontWeight, maxLines = maxLines, overflow = overflow,
        onTextLayout = { layout = it },
        modifier = modifier.drawWithContent {
            drawContent()
            val p = phase
            if (p <= 0f) return@drawWithContent
            val result = layout ?: return@drawWithContent
            repeat(result.lineCount) { line ->
                val fraction = (p * result.lineCount - line).coerceIn(0f, 1f)
                val left = result.getLineLeft(line)
                val right = result.getLineRight(line).coerceAtMost(size.width)
                if (fraction > 0f && right > left) {
                    val y = (result.getLineTop(line) + result.getLineBottom(line)) * .5f
                    drawLine(color, Offset(left, y), Offset(left + (right - left) * fraction, y),
                        1.dp.toPx(), StrokeCap.Round)
                }
            }
        },
    )
}
