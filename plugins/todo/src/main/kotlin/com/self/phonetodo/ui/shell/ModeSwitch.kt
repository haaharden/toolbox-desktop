package com.self.phonetodo.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.ViewMode

@Composable
internal fun ModeSwitch(mode: ViewMode, change: (ViewMode) -> Unit) {
    val modes = ViewMode.entries
    val focus = remember { modes.map { FocusRequester() } }
    var preview by remember { mutableStateOf<ViewMode?>(null) }
    val latestChange by rememberUpdatedState(change)
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.clip(RoundedCornerShape(24.dp)).background(colors.surfaceVariant).selectableGroup()
            .pointerInput(mode) {
                detectHorizontalDragGestures(
                    onDragCancel = { preview = null },
                    onDragEnd = { preview?.let(latestChange); preview = null },
                ) { event, _ ->
                    event.consume()
                    preview = modes[(event.position.x * 3 / size.width).toInt().coerceIn(0, 2)]
                }
            },
    ) {
        modes.forEachIndexed { index, item ->
            val (icon, label) = when (item) {
                ViewMode.WORK -> Icons.Rounded.Work to "只看工作"
                ViewMode.ALL -> Icons.Rounded.GridView to "全部"
                ViewMode.LIFE -> Icons.Rounded.Home to "只看生活"
            }
            val active = (preview ?: mode) == item
            Box(
                Modifier.size(width = 48.dp, height = 42.dp).clip(RoundedCornerShape(21.dp))
                    .background(if (active) colors.primary else colors.surfaceVariant)
                    .focusRequester(focus[index])
                    .onPreviewKeyEvent { e ->
                        val step = when (e.key) {
                            Key.DirectionLeft -> -1
                            Key.DirectionRight -> 1
                            else -> 0
                        }
                        if (step == 0 || e.type != KeyEventType.KeyDown) false else {
                            val next = (index + step + 3) % 3
                            focus[next].requestFocus()
                            change(modes[next])
                            true
                        }
                    }
                    .selectable(item == mode, role = Role.RadioButton) { change(item) },
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, label, tint = if (active) colors.onPrimary else colors.onSurfaceVariant, modifier = Modifier.size(21.dp))
            }
        }
    }
}
