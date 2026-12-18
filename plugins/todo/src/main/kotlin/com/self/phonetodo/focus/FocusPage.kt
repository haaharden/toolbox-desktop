package com.self.phonetodo.focus

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.self.phonetodo.data.label
import com.self.phonetodo.domain.focus.*
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlinx.coroutines.delay

internal data class Span(val first: LocalDate, val last: LocalDate) {
    val count get() = ChronoUnit.DAYS.between(first, last).toInt() + 1
    val dates get() = List(count) { first.plusDays(it.toLong()) }
    fun before(n: Int = count) = Span(first.minusDays(n.toLong()), first.minusDays(1))
}

private fun List<PhoneDay>.sumKnown(value: (PhoneDay) -> Int?): Int? =
    mapNotNull(value).takeIf { it.isNotEmpty() }?.sum()

private fun Int?.time() = this?.let { duration(it * 1000L) } ?: "—"

internal fun List<PhoneDay>.peak(): String? {
    val hours = mapNotNull { it.hourlyFunSec }.ifEmpty { return null }
    val totals = List(24) { i -> hours.sumOf { it[i] } }
    val high = totals.max()
    if (high == 0) return null
    val h = totals.indexOf(high)
    return "$h 点至 ${h + 1} 点 · ${high.time()}"
}

internal fun compareUsage(all: List<PhoneDay>, span: Span, past: Span): String {
    val indexed = all.associateBy { it.day }
    fun daily(period: Span): Int? {
        val samples = period.dates.map { indexed[it.toString()]?.takeIf { row -> row.complete }?.funSec ?: return null }
        return samples.sum() / period.count
    }
    val diff = (daily(span) ?: return "所选日期尚不完整，暂不比较") -
        (daily(past) ?: return "前 ${past.count} 天缺少完整数据，暂不比较")
    val change = when {
        diff == 0 -> "持平"
        diff > 0 -> "多 ${diff.time()}"
        else -> "少 ${(-diff).time()}"
    }
    return "日均娱乐比前 ${past.count} 天$change"
}

@Composable internal fun FocusSummary(repo: FocusRepository, day: String) {
    val book by repo.state.collectAsState()
    var expanded by remember(day) { mutableStateOf(false) }
    Panel {
        TextButton({ expanded = !expanded }) { Text(if (expanded) "收起自动摘要" else "展开专注与数字健康摘要") }
        if (expanded) {
            val date = LocalDate.parse(day)
            val records = book.phoneDays()
            val row = records.firstOrNull { it.day == day }
            val segments = book.data.intervals(System.currentTimeMillis(), ZoneId.systemDefault())[date]
            Note(segments?.let { "专注 ${duration(it.millis())} · ${it.count { s -> s.first }} 次" } ?: "暂无专注记录")
            if (row == null) Note("暂无手机数据") else {
                Note("手机 ${row.screenSec.time()} · 娱乐 ${row.funSec.time()} · 解锁 ${row.unlocks ?: "—"} 次")
                Note(compareUsage(records, Span(date, date), Span(date, date).before(7)))
                Note("最易分心时段 · " + (listOf(row).peak() ?: "暂无记录"))
            }
            ReviewText(book, date)
        }
    }
}

@Composable private fun ReviewText(book: FocusBook, date: LocalDate) {
    val sunday = date.minusDays((date.dayOfWeek.value % 7).toLong())
    listOf("daily:$date" to "每日 AI 总结", "weekly:$sunday" to "每周 AI 复盘 · $sunday").forEach { (id, title) ->
        val result = book.data.reviews.find { it.id == id }
        Text(title, style = MaterialTheme.typography.labelLarge)
        if (result == null) Note("尚未生成。需开启专注同步并在电脑授权个人 AI 管家。")
        else {
            Text(result.summary, style = MaterialTheme.typography.bodyMedium)
            result.suggestions.forEach { Note("• $it") }
        }
    }
    Note("趋势只表示相关性。手机不会直接向模型发送数据。")
}

@Composable internal fun FocusPage(repo: FocusRepository, back: () -> Unit) {
    val book by repo.state.collectAsState()
    val perm by repo.permissions.collectAsState()
    var rules by remember { mutableStateOf(false) }
    var history by remember { mutableStateOf(false) }
    var custom by remember { mutableStateOf(false) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val zone = ZoneId.systemDefault()
    val today = now.local(zone).toLocalDate()
    var span by remember(today) { mutableStateOf(Span(today, today)) }
    val reports = remember(book.measured, book.data.days) { book.phoneDays() }
    val sessions = remember(book.data.sessions, now / 15_000) { book.data.intervals(now, zone) }
    val rows = remember(reports, span) { reports.filter { it.day in span.first.toString()..span.last.toString() } }
    val selected = span.dates.flatMap { sessions[it].orEmpty() }
    val exit = { if (rules || history) { rules = false; history = false } else back() }
    BackHandler { exit() }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, repo) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                now = System.currentTimeMillis()
                repo.refresh(true)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(repo, book.data.settings.peaceUntil) {
        repo.refresh(true)
        var wasPeace = System.currentTimeMillis() < book.data.settings.peaceUntil
        while (true) {
            val peaceActive = now < book.data.settings.peaceUntil
            delay(if (peaceActive) 1_000L else 5_000L)
            now = System.currentTimeMillis()
            val stillPeace = now < book.data.settings.peaceUntil
            if (wasPeace && !stillPeace) {
                repo.tick()
                GuardService.instance?.onPeaceEnded()
            }
            wasPeace = stillPeace
        }
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().safeDrawingPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(exit) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "返回") }
                Text(when { rules -> "专注规则"; history -> "专注历史"; else -> "专注" },
                    Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                if (!rules && !history) {
                    TextButton({ history = true }) { Text("历史") }
                    TextButton({ rules = true }) {
                        Icon(Icons.Rounded.Tune, null, Modifier.size(18.dp))
                        Text(" 规则")
                    }
                }
            }
            if (rules) Rules(repo, book, perm, now)
            else if (history) LazyColumn(contentPadding = PaddingValues(15.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (book.data.sessions.isEmpty()) item { Note("暂无记录，开始一轮专注后会显示在这里。") }
                items(book.data.sessions.sortedByDescending { it.startedAt }, key = { it.id }) { r ->
                    Panel {
                        val start = r.startedAt.local(zone).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
                        val total = if (r.resting) minOf(now, r.endedAt ?: r.endsAt) - r.startedAt
                            else sessions.values.flatten().filter { it.id == r.id }.millis()
                        Text("$start · ${if (r.resting) "休息" else "专注"} ${duration(total)}")
                        Note(when {
                            book.current(now)?.id == r.id -> "进行中"
                            r.countingUp && r.endedAt != null -> "正计时已结束"
                            r.endedAt != null && r.endedAt < r.endsAt -> "提前结束"
                            total < r.endsAt - r.startedAt -> "重叠时段已去重"
                            else -> "已完成"
                        })
                    }
                }
            } else LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item { GlobalGuardPanel(repo, book, perm, now) }
                item { FocusCard(repo, repo.legacy) }
                item {
                    Note(repo.syncLabel(now))
                    if (!perm.usage && book.prefs.collect && span == Span(today, today)) {
                        val local by repo.localOverview.collectAsState()
                        if (local.todayUnlocks > 0 || local.todayScreenMillis > 0) {
                            Note("本机监听到解锁 ${local.todayUnlocks} 次 · 亮屏 ${duration(local.todayScreenMillis)}。仅部分时段，不计达标。")
                        }
                    }
                    if (!book.prefs.collect || !perm.usage) TextButton({ rules = true }) {
                        Text(if (!book.prefs.collect) "手机统计未开启 · 去设置" else "使用情况未授权 · 去设置")
                    } else if (now - book.lastCheck > 20 * MINUTE) Note("手机数据未更新，可能已过时")
                }
                item {
                    Actions {
                        listOf(1, 7, 30).forEach { n ->
                            FilterChip(span.count == n && span.last == today, { span = Span(today.minusDays(n - 1L), today) },
                                { Text(if (n == 1) "今日" else "$n 天") })
                        }
                        FilterChip(span.last != today || span.count !in listOf(1, 7, 30), { custom = true }, { Text("自定义") })
                    }
                    if (span.last != today || span.count > 1) Note("${span.first} 至 ${span.last}")
                }
                item {
                    Panel("专注与使用") {
                        Text(if (selected.isEmpty()) "暂无专注记录" else "${duration(selected.millis())} · ${selected.count { it.first }} 次专注",
                            style = MaterialTheme.typography.titleLarge, color = MaterialTheme.studioColors.terracotta)
                        if (rows.isEmpty()) Note("暂无手机记录。未授权或未采集的日期不计入比较。")
                        else {
                            Text("手机 ${rows.sumKnown { it.screenSec }.time()} · 娱乐 ${rows.sumKnown { it.funSec }.time()}")
                            Text("解锁 ${rows.sumKnown { it.unlocks } ?: "—"} 次 · 主动放弃 ${rows.sumKnown { it.giveUps } ?: "—"} 次")
                            Note("最长连续娱乐 ${rows.mapNotNull { it.longestSec }.maxOrNull().time()} · 专注时打开 ${rows.sumKnown { it.focusOpens } ?: "—"} 次")
                            val distractions = span.dates.sumOf { d -> book.measured[d.toString()]?.apps?.values?.sumOf { it.distractions } ?: 0 }
                            if (distractions > 0) Note("临时放行或提前结束 · 分心 $distractions 次")
                            Note("完整 ${rows.count { it.complete }} 天 · 部分 ${rows.count { !it.complete }} 天 · 缺失 ${span.count - rows.size} 天")
                            Note(compareUsage(reports, span, span.before()))
                            if (rows.any { it.funSec == null }) Note("— 表示未采集。先在规则中选择娱乐应用。")
                        }
                    }
                }
                item {
                    Panel("趋势与小时分布") {
                        val byDate = rows.associateBy { it.day }
                        if (span.count > 1) {
                            val dates = span.dates
                            Bars(dates.map { "${it.monthValue}/${it.dayOfMonth}" }, dates.map { sessions[it]?.millis() },
                                dates.map { byDate[it.toString()]?.funSec?.times(1000L) })
                        }
                        val hours = LongArray(24)
                        selected.forEach { s -> sliceHours(s.from, s.until, zone) { hour, a, b -> hours[hour] += b - a } }
                        val funHours = rows.mapNotNull { it.hourlyFunSec }
                        Bars((0..23).map { "$it 时" }, hours.map { it.takeIf { selected.isNotEmpty() } },
                            List(24) { h -> if (funHours.isEmpty()) null else funHours.sumOf { it[h] } * 1000L })
                        Note("娱乐高峰 · ${rows.peak() ?: "暂无记录"}")
                    }
                }
                item { Ranking(repo, book, span) }
                item { Panel("个人 AI 管家") { ReviewText(book, span.last) } }
            }
        }
    }
    if (custom) RangeDialog(span, today, { custom = false }) { span = it; custom = false }
}

@Composable private fun GlobalGuardPanel(
    repo: FocusRepository,
    book: FocusBook,
    perm: Permissions,
    now: Long,
) {
    val app = repo.app
    val rewardData by repo.rewardData.collectAsState()
    val balance = rewardData.availableBalance()
    val settings = book.data.settings
    val guardOn = settings.guardEnabled || book.prefs.guard
    val peaceActive = settings.peaceActive(now)
    val peaceCost = settings.peaceCost.coerceIn(1, 1000)

    fun openSystem(action: String, withPkg: Boolean = false) {
        val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (withPkg) intent.data = Uri.parse("package:${app.packageName}")
        runCatching { app.startActivity(intent) }.onFailure {
            Toast.makeText(app, "请从系统设置手动打开此权限", Toast.LENGTH_LONG).show()
        }
    }

    Panel("全局防沉迷") {
        Toggle("全局防沉迷总开关", guardOn) { enabled ->
            repo.setGlobalGuard(enabled)
        }
        when {
            !guardOn -> Note("关闭中 · 开启后解锁手机和打开软件都会在屏幕中央弹出大提醒卡。")
            peaceActive -> Text(
                "安心玩免打扰中 · 剩余 ${peaceCountdown(settings.peaceUntil - now)}",
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.studioColors.success,
            )
            !perm.ready -> {
                Text(
                    "缺少以下权限，授权后自动生效：",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.studioColors.terracotta,
                )
                Actions {
                    if (!perm.usage) {
                        OutlinedButton({ openSystem(Settings.ACTION_USAGE_ACCESS_SETTINGS) }) {
                            Text("授权使用情况统计")
                        }
                    }
                    if (!perm.overlay) {
                        OutlinedButton({ openSystem(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, true) }) {
                            Text("授权悬浮窗")
                        }
                    }
                    if (!perm.connected) {
                        OutlinedButton({ openSystem(Settings.ACTION_ACCESSIBILITY_SETTINGS) }) {
                            Text("开启专注提醒服务")
                        }
                    }
                }
            }
            book.prefs.pausedUntil > now -> Note("临时暂停中 · 还剩 ${duration(book.prefs.pausedUntil - now)}")
            book.prefs.guardAllApps -> Text(
                "全局守护中（解锁与打开软件均提醒）",
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.studioColors.success,
            )
            else -> Note("已开启（仅提醒规则页中选中的娱乐应用）")
        }

        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))

        if (peaceActive) {
            Actions {
                FilledTonalButton(
                    onClick = {
                        repo.redeemPeacePlay().onSuccess {
                            Toast.makeText(app, "已续兑 30 分钟安心玩", Toast.LENGTH_SHORT).show()
                        }.onFailure { err ->
                            Toast.makeText(app, err.message ?: "积分不足", Toast.LENGTH_SHORT).show()
                        }
                    },
                    enabled = balance >= peaceCost,
                ) {
                    Text("续兑 30 分钟（-${peaceCost} 分 · 余额 $balance）")
                }
                OutlinedButton(
                    onClick = {
                        repo.endPeacePlayEarly()
                        Toast.makeText(app, "已提前结束安心玩，恢复防沉迷守护", Toast.LENGTH_SHORT).show()
                    },
                ) {
                    Text("提前结束")
                }
            }
        } else {
            Button(
                onClick = {
                    repo.redeemPeacePlay().onSuccess {
                        Toast.makeText(app, "已兑换 30 分钟安心玩免打扰", Toast.LENGTH_SHORT).show()
                    }.onFailure { err ->
                        Toast.makeText(app, err.message ?: "积分不足", Toast.LENGTH_SHORT).show()
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                enabled = balance >= peaceCost,
                shape = RoundedCornerShape(12.dp),
            ) {
                Text("花 $peaceCost 积分安心玩 30 分钟（当前余额 $balance）")
            }
            if (balance < peaceCost) {
                Note("积分不足，还差 ${peaceCost - balance} 分可兑换 30 分钟双端免打扰。")
            }
        }
    }
}

@Composable private fun Bars(labels: List<String>, focus: List<Long?>, funMs: List<Long?>) {
    val max = maxOf(1L, (focus + funMs).filterNotNull().maxOrNull() ?: 1)
    val warm = MaterialTheme.studioColors.terracotta
    val cool = MaterialTheme.studioColors.success
    var selected by remember(labels) { mutableIntStateOf(labels.indices.maxByOrNull {
        (focus[it] ?: 0) + (funMs[it] ?: 0)
    } ?: 0) }
    fun value(v: Long?) = v?.let(::duration) ?: "—"
    fun desc(i: Int) = "${labels[i]} · 专注 ${value(focus[i])} · 娱乐 ${value(funMs[i])}"
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("专注", color = warm, style = MaterialTheme.typography.labelMedium)
        Text("娱乐", color = cool, style = MaterialTheme.typography.labelMedium)
        Note("左右滑动，点选查看")
    }
    Note(desc(selected))
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        labels.forEachIndexed { i, label ->
            Column(Modifier.width(if (labels.size == 24) 40.dp else 54.dp)
                .semantics { contentDescription = desc(i) }.clickable { selected = i },
                horizontalAlignment = Alignment.CenterHorizontally) {
                Row(Modifier.height(68.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    listOf(focus[i] to warm, funMs[i] to cool).forEach { (v, color) ->
                        if (v == null) Note("–") else Box(Modifier.width(9.dp)
                            .height((64f * v / max).coerceAtLeast(1f).dp).background(color, RoundedCornerShape(4.dp)))
                    }
                }
                Text(label, style = MaterialTheme.typography.labelSmall, fontWeight = if (i == selected) FontWeight.Bold else FontWeight.Normal)
            }
        }
    }
}

@Composable private fun Ranking(repo: FocusRepository, book: FocusBook, span: Span) {
    var order by remember { mutableIntStateOf(0) }
    var all by remember { mutableStateOf(false) }
    val rows = remember(book.measured, span) {
        span.dates.flatMap { book.measured[it.toString()]?.apps.orEmpty().entries }.groupBy { it.key }
            .map { (pkg, list) -> AppTotal(repo.app.label(pkg) ?: pkg.substringAfterLast('.'),
                (list.sumOf { it.value.millis } / 1000).toInt(), list.sumOf { it.value.opens }, list.sumOf { it.value.gives }) }
    }
    Panel("本机应用排行") {
        Actions { listOf("时长", "打开", "放弃").forEachIndexed { i, label -> FilterChip(order == i, { order = i }, { Text(label) }) } }
        if (rows.isEmpty()) Note("暂无记录")
        rows.sortedByDescending { when (order) { 0 -> it.seconds; 1 -> it.opens; else -> it.giveUps } }
            .take(if (all) rows.size else 5).forEach {
                Row {
                    Text(it.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    Note("${it.seconds.time()} · ${it.opens} 次 · 放弃 ${it.giveUps}")
                }
            }
        if (rows.size > 5) TextButton({ all = !all }) { Text(if (all) "收起" else "查看全部") }
    }
}

@Composable private fun RangeDialog(span: Span, today: LocalDate, close: () -> Unit, done: (Span) -> Unit) {
    var a by remember { mutableStateOf(span.first.toString()) }
    var b by remember { mutableStateOf(span.last.toString()) }
    val valid = runCatching { Span(LocalDate.parse(a), LocalDate.parse(b)) }.getOrNull()
        ?.takeIf { !it.last.isAfter(today) && it.count in 1..366 }
    WarmStudioAlertDialog(close, { Text("自定义范围") }, {
        Column {
            OutlinedTextField(a, { a = it }, label = { Text("开始日期") }, singleLine = true)
            OutlinedTextField(b, { b = it }, label = { Text("结束日期") }, singleLine = true)
            Note("格式 YYYY-MM-DD，最多 366 天，不含未来。")
        }
    }, { TextButton({ valid?.let(done) }, enabled = valid != null) { Text("查看") } },
        { TextButton(close) { Text("取消") } })
}
