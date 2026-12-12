package com.self.phonetodo.ui.todo

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Alarm
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.NotificationsOff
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.self.phonetodo.domain.ReminderCalculator
import com.self.phonetodo.model.Reminder
import com.self.phonetodo.permission.XiaomiPermissionHelper
import com.self.phonetodo.domain.ReminderMode
import com.self.phonetodo.ui.theme.studioColors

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
            Modifier.fillMaxWidth().selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            for (option in ReminderMode.entries) {
                val selected = option == mode
                val icon = when (option) {
                    ReminderMode.OFF -> Icons.Rounded.NotificationsOff
                    ReminderMode.NORMAL -> Icons.Rounded.Notifications
                    ReminderMode.ALARM -> Icons.Rounded.Alarm
                }
                val accent = if (alarm) palette.secondary else palette.primary
                Surface(
                    shape = shape,
                    color = when {
                        !selected -> MaterialTheme.studioColors.surfaceSubtle
                        alarm -> palette.secondaryContainer
                        else -> palette.primaryContainer
                    },
                    contentColor = when {
                        !selected -> palette.onSurfaceVariant
                        alarm -> palette.onSecondaryContainer
                        else -> palette.onPrimaryContainer
                    },
                    border = if (selected) BorderStroke(1.5.dp, accent) else null,
                    modifier = Modifier.weight(1f).clip(shape).selectable(
                        selected = selected, role = Role.RadioButton, onClick = { onSelect(option) },
                    ),
                ) {
                    Column(
                        Modifier.fillMaxWidth().heightIn(min = 58.dp).padding(vertical = 7.dp, horizontal = 2.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
                    ) {
                        Icon(icon, contentDescription = null, modifier = Modifier.size(20.dp))
                        Text(option.label, style = MaterialTheme.typography.labelLarge,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, textAlign = TextAlign.Center)
                    }
                }
            }
        }
        if (mode == ReminderMode.OFF) return@Column
        if (preview != null) {
            val inactive = !done && preview.nextAt == null
            val summary = ReminderCalculator.summary(preview)
            Text(
                when {
                    done -> "$summary · 待办已完成"
                    inactive -> "$summary · 时间已过，需重新设定"
                    else -> summary
                },
                color = if (inactive) palette.error else palette.onSurface,
                style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold,
            )
        }
        Text(
            if (alarm) "按闹钟音量持续响铃并振动，最长 60 秒。允许时在锁屏上弹出。"
            else "到点发送一次系统通知，按通知设置提示。",
            color = palette.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
        )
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
