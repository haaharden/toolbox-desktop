package com.self.phonetodo.ui.components

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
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
    val scale by animateFloatAsState(
        targetValue = if (pressed && enabled) scaleDown else 1f,
        animationSpec = TodoMotion.SpringSnappy,
        label = "todoApplePress",
    )
    this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .clickable(
            interactionSource = interactionSource,
            indication = null,
            enabled = enabled,
            onClick = {
                if (hapticTick) TodoHaptics.tap(view)
                onClick()
            },
        )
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
                        translationX = clampedProgress * slotWidthPx
                    },
            ) {}

            Row(
                modifier = Modifier.fillMaxSize(),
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
                            .clickable(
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
                            fontWeight = if (activeWeight >= 0.5f) FontWeight.SemiBold else FontWeight.Normal,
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

/**
 * Things 3 × Apple Reminders completion checkbox:
 * crisp 22dp visual ring centered inside a generous 40dp hit target to prevent accidental row opens.
 */
@Composable
fun AnimatedTodoCheckbox(
    checked: Boolean,
    checkedFillColor: Color,
    checkmarkColor: Color,
    uncheckedBorderColor: Color,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val view = LocalView.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()

    val checkProgress by animateFloatAsState(
        targetValue = if (checked) 1f else 0f,
        animationSpec = TodoMotion.SpringBouncy,
        label = "checkProgress",
    )
    val pressScale by animateFloatAsState(
        targetValue = if (pressed) 0.86f else 1f,
        animationSpec = TodoMotion.SpringSnappy,
        label = "checkPressScale",
    )
    val ringColor by animateColorAsState(
        targetValue = if (checked) checkedFillColor else uncheckedBorderColor,
        animationSpec = tween(180),
        label = "checkRingColor",
    )

    Box(
        modifier = modifier
            .size(40.dp)
            .toggleable(
                value = checked,
                interactionSource = interactionSource,
                indication = null,
                role = Role.Checkbox,
                onValueChange = {
                    if (!checked) TodoHaptics.confirm(view) else TodoHaptics.tick(view)
                    onToggle()
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(
            modifier = Modifier
                .size(22.dp)
                .graphicsLayer {
                    val pop = 1f + 0.12f * kotlin.math.sin(checkProgress.coerceIn(0f, 1f) * Math.PI).toFloat()
                    scaleX = pressScale * pop
                    scaleY = pressScale * pop
                },
        ) {
            val radius = size.minDimension / 2f
            val strokePx = 1.7.dp.toPx()

            // Outer ring
            drawCircle(
                color = ringColor,
                radius = radius - strokePx / 2f,
                style = Stroke(width = strokePx),
            )

            // Filled circle scaling from center
            val fillScale = checkProgress.coerceIn(0f, 1f)
            if (fillScale > 0.02f) {
                drawCircle(
                    color = checkedFillColor,
                    radius = radius * fillScale,
                )
            }

            // Smooth progressive checkmark stroke
            if (fillScale > 0.15f) {
                val t = ((fillScale - 0.15f) / 0.85f).coerceIn(0f, 1f)
                val p1 = Offset(size.width * 0.27f, size.height * 0.52f)
                val p2 = Offset(size.width * 0.44f, size.height * 0.69f)
                val p3 = Offset(size.width * 0.74f, size.height * 0.35f)
                val path = Path().apply {
                    moveTo(p1.x, p1.y)
                    if (t < 0.45f) {
                        val seg = t / 0.45f
                        lineTo(p1.x + (p2.x - p1.x) * seg, p1.y + (p2.y - p1.y) * seg)
                    } else {
                        lineTo(p2.x, p2.y)
                        val seg = ((t - 0.45f) / 0.55f).coerceIn(0f, 1f)
                        lineTo(p2.x + (p3.x - p2.x) * seg, p2.y + (p3.y - p2.y) * seg)
                    }
                }
                drawPath(
                    path = path,
                    color = checkmarkColor,
                    style = Stroke(
                        width = 2.dp.toPx(),
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                    ),
                )
            }
        }
    }
}

/**
 * Compact 18dp visual rounded checkbox centered inside a comfortable 36dp touch target
 * for subtasks and sub-plans.
 */
@Composable
fun SubtaskCheckbox(
    checked: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val view = LocalView.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val pressScale by animateFloatAsState(
        targetValue = if (pressed) 0.86f else 1f,
        animationSpec = TodoMotion.SpringSnappy,
        label = "subtaskCheckScale",
    )

    Box(
        modifier = modifier
            .size(36.dp)
            .toggleable(
                value = checked,
                interactionSource = interactionSource,
                indication = null,
                role = Role.Checkbox,
                onValueChange = {
                    if (!checked) TodoHaptics.confirm(view) else TodoHaptics.tick(view)
                    onToggle()
                },
            ),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .size(18.dp)
                .graphicsLayer {
                    scaleX = pressScale
                    scaleY = pressScale
                }
                .clip(RoundedCornerShape(5.dp))
                .background(if (checked) MaterialTheme.colorScheme.primary else Color.Transparent)
                .border(
                    width = 1.5.dp,
                    color = if (checked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline,
                    shape = RoundedCornerShape(5.dp),
                ),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) {
                Icon(
                    imageVector = Icons.Rounded.Check,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onPrimary,
                    modifier = Modifier.size(12.dp),
                )
            }
        }
    }
}
