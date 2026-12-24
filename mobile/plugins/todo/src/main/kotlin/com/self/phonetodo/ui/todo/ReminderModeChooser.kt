package com.self.phonetodo.ui.todo

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Alarm
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.NotificationsOff
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.domain.ReminderMode
import com.self.phonetodo.model.Reminder
import com.self.phonetodo.model.Todo
import com.self.phonetodo.permission.XiaomiPermissionHelper
import com.self.phonetodo.ui.theme.habitAccentColor
import com.self.phonetodo.ui.theme.studioColors

private val ReminderMode.icon get() = when (this) {
    ReminderMode.OFF -> Icons.Rounded.NotificationsOff
    ReminderMode.NORMAL -> Icons.Rounded.Notifications
    ReminderMode.ALARM -> Icons.Rounded.Alarm
}

@Composable
private fun ReminderMode.accent() = when (this) {
    ReminderMode.OFF -> MaterialTheme.colorScheme.onSurfaceVariant
    ReminderMode.NORMAL -> {
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        lerp(habitAccentColor("sky", MaterialTheme.studioColors.isDark, muted), muted, 0.35f)
    }
    ReminderMode.ALARM -> MaterialTheme.studioColors.warning
}

@Composable
internal fun ReminderBadge(todo: Todo, time: String, onClick: (() -> Unit)? = null) {
    val reminder = todo.reminder ?: return
    val mode = ReminderMode.of(true, todo.strongAlert)
    val overdue = !todo.done && ReminderCalculator.isFiredOrOverdue(reminder)
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val alarm = mode == ReminderMode.ALARM
    val tint = when {
        alarm -> studio.warning
        overdue -> colors.onErrorContainer
        else -> colors.onSurfaceVariant
    }
    val shape = RoundedCornerShape(12.dp)
    val modifier = if (onClick == null) Modifier.semantics(mergeDescendants = true) {} else {
        Modifier.clip(shape).clickable(onClickLabel = "调整日期或提醒", onClick = onClick)
    }
    Surface(
        modifier = modifier,
        shape = shape,
        color = when {
            overdue -> colors.errorContainer
            alarm -> tint.copy(alpha = if (studio.isDark) 0.14f else 0.07f)
            else -> studio.surfaceSubtle
        },
    ) {
        Row(
            Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon(
                imageVector = if (alarm) mode.icon else Icons.Rounded.Schedule,
                contentDescription = if (overdue) "${mode.label}，已到期" else mode.label,
                tint = tint,
                modifier = Modifier.size(if (alarm) 15.dp else 12.dp),
            )
            if (overdue) Spacer(Modifier.size(5.dp).background(colors.error, CircleShape))
            Text(
                text = time,
                color = when {
                    overdue -> colors.onErrorContainer
                    alarm -> lerp(tint, colors.onSurface, 0.12f)
                    else -> tint
                },
                style = MaterialTheme.typography.labelSmall,
                fontWeight = if (overdue) FontWeight.Bold else FontWeight.Medium,
            )
        }
    }
}

@Composable
internal fun ReminderModeChooser(
    mode: ReminderMode,
    preview: Reminder?,
    done: Boolean,
    onSelect: (ReminderMode) -> Unit,
) {
    val palette = MaterialTheme.colorScheme
    val shape = RoundedCornerShape(12.dp)
    val alarm = mode == ReminderMode.ALARM
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (option in ReminderMode.entries) {
                    val selected = option == mode
                    val tint = option.accent()
                    Surface(
                        shape = shape,
                        color = if (selected) tint.copy(alpha = 0.12f) else MaterialTheme.studioColors.surfaceSubtle,
                        border = if (selected) BorderStroke(1.5.dp, tint) else null,
                        modifier = Modifier.size(48.dp).clip(shape).selectable(
                            selected = selected, role = Role.RadioButton, onClick = { onSelect(option) },
                        ),
                    ) {
                        Icon(option.icon, contentDescription = option.label, tint = tint, modifier = Modifier.padding(13.dp))
                    }
                }
            }
            if (mode != ReminderMode.OFF && preview != null) {
                val inactive = !done && preview.nextAt == null
                val summary = ReminderCalculator.summary(preview)
                Text(
                    when {
                        done -> "$summary · 待办已完成"
                        inactive -> "$summary · 时间已过，需重新设定"
                        else -> summary
                    },
                    modifier = Modifier.weight(1f),
                    color = if (inactive) palette.error else palette.onSurface,
                    style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium,
                )
            }
        }
        if (mode == ReminderMode.OFF) return@Column
        val context = LocalContext.current
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        var problem by remember(context, alarm) { mutableStateOf(XiaomiPermissionHelper.reminderIssue(context, alarm)) }
        DisposableEffect(context, lifecycle, alarm) {
            val observer = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_RESUME) problem = XiaomiPermissionHelper.reminderIssue(context, alarm)
            }
            lifecycle.addObserver(observer)
            onDispose { lifecycle.removeObserver(observer) }
        }
        problem?.let { issue ->
            Row(
                Modifier.fillMaxWidth().clip(shape).clickable(role = Role.Button, onClickLabel = "去设置") {
                    XiaomiPermissionHelper.openPermissionPage(context, issue.id)
                }.heightIn(min = 48.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(Icons.Rounded.Warning, contentDescription = null, tint = palette.error, modifier = Modifier.size(18.dp))
                Text(issue.subtitle, Modifier.weight(1f), color = palette.error, style = MaterialTheme.typography.bodySmall)
                Text("去设置", color = palette.primary, style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}
