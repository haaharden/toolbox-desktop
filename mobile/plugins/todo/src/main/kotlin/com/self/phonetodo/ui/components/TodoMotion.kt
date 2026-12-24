package com.self.phonetodo.ui.components

import com.self.toolbox.coreui.GlyphCanvas
import com.self.toolbox.coreui.drawTick
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.animation.core.Animatable
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.animation.core.snap
import kotlin.math.roundToInt
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import com.self.phonetodo.ui.theme.studioColors
import kotlin.math.abs

/**
 * Apple-grade spring curves for Phone ToDo.
 */
object TodoMotion {
    val Settle = spring<Float>(dampingRatio = .79f, stiffness = 820f)
    val SpringSnappy = spring<Float>(dampingRatio = 0.84f, stiffness = 540f)
    val SpringSmooth = spring<Float>(dampingRatio = 0.78f, stiffness = 360f)
    val SpringBouncy = spring<Float>(dampingRatio = 0.62f, stiffness = 420f)
    val SpringDpSnappy = spring<Dp>(dampingRatio = 0.82f, stiffness = 480f)
    val SpringOffsetPage = spring<IntOffset>(dampingRatio = 0.88f, stiffness = 420f)
    val SpringSizeSmooth = spring<IntSize>(dampingRatio = 0.82f, stiffness = 380f)
}

/**
 * Crisp X-axis linear motor haptics tuned for flagship Android devices.
 */
object TodoHaptics {
    fun tick(view: View) {
        view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    }

    fun tap(view: View) {
        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            HapticFeedbackConstants.TEXT_HANDLE_MOVE
        } else {
            HapticFeedbackConstants.KEYBOARD_TAP
        }
        view.performHapticFeedback(code)
    }

    fun confirm(view: View) {
        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            HapticFeedbackConstants.CONFIRM
        } else {
            HapticFeedbackConstants.CONTEXT_CLICK
        }
        view.performHapticFeedback(code)
    }

    fun reject(view: View) {
        val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            HapticFeedbackConstants.REJECT
        } else {
            HapticFeedbackConstants.LONG_PRESS
        }
        view.performHapticFeedback(code)
    }
}

/**
 * Isolates vertical nested scrolling inside inner scrollables (multiline text fields, wheel pickers)
 * so hitting their top or bottom edge never leaks scroll/fling into an outer sheet container.
 */
fun Modifier.isolateVerticalNestedScroll(
    enabled: () -> Boolean = { true },
): Modifier = composed {
    val currentEnabled by rememberUpdatedState(enabled)
    val connection = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(
                consumed: Offset,
                available: Offset,
                source: NestedScrollSource,
            ): Offset = if (currentEnabled()) Offset(0f, available.y) else Offset.Zero

            override suspend fun onPostFling(
                consumed: Velocity,
                available: Velocity,
            ): Velocity = if (currentEnabled()) Velocity(0f, available.y) else Velocity.Zero
        }
    }
    this.nestedScroll(connection)
}

/**
 * Tactile spring press modifier replacing harsh gray ripples with physical scale bounce + linear motor click.
 */
fun Modifier.applePress(
    enabled: Boolean = true,
    scaleDown: Float = 0.965f,
    hapticTick: Boolean = true,
    onClick: () -> Unit,
): Modifier = composed {
    val view = LocalView.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val scope = rememberCoroutineScope()
    val tap = remember { Animatable(1f) }
    val scale by animateFloatAsState(
        targetValue = if (pressed && enabled) scaleDown else 1f,
        animationSpec = if (pressed) tween(75) else TodoMotion.Settle,
        label = "todoPress",
    )
    this
        .clickable(
            interactionSource = interactionSource,
            indication = null,
            enabled = enabled,
            onClick = {
                if (hapticTick) TodoHaptics.tap(view)
                // Scrollable parents can defer the press interaction until release.
                if (scale > .995f) scope.launch {
                    tap.animateTo(scaleDown, tween(70))
                    tap.animateTo(1f, TodoMotion.Settle)
                }
                onClick()
            },
        )
        .graphicsLayer {
            scaleX = minOf(scale, tap.value)
            scaleY = scaleX
        }
}

/**
 * Continuous sliding segmented control driven by pager scroll progress (0f..tabs.lastIndex).
 * Renders ONE single lifted pill via GPU `translationX` on a recessed Warm Studio track —
 * eliminating Color.Transparent cross-fade mud, shadowElevation snapping, and count-badge jitter.
 */
@Composable
fun StudioSlidingSegmentedBar(
    progress: Float,
    tabs: List<Pair<String, Int>>,
    onSelectTab: (Int) -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
) {
    val studio = MaterialTheme.studioColors
    val density = LocalDensity.current
    val tabCount = tabs.size.coerceAtLeast(1)
    val clampedProgress = progress.coerceIn(0f, (tabCount - 1).toFloat())
    // Pointer movement owns the thumb directly. A tab tap only animates the thumb.
    val thumb by animateFloatAsState(
        clampedProgress,
        animationSpec = if (clampedProgress % 1f == 0f) TodoMotion.Settle else snap(),
        label = "segment",
    )
    val outerCorner = if (compact) 11.dp else 14.dp
    val innerCorner = if (compact) 9.dp else 11.dp
    val trackPad = if (compact) 2.dp else 3.dp
    val barHeight = if (compact) 30.dp else 36.dp

    Surface(
        shape = RoundedCornerShape(outerCorner),
        color = studio.segmentTrack,
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
        shadowElevation = 0.dp,
        modifier = modifier.fillMaxWidth(),
    ) {
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxWidth()
                .padding(trackPad)
                .height(barHeight),
        ) {
            val slotWidth = maxWidth / tabCount
            val slotWidthPx = with(density) { slotWidth.toPx() }

            // Single continuous GPU-translated active pill thumb
            Surface(
                shape = RoundedCornerShape(innerCorner),
                color = studio.segmentActive,
                border = BorderStroke(0.5.dp, studio.hairlineStrong),
                shadowElevation = 0.dp,
                modifier = Modifier
                    .width(slotWidth)
                    .fillMaxHeight()
                    .graphicsLayer {
                        translationX = thumb * slotWidthPx
                    },
            ) {}

            Row(
                modifier = Modifier.fillMaxSize().selectableGroup(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                tabs.forEachIndexed { idx, (label, count) ->
                    val activeWeight = (1f - abs(clampedProgress - idx)).coerceIn(0f, 1f)
                    val labelColor = lerp(
                        MaterialTheme.colorScheme.onSurfaceVariant,
                        MaterialTheme.colorScheme.onSurface,
                        activeWeight,
                    )
                    val countColor = lerp(
                        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.65f),
                        MaterialTheme.colorScheme.tertiary,
                        activeWeight,
                    )
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .clip(RoundedCornerShape(innerCorner))
                            .selectable(
                                selected = idx == clampedProgress.roundToInt(),
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                role = Role.Tab,
                                onClick = { onSelectTab(idx) },
                            ),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = label,
                            style = if (compact) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.Medium,
                            color = labelColor,
                            maxLines = 1,
                        )
                        Spacer(Modifier.width(if (compact) 3.dp else 5.dp))
                        Text(
                            text = "$count",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = countColor,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

/**
 * Computes optical top offsets for pairing a top-aligned checkbox ([checkboxSize]) with a
 * potentially multi-line text column whose first line has [firstLineHeight], keeping the
 * checkbox visually centered on line 1 across all font scales.
 *
 * Returns `(checkboxTopOffset, textTopPadding)`.
 */
@Composable
fun firstLineOpticalOffsets(
    firstLineHeight: TextUnit,
    checkboxSize: Dp,
    minTextTopPadding: Dp = 6.dp,
): Pair<Dp, Dp> {
    val lineDp = with(LocalDensity.current) { firstLineHeight.toDp() }
    val halfBox = checkboxSize / 2f
    val halfLine = lineDp / 2f
    return if (halfBox >= halfLine) {
        val textTop = (halfBox - halfLine).coerceAtLeast(minTextTopPadding)
        val boxTop = (textTop + halfLine - halfBox).coerceAtLeast(0.dp)
        boxTop to textTop
    } else {
        val textTop = minTextTopPadding
        val boxTop = (textTop + halfLine - halfBox).coerceAtLeast(0.dp)
        boxTop to textTop
    }
}

@Composable
fun AnimatedTodoCheckbox(
    checked: Boolean,
    checkedFillColor: Color,
    checkmarkColor: Color,
    uncheckedBorderColor: Color,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) = CompletionBox(checked, checkedFillColor, checkmarkColor, uncheckedBorderColor, onToggle, modifier, compact = false)

@Composable
fun SubtaskCheckbox(
    checked: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = MaterialTheme.colorScheme
    CompletionBox(checked, colors.primary, colors.onPrimary, colors.outline, onToggle, modifier, compact = true)
}

@Composable
private fun CompletionBox(
    checked: Boolean,
    fill: Color,
    ink: Color,
    outline: Color,
    onToggle: () -> Unit,
    modifier: Modifier,
    compact: Boolean,
) {
    val view = LocalView.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val phase by animateFloatAsState(if (checked) 1f else 0f, tween(210), label = "completion")
    val press by animateFloatAsState(
        if (pressed) .9f else 1f, if (pressed) tween(75) else TodoMotion.Settle, label = "press",
    )
    Box(
        modifier = modifier.size(if (compact) 36.dp else 40.dp).toggleable(
            value = checked,
            interactionSource = interaction,
            indication = null,
            role = Role.Checkbox,
            onValueChange = {
                if (it) TodoHaptics.confirm(view) else TodoHaptics.tick(view)
                onToggle()
            },
        ),
        contentAlignment = Alignment.Center,
    ) {
        GlyphCanvas(Modifier.size(if (compact) 18.dp else 22.dp)) {
            val p = phase
            val center = Offset(12f, 12f)
            val border = lerp(outline, fill, p)
            val scale = minOf(press, 1f - .095f * 4f * p * (1f - p))
            scale(scale, center) {
                if (compact) {
                    drawRoundRect(border, Offset(1f, 1f), Size(22f, 22f), CornerRadius(6f), style = Stroke(2f))
                    drawRoundRect(fill, Offset.Zero, Size(24f, 24f), CornerRadius(7f), alpha = p)
                } else {
                    drawCircle(border, 11f, center, style = Stroke(1.9f))
                    drawCircle(fill, 12f * p, center)
                }
                drawTick((p - .15f) / .85f, ink)
            }
        }
    }
}
