package com.self.phonetodo.focus

import android.app.NotificationManager
import android.content.Intent
import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.focus.*
import com.self.phonetodo.model.FocusTracker
import com.self.phonetodo.ui.components.FocusGlyph
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.delay

@Composable internal fun Note(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable internal fun Panel(title: String = "", content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (title.isNotBlank()) Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            content()
        }
    }
}

@Composable internal fun Toggle(label: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, role = Role.Switch, onValueChange = change),
        verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Switch(checked, onCheckedChange = null)
    }
}

@Composable internal fun NumberField(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(value, { if (it.length <= 4 && it.all(Char::isDigit)) onChange(it) },
        Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), shape = RoundedCornerShape(12.dp))
}

@Composable internal fun Actions(content: @Composable FlowRowScope.() -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp), content = content)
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
    if (r.resting) return "休息中 · 暂停娱乐干预"
    if (!r.restrict) return "手机限制未开启"
    if (r.protectionElapsed(now) || r.id in released) return "本轮手机限制已解除"
    val ack = data.ack?.takeIf { it.sessionId == r.id && it.opId == r.opId &&
        it.at in r.updatedAt..now && now - it.at <= 90_000 }
    return when (ack?.status) {
        "applied" -> if (executing == r.id) "手机限制已生效" else "手机未确认"
        "permission" -> "手机缺权限"
        "disabled" -> "手机未开启或已暂停"
        else -> "手机未确认"
    }
}

internal fun FocusRepository.syncLabel(now: Long): String {
    val drive = cloud
    if (drive == null || !drive.active("focus")) return "仅本机 · 云同步未开启"
    val last = drive.lastSync("focus")
    return when {
        drive.pending("focus") -> "同步中"
        last == 0L || now - last !in 0..90_000 -> "离线或未确认"
        else -> "已同步 · ${(now - last) / 1000} 秒前"
    }
}

@Composable internal fun FocusCard(repo: FocusRepository, legacy: FocusTracker?, private: Boolean = false, open: (() -> Unit)? = null) {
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
                (!latest.countingUp || latest.id !in b.released)) repo.tick()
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
        else -> "专注进行中"
    }
    val canOpen = open != null && !private
    val accent = MaterialTheme.studioColors.terracotta
    val colors = MaterialTheme.colorScheme
    Panel {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Column(Modifier.weight(1f).heightIn(min = 48.dp)
                .clickable(enabled = canOpen, role = Role.Button, onClickLabel = "查看专注统计") { open?.invoke() },
                verticalArrangement = Arrangement.Center) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f, false), style = MaterialTheme.typography.titleSmall,
                        color = if (r != null) accent else colors.onSurface)
                    if (canOpen) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, "专注统计与规则", Modifier.size(18.dp))
                }
                if (!private) Note(if (r != null) b.status(now) else if (total > 0) "今日 ${duration(total)}" else "统计与规则")
            }
            Button(onClick = { TodoHaptics.confirm(view); dialog = true }, shape = RoundedCornerShape(12.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 9.dp),
                colors = ButtonDefaults.buttonColors(containerColor = if (r != null) accent else colors.primary)) {
                FocusGlyph(r != null, LocalContentColor.current)
                Spacer(Modifier.width(5.dp))
                Text(if (r == null) "开始专注" else countdown(if (r.minutes == null) now - r.startedAt else r.endsAt - now + 999))
            }
        }
        val done = b.finish
        AnimatedVisibility(!private && r == null && done != null && latest?.id == done.id) {
            if (done != null && latest != null) Column {
                Note("本次 ${duration((latest.endedAt ?: latest.endsAt) - latest.startedAt)} · 今日 ${duration(total)} · 本次入账 +${done.points} 分")
                Actions {
                    TextButton({ repo.start(5, false, true) }) { Text("休息 5 分钟") }
                    TextButton({ repo.start(b.prefs.minutes, b.prefs.restrict) }) { Text("再来一轮") }
                    TextButton(repo::dismiss) { Text("收起") }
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
    WarmStudioAlertDialog(onDismissRequest = { dialog = false },
        title = { Text(if (r == null) "开始专注" else title, style = MaterialTheme.typography.titleMedium) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (r == null) {
                    Toggle("同时限制手机娱乐应用", restrict) { restrict = it }
                    if (restrict && (!b.prefs.guardActive(b.data.settings, now) || !repo.permissions.value.ready ||
                        (!b.prefs.guardAllApps && b.prefs.rules.none { it.value.entertainment && it.value.focus })))
                        Note("手机尚未就绪，可先计时。前往专注 → 规则开启全局防沉迷与权限。")
                    if (!private && month > 0) Note("今日 ${duration(total)} · 本月 ${duration(month)}")
                    Note("上次选择 · " + (b.prefs.minutes?.let { "$it 分钟" } ?: "正计时"))
                    Actions {
                        listOf(15, 25, 45, 60, 90).forEach { min ->
                            FilledTonalButton({ start(min) }) { Text("$min 分") }
                        }
                        OutlinedButton({ start(null) }) { Text("不限时") }
                    }
                    Note("正计时由你结束。12 小时后只解除本轮手机限制。")
                    NumberField("自定义分钟 · 1 至 720", custom) { custom = it }
                    val min = custom.toIntOrNull()
                    Button({ start(min) }, Modifier.fillMaxWidth(), enabled = min in 1..720) { Text("按自定义时长开始") }
                } else {
                    Text("已用 ${countdown(now - r.startedAt)}", style = MaterialTheme.typography.titleMedium)
                    when {
                        !r.countingUp -> Text("剩余 " + countdown(r.endsAt - now + 999))
                        r.restrict && !r.protectionElapsed(now) && r.id !in b.released ->
                            Text("本轮手机限制最多还剩 " + countdown(r.endsAt - now + 999))
                        else -> Note("正计时继续，直至你主动结束。")
                    }
                    Note(b.status(now) + " · " + repo.syncLabel(now))
                    if (!r.resting && r.minutes != null) Actions {
                        listOf(5, 15, 30).forEach {
                            OutlinedButton({ repo.extend(r.id, r.opId, it) }, enabled = r.endsAt + it * MINUTE <= r.startedAt + LIMIT) {
                                Text("+$it 分")
                            }
                        }
                    }
                    Button({ dialog = false; repo.end(r.id) }, Modifier.fillMaxWidth()) { Text(if (r.countingUp) "结束专注" else "提前结束") }
                }
                if (!repo.app.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
                    TextButton({
                        runCatching { repo.app.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, repo.app.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    }) { Text("通知未授权 · 去设置") }
            }
        },
        confirmButton = { TextButton({ dialog = false }) { Text("收起") } },
        dismissButton = { if (canOpen) TextButton({ dialog = false; open() }) { Text("统计与规则") } },
    )
}
