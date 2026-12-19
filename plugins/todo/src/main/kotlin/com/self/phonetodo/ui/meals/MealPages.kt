package com.self.phonetodo.ui.meals

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.self.phonetodo.ui.theme.studioColors
import kotlin.math.roundToInt

internal enum class MealPage(val label: String) {
    RECORDS("记录"), INGREDIENTS("食材"), SEASONINGS("调味料"),
    RECIPES("食谱"), NOTICES("注意事项"), RISKS("雷区"),
}

@Composable
internal fun MealPageTabs(progress: Float, counts: List<Int>, modifier: Modifier, select: (Int) -> Unit) {
    val studio = MaterialTheme.studioColors
    val colors = MaterialTheme.colorScheme
    val fontScale = LocalDensity.current.fontScale
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = studio.segmentTrack,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
        modifier = modifier.padding(vertical = 4.dp),
    ) {
        BoxWithConstraints(Modifier.fillMaxWidth().padding(2.dp)) {
            val columns = if (maxWidth >= 480.dp * fontScale) 6 else 3
            val slot = maxWidth / columns
            Column(Modifier.selectableGroup()) {
                MealPage.entries.chunked(columns).forEach { group ->
                    Row {
                        group.forEach { page ->
                            val active = page.ordinal == progress.roundToInt()
                            Surface(
                                modifier = Modifier.weight(1f),
                                color = if (active) studio.segmentActive else studio.segmentTrack,
                                shape = RoundedCornerShape(9.dp),
                                border = if (active) BorderStroke(0.5.dp, studio.hairlineStrong) else null,
                            ) {
                                Row(
                                    Modifier.selectable(active, role = Role.Tab) { select(page.ordinal) }
                                        .heightIn(min = 36.dp).padding(horizontal = 2.dp),
                                    horizontalArrangement = Arrangement.Center,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(page.label, style = MaterialTheme.typography.labelMedium,
                                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                        color = if (active) colors.onSurface else colors.onSurfaceVariant)
                                    val count = counts[page.ordinal].toString()
                                    if (slot >= (page.label.length * 14 + count.length * 8 + 10).dp * fontScale) {
                                        Text(count, Modifier.padding(start = 3.dp), style = MaterialTheme.typography.labelSmall,
                                            color = if (active) colors.tertiary else colors.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
