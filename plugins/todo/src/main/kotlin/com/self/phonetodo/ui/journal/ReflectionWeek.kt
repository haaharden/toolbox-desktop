package com.self.phonetodo.ui.journal

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.model.DailyReflectionCheckin
import com.self.phonetodo.model.JournalEntry
import com.self.phonetodo.model.ReflectionTopic
import com.self.phonetodo.ui.components.TodoPageLayout
import com.self.phonetodo.ui.components.WarmStudioDatePickerDialog
import com.self.phonetodo.ui.components.applePress
import com.self.phonetodo.ui.theme.studioColors
import java.time.LocalDate

internal class ReflectionDay(
    topics: List<ReflectionTopic>,
    entries: List<JournalEntry>,
    val checkin: DailyReflectionCheckin? = null,
) {
    val latest = entries.filter { it.topicId != null }.groupBy { it.topicId }
        .mapValues { (_, revisions) -> revisions.maxBy { it.updatedAt } }
    val visibleTopics = topics.filter { !it.archived || it.id in latest }
    val history = entries.filter { entry ->
        topics.none { it.id == entry.topicId } && (entry.content.isNotBlank() || entry.title.isNotBlank())
    }
    val snippets = visibleTopics.mapNotNull { topic ->
        latest[topic.id]?.content?.trim()?.takeIf { it.isNotEmpty() }?.lineSequence()?.first()?.take(64)
    }
    val exerciseBadge: String? = buildList {
        checkin?.aerobicMinutes?.let { add("有氧${it}分") }
        checkin?.anaerobicMinutes?.takeIf { it > 0 }?.let { add("无氧${it}分") }
        if (checkin?.strengthDone == true) add("力量")
        checkin?.exerciseItems?.trim()?.takeIf { it.isNotEmpty() }?.let {
            add(if (it.length > 40) it.take(40) + "…" else it)
        }
    }.takeIf { it.isNotEmpty() }?.joinToString(" · ")
}

@Composable
internal fun ReflectionWeekNavigation(day: LocalDate, today: LocalDate, onSelect: (LocalDate) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    val week = PlannerEngine.weekKeyOfDay(day.toString())
    val header = PlannerEngine.formatWeekHeader(week, today.toString())
    val canAdvance = week != PlannerEngine.weekKeyOfDay(today.toString())
    Row(Modifier.fillMaxWidth().height(TodoPageLayout.toolbarHeight), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { onSelect(day.minusWeeks(1)) }) { Icon(Icons.Rounded.ChevronLeft, "前一周") }
        Column(
            Modifier.weight(1f).applePress { picking = true },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(header.title, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.studioColors.terracotta)
            Text(header.subtitle, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        }
        if (day != today) TextButton(onClick = { onSelect(today) }) { Text("回今天") }
        IconButton(enabled = canAdvance, onClick = { onSelect(minOf(day.plusWeeks(1), today)) }) {
            Icon(Icons.Rounded.ChevronRight, "后一周")
        }
    }
    if (picking) WarmStudioDatePickerDialog(
        initialDate = day, maxDate = today,
        onConfirm = { date ->
            onSelect(date)
            picking = false
        },
        onDismiss = { picking = false },
    )
}

@Composable
internal fun ReflectionWeekOverview(days: Map<String, ReflectionDay>, selectedDay: String, today: String, onSelect: (String) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    Surface(shape = RoundedCornerShape(16.dp), color = colors.surface, border = BorderStroke(0.5.dp, colors.outlineVariant)) {
        Column {
            days.entries.forEachIndexed { index, (key, day) ->
                if (index > 0) HorizontalDivider(Modifier.padding(horizontal = 14.dp), thickness = 0.5.dp, color = colors.outlineVariant)
                val isSelected = key == selectedDay
                val isFuture = key > today
                Row(
                    Modifier.fillMaxWidth()
                        .background(if (isSelected) colors.primaryContainer else colors.surface)
                        .applePress(enabled = !isFuture, scaleDown = 0.99f) { onSelect(key) }
                        .semantics { selected = isSelected }
                        .heightIn(min = 44.dp).alpha(if (isFuture) 0.48f else 1f)
                        .padding(horizontal = 14.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Column(Modifier.widthIn(min = 44.dp)) {
                        Text("周" + "一二三四五六日"[index], style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        val date = PlannerEngine.parseDayKey(key)
                        Text("${date.monthValue}/${date.dayOfMonth}", style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                    }
                    Column(Modifier.weight(1f)) {
                        if (key == today) Text("今天", style = MaterialTheme.typography.labelSmall, color = studio.terracotta)
                        if (day.snippets.isEmpty()) {
                            Text(when {
                                isFuture -> "—"
                                day.exerciseBadge != null -> day.exerciseBadge
                                day.history.isNotEmpty() -> "有历史记录"
                                day.checkin?.completedAt != null -> "已完成反思"
                                else -> "未记录"
                            }, style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
                        } else {
                            day.snippets.forEach { line ->
                                Text(line, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            day.exerciseBadge?.let { badge ->
                                Text(badge, style = MaterialTheme.typography.labelSmall, color = colors.onSurfaceVariant)
                            }
                        }
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (day.checkin?.completedAt != null) {
                            Icon(
                                imageVector = Icons.Rounded.CheckCircle,
                                contentDescription = "已完成反思",
                                tint = studio.success,
                                modifier = Modifier.size(14.dp),
                            )
                        }
                        Text("${day.snippets.size}/${day.visibleTopics.size}", style = MaterialTheme.typography.labelMedium,
                            color = if (day.snippets.isEmpty() && day.checkin?.completedAt == null) colors.onSurfaceVariant else studio.success)
                    }
                }
            }
        }
    }
}
