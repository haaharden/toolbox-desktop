package com.self.phonetodo.focus

import android.app.NotificationManager
import android.content.Intent
import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.focus.*
import com.self.phonetodo.model.FocusTracker
import com.self.phonetodo.ui.components.FocusGlyph
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.delay

@Composable internal fun Note(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier,
    )
}

@Composable internal fun Panel(title: String = "", content: @Composable ColumnScope.() -> Unit) {
    val studio = MaterialTheme.studioColors
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
        shadowElevation = if (studio.isDark) 0.dp else 0.5.dp,
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (title.isNotBlank()) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
            content()
        }
    }
}

@Composable internal fun StatusPill(
    text: String,
    accent: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    filled: Boolean = true,
) {
    val studio = MaterialTheme.studioColors
    val bg = if (filled) accent.copy(alpha = if (studio.isDark) 0.18f else 0.11f) else studio.surfaceSubtle
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = bg,
        contentColor = accent,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Medium,
            color = accent,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
        )
    }
}

@Composable internal fun MetricTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    accent: Color = MaterialTheme.colorScheme.onSurface,
) {
    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.studioColors.surfaceSubtle,
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = value,
                style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"),
                fontWeight = FontWeight.SemiBold,
                color = accent,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable internal fun Toggle(
    label: String,
    checked: Boolean,
    subtitle: String? = null,
    change: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .toggleable(checked, role = Role.Switch, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = label,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Switch(checked = checked, onCheckedChange = null)
    }
}

@Composable internal fun NumberField(
    label: String,
    value: String,
    modifier: Modifier = Modifier.fillMaxWidth(),
    suffix: String? = null,
    onChange: (String) -> Unit,
) {
    OutlinedTextField(
        value = value,
        onValueChange = { if (it.length <= 4 && it.all(Char::isDigit)) onChange(it) },
        modifier = modifier,
        label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        suffix = suffix?.let { { Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) } },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        colors = warmStudioTextFieldColors(),
        shape = RoundedCornerShape(14.dp),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun Actions(content: @Composable FlowRowScope.() -> Unit) {
    FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

internal fun countdown(ms: Long): String {
    val seconds = ms.coerceAtLeast(0) / 1000
    return String.format(Locale.ROOT, "%d:%02d", seconds / 60, seconds % 60)
}

internal fun peaceCountdown(ms: Long): String {
    val seconds = ((ms.coerceAtLeast(0) + 999) / 1000)
    return String.format(Locale.ROOT, "%02d:%02d", seconds / 60, seconds % 60)
}

internal fun FocusBook.status(now: Long): String {
    val r = current(now) ?: return "日常"
    if (r.resting) return "休息中"
    if (!r.restrict) return "未限应用"
    if (r.protectionElapsed(now) || r.id in released) return "本轮手机限制已解除"
    val ack = data.ack?.takeIf {
        it.sessionId == r.id && it.opId == r.opId &&
            it.at in r.updatedAt..now && now - it.at <= 90_000
    }
    return when (ack?.status) {
        "applied" -> if (executing == r.id) "手机限制已生效" else "未确认"
        "permission" -> "缺权限"
        "disabled" -> "未开启或已暂停"
        else -> "未确认"
    }
}

internal fun FocusRepository.syncLabel(now: Long): String {
    val drive = cloud
    if (drive == null || !drive.active("focus")) return "仅本机"
    val last = drive.lastSync("focus")
    return when {
        drive.pending("focus") -> "同步中"
        last == 0L || now - last !in 0..90_000 -> "未确认"
        else -> "已同步"
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun FocusCard(
    repo: FocusRepository,
    legacy: FocusTracker?,
    private: Boolean = false,
    open: (() -> Unit)? = null,
) {
    val b by repo.state.collectAsState()
    var dialog by remember { mutableStateOf(false) }
    val view = LocalView.current
    val latest = b.data.latest()
    var now by remember(latest) { mutableLongStateOf(System.currentTimeMillis()) }
    val r = b.current(now)
    val today = now.local(ZoneId.systemDefault()).toLocalDate().toString()
    LaunchedEffect(latest, dialog) {
        do {
            now = System.currentTimeMillis()
            if (latest != null && latest.endedAt == null && latest.endsAt <= now &&
                (!latest.countingUp || latest.id !in b.released)
            ) repo.tick()
            delay(if (r == null) 5_000 else 1_000)
        } while (dialog || latest?.active(now) == true)
    }
    val total = b.today(now) + if (legacy?.dayKey == today) legacy.todaySeconds * 1000 else 0
    val month = remember(latest, today, now / MINUTE) {
        b.data.intervals(now, ZoneId.systemDefault()).filterKeys { it.toString().startsWith(today.take(7)) }
            .values.sumOf { it.millis() } + if (legacy?.monthKey == today.take(7)) legacy.monthSeconds * 1000 else 0
    }
    val title = when {
        r == null -> "专注"
        r.resting -> "休息中"
        else -> "专注中"
    }
    val canOpen = open != null && !private
    val studio = MaterialTheme.studioColors
    val colors = MaterialTheme.colorScheme
    val dotColor = when {
        r == null -> colors.outlineVariant
        r.resting -> studio.success
        else -> studio.terracotta
    }

    Panel {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(enabled = canOpen, role = Role.Button, onClickLabel = "查看专注统计") { open?.invoke() },
                verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(dotColor),
                    )
                    Text(
                        text = title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = if (r != null && !r.resting) studio.terracotta else colors.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (canOpen) {
                        Icon(
                            Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = "专注统计与规则",
                            tint = colors.onSurfaceVariant,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                if (!private) {
                    val subtitle = when {
                        r != null -> b.status(now)
                        total > 0 -> "今日 ${duration(total)}"
                        else -> "未开始"
                    }
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                        color = if (r != null) colors.onSurface else colors.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            Button(
                onClick = { TodoHaptics.confirm(view); dialog = true },
                shape = RoundedCornerShape(999.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = when {
                        r == null -> colors.primary
                        r.resting -> studio.success
                        else -> studio.terracotta
                    },
                    contentColor = if (r == null) colors.onPrimary else Color.White,
                ),
            ) {
                FocusGlyph(r != null, LocalContentColor.current)
                Spacer(Modifier.width(5.dp))
                Text(
                    text = if (r == null) "开始" else countdown(if (r.minutes == null) now - r.startedAt else r.endsAt - now + 999),
                    style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum"),
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                )
            }
        }

        val done = b.finish
        AnimatedVisibility(!private && r == null && done != null && latest?.id == done.id) {
            if (done != null && latest != null) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = studio.surfaceSubtle,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = "本次 ${duration((latest.endedAt ?: latest.endsAt) - latest.startedAt)}",
                                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                                fontWeight = FontWeight.Medium,
                                color = colors.onSurface,
                                modifier = Modifier.weight(1f),
                            )
                            if (done.points > 0) {
                                StatusPill("+${done.points} 分", accent = studio.success)
                            }
                        }
                        Actions {
                            FilledTonalButton(
                                onClick = { repo.start(5, false, true) },
                                shape = RoundedCornerShape(999.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                            ) { Text("休息 5 分") }
                            FilledTonalButton(
                                onClick = { repo.start(b.prefs.minutes, b.prefs.restrict) },
                                shape = RoundedCornerShape(999.dp),
                                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                            ) { Text("再来一轮") }
                            TextButton(onClick = repo::dismiss) { Text("收起") }
                        }
                    }
                }
            }
        }
    }

    if (!dialog) return
    var restrict by remember { mutableStateOf(b.prefs.restrict) }
    var custom by remember { mutableStateOf(b.prefs.minutes?.toString().orEmpty()) }
    fun start(length: Int?) {
        dialog = false
        repo.start(length, restrict)
    }

    WarmStudioAlertDialog(
        onDismissRequest = { dialog = false },
        title = { Text(if (r == null) "开始专注" else title, style = MaterialTheme.typography.titleMedium) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (r == null) {
                    if (!private && (total > 0 || month > 0)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            MetricTile("今日", duration(total), Modifier.weight(1f))
                            MetricTile("本月", duration(month), Modifier.weight(1f))
                        }
                    }
                    Toggle("同时限制娱乐应用", restrict) { restrict = it }
                    val needsSetup = restrict && (
                        !b.prefs.guardActive(b.data.settings, now) ||
                            !repo.permissions.value.ready ||
                            (!b.prefs.guardAllApps && b.prefs.rules.none { it.value.entertainment && it.value.focus })
                        )
                    if (needsSetup) {
                        StatusPill("未授权或未设规则，仍可先计时", accent = studio.warning)
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val chipColors = warmStudioFilterChipColors()
                        listOf(15, 25, 45, 60, 90).forEach { min ->
                            val lastPicked = b.prefs.minutes == min
                            FilterChip(
                                selected = lastPicked,
                                onClick = { start(min) },
                                label = { Text("$min 分", maxLines = 1) },
                                colors = chipColors,
                                border = warmStudioFilterChipBorder(lastPicked),
                            )
                        }
                        FilterChip(
                            selected = b.prefs.minutes == null,
                            onClick = { start(null) },
                            label = { Text("不限时", maxLines = 1) },
                            colors = chipColors,
                            border = warmStudioFilterChipBorder(b.prefs.minutes == null),
                        )
                    }
                    val min = custom.toIntOrNull()
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        NumberField("自定义 (1–720)", custom, Modifier.weight(1f), suffix = "分") { custom = it }
                        Button(
                            onClick = { start(min) },
                            enabled = min in 1..720,
                            shape = RoundedCornerShape(12.dp),
                        ) { Text("开始") }
                    }
                    Note("正计时满 12 小时自动解除本轮手机限制。")
                } else {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = studio.surfaceSubtle,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(vertical = 14.dp, horizontal = 12.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = countdown(now - r.startedAt),
                                style = MaterialTheme.typography.headlineLarge.copy(fontFeatureSettings = "tnum"),
                                fontWeight = FontWeight.SemiBold,
                                color = if (r.resting) studio.success else studio.terracotta,
                            )
                            val meta = when {
                                !r.countingUp -> "剩余 ${countdown(r.endsAt - now + 999)}"
                                r.restrict && !r.protectionElapsed(now) && r.id !in b.released ->
                                    "限制剩余 ${countdown(r.endsAt - now + 999)}"
                                else -> "正计时进行中"
                            }
                            Text(
                                text = meta,
                                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                                color = colors.onSurfaceVariant,
                            )
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        StatusPill(b.status(now), accent = if (r.resting) studio.success else studio.terracotta)
                        StatusPill(repo.syncLabel(now))
                    }
                    if (!r.resting && r.minutes != null) {
                        Actions {
                            listOf(5, 15, 30).forEach {
                                OutlinedButton(
                                    onClick = { repo.extend(r.id, r.opId, it) },
                                    enabled = r.endsAt + it * MINUTE <= r.startedAt + LIMIT,
                                    shape = RoundedCornerShape(999.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                ) { Text("+$it 分") }
                            }
                        }
                    }
                    Button(
                        onClick = { dialog = false; repo.end(r.id) },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(if (r.countingUp) "结束专注" else "提前结束") }
                }
                if (!repo.app.getSystemService(NotificationManager::class.java).areNotificationsEnabled()) {
                    TextButton(
                        onClick = {
                            runCatching {
                                repo.app.startActivity(
                                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                                        .putExtra(Settings.EXTRA_APP_PACKAGE, repo.app.packageName)
                                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                                )
                            }
                        },
                    ) { Text("通知未授权 · 去开启") }
                }
            }
        },
        confirmButton = { TextButton({ dialog = false }) { Text("收起") } },
        dismissButton = { if (canOpen) TextButton({ dialog = false; open() }) { Text("统计与规则") } },
    )
}
