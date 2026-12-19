package com.self.phonetodo.focus

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.label
import com.self.phonetodo.domain.focus.*
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import java.time.LocalTime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable internal fun Rules(repo: FocusRepository, b: FocusBook, perm: Permissions, now: Long) {
    val app = repo.app
    val p = b.prefs
    var picker by remember { mutableStateOf(false) }
    var target by remember { mutableStateOf<String?>(null) }
    var period by remember { mutableIntStateOf(-1) }
    fun system(action: String, pkg: Boolean = false) {
        val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (pkg) intent.data = Uri.parse("package:${app.packageName}")
        runCatching { app.startActivity(intent) }.onFailure {
            Toast.makeText(app, "请从系统设置手动打开此权限", Toast.LENGTH_LONG).show()
        }
    }
    if (picker) {
        BackHandlerForPicker { picker = false }
        AppPicker(repo, p) { target = it }
    } else LazyColumn(contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            val guardOn = b.data.settings.guardEnabled || p.guard
            Panel("手机统计与防沉迷") {
                Note("使用应用标识和时间，依据窗口类型和音频模式避让通话及必要操作。原始事件留在手机，不读取界面、聊天、网址、键盘或截图。拒绝授权仍可计时。")
                Toggle("本机应用统计", p.collect) { value ->
                    if (!value && guardOn) repo.setGlobalGuard(false)
                    repo.preferences { it.copy(collect = value, guard = value && it.guard) }
                }
                TextButton({ system(Settings.ACTION_USAGE_ACCESS_SETTINGS) }) {
                    Text("使用情况访问 · " + if (perm.usage) "已允许，可撤销" else "未授权")
                }
                Toggle("全局防沉迷总开关", guardOn) { value -> repo.setGlobalGuard(value) }
                Toggle("对所有非白名单应用生效", p.guardAllApps) { value -> repo.preferences { it.copy(guardAllApps = value) } }
                Note("防沉迷需专注提醒服务与悬浮窗权限。开启「对所有非白名单应用生效」后，除系统/电话/支付与设为「必要」的应用外，打开任何第三方软件（含微信/QQ 普通页）都会弹出居中大提醒卡（未单独配置默认冷静 3 秒）；微信/QQ 的付款码、扫一扫与音视频通话页会自动放行。")
                Actions {
                    TextButton({ system(Settings.ACTION_ACCESSIBILITY_SETTINGS) }) {
                        Text("专注提醒服务 · " + if (perm.connected) "已连接" else "未连接")
                    }
                    TextButton({ system(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, true) }) {
                        Text("显示在上层 · " + if (perm.overlay) "已允许" else "未授权")
                    }
                }
                if (guardOn) {
                    Note(when {
                        b.data.settings.peaceActive(now) -> "安心玩免打扰中 · 剩余 ${peaceCountdown(b.data.settings.peaceUntil - now)}"
                        p.pausedUntil > now -> "还将暂停 ${duration(p.pausedUntil - now)}"
                        !perm.ready -> "缺权限 · 暂不拦截"
                        !p.guardAllApps && p.rules.none { it.value.entertainment } -> "尚未选择娱乐应用"
                        else -> b.status(now)
                    })
                    OutlinedButton({ repo.preferences { it.copy(pausedUntil = if (p.pausedUntil > now) 0 else now + 30 * MINUTE) } }) {
                        Text(if (p.pausedUntil > now) "恢复提醒" else "暂停提醒 30 分钟")
                    }
                }
            }
        }
        item {
            Panel("我的应用") {
                Note(
                    if (p.guardAllApps) "当前对所有非白名单应用生效。将常用工具设为「必要」即可免提醒；设为高沉迷/易分心可自定义等待秒数与每日上限。"
                    else "当前仅提醒高沉迷/易分心应用。必要、其他、系统和敏感应用始终放行。",
                )
                Button({ picker = true }) { Text("选择或调整应用") }
                p.rules.forEach { (pkg, rule) ->
                    val status = appRuleStatusLabel(rule, p.guardAllApps, app.eligible(pkg))
                    TextButton({ target = pkg }) { Text("${app.label(pkg) ?: "未安装"} · $status") }
                }
            }
        }
        item {
            Panel("定时保护") {
                Note("按起始星期生效，结束早于开始时跨午夜。保护期只对娱乐应用加强提醒，休息优先。")
                p.periods.forEachIndexed { i, rule ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f).clickable { period = i }.padding(vertical = 6.dp)) {
                            Text("${rule.name} · ${hhmm(rule.start)}–${hhmm(rule.end)}")
                            Note(rule.weekdays.sorted().joinToString(" ") { "一二三四五六日"[it - 1].toString() } + " · 编辑")
                        }
                        Switch(rule.enabled, { value -> repo.preferences { prefs ->
                            prefs.copy(periods = prefs.periods.mapIndexed { n, v -> if (n == i) v.copy(enabled = value) else v })
                        } })
                    }
                }
            }
        }
        item {
            Panel("频繁解锁轻提醒") {
                Toggle("发送静默提醒", p.remind) { value -> repo.preferences { it.copy(remind = value) } }
                if (p.remind) {
                    Note("需开启本机统计、后台服务和通知。只认系统解锁。")
                    Counter("10 分钟内解锁", p.threshold, 2..30) { n -> repo.preferences { it.copy(threshold = n) } }
                    Counter("1 分钟内解锁", p.rapid, 2..10) { n -> repo.preferences { it.copy(rapid = n) } }
                    Counter("连续短时未打开应用", p.brief, 2..10) { n -> repo.preferences { it.copy(brief = n) } }
                    Counter("冷却分钟", p.cooldownMin, 5..180, 5) { n -> repo.preferences { it.copy(cooldownMin = n) } }
                }
            }
        }
        item { GoalPanel(repo, b) }
        item {
            Panel("私人 Drive") {
                Note("在全局云同步中单独勾选专注。会话、回执、目标和复盘随该组同步。以下选项仅影响后续上传，既有云端历史仍保留。")
                Toggle("同步每日手机汇总", p.share) { value -> repo.preferences { it.copy(share = value, shareApps = value && it.shareApps) } }
                if (p.share) Toggle("包含应用名称与汇总排行", p.shareApps) { value -> repo.preferences { it.copy(shareApps = value) } }
                Note(repo.syncLabel(now))
            }
        }
    }
    target?.let { pkg ->
        AppRuleDialog(app.label(pkg) ?: "应用", p.rules[pkg] ?: AppRule(), app.eligible(pkg),
            close = { target = null }) { value ->
            repo.preferences { it.copy(rules = if (value == null) it.rules - pkg else it.rules + (pkg to value)) }
            target = null
        }
    }
    if (period >= 0) PeriodDialog(p.periods[period], { period = -1 }) { value ->
        repo.preferences { it.copy(periods = it.periods.mapIndexed { i, rule -> if (i == period) value else rule }) }
        period = -1
    }
}

@Composable private fun BackHandlerForPicker(close: () -> Unit) {
    androidx.activity.compose.BackHandler { close() }
    TextButton(close) { Text("返回规则") }
}

@Composable private fun AppPicker(repo: FocusRepository, prefs: Preferences, select: (String) -> Unit) {
    val app = repo.app
    var query by remember { mutableStateOf("") }
    val apps by produceState<List<Triple<String, String, Boolean>>?>(null) {
        value = withContext(Dispatchers.IO) {
            val protected = app.protectedHandlers()
            @Suppress("DEPRECATION")
            app.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
                .map { it.activityInfo.packageName to it.loadLabel(app.packageManager).toString() }
                .distinctBy { it.first }
                .sortedBy { it.second }
                .map { (pkg, name) -> Triple(pkg, name, app.eligible(pkg, protected)) }
        }
    }
    OutlinedTextField(query, { query = it }, Modifier.padding(horizontal = 14.dp).fillMaxWidth(), singleLine = true, label = { Text("搜索应用") })
    LazyColumn(contentPadding = PaddingValues(14.dp)) {
        if (apps == null) item { Note("正在读取可启动应用…") }
        items(apps.orEmpty().filter { it.second.contains(query, true) }, key = { it.first }) { (pkg, name, isEligible) ->
            Row(Modifier.fillMaxWidth().clickable { select(pkg) }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(name, Modifier.weight(1f))
                Note(appRuleStatusLabel(prefs.rules[pkg], prefs.guardAllApps, isEligible))
            }
        }
    }
}

@Composable private fun Counter(label: String, value: Int, range: IntRange, step: Int = 1, set: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
        TextButton({ set(value - step) }, enabled = value - step in range) { Text("−") }
        Text(value.toString())
        TextButton({ set(value + step) }, enabled = value + step in range) { Text("＋") }
    }
}

@Composable private fun AppRuleDialog(name: String, initial: AppRule, eligible: Boolean, close: () -> Unit, done: (AppRule?) -> Unit) {
    var rule by remember { mutableStateOf(if (eligible) initial else initial.copy(group = Group.NECESSARY)) }
    var limit by remember { mutableStateOf(rule.limitMin?.toString().orEmpty()) }
    WarmStudioAlertDialog(close, { Text(name) }, {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            if (!eligible) Note("系统或敏感应用始终放行（系统豁免）。")
            Actions {
                Group.entries.forEach { group ->
                    FilterChip(rule.group == group, { rule = rule.copy(group = group) }, { Text(group.label) },
                        enabled = eligible || group == Group.OTHER || group == Group.NECESSARY)
                }
            }
            if (eligible) {
                Note(
                    "高沉迷 / 易分心：防沉迷提醒 + 计入每日娱乐时长，可设自定义冷静秒数、每日上限与定时保护加强拦截。\n" +
                        "其他（默认）：开启全应用防沉迷时默认提醒（冷静 3 秒 / 每 5 分钟复提醒）。\n" +
                        "必要：加入免打扰白名单，不再弹出提醒。",
                )
            }
            if (rule.entertainment) {
                Toggle("日常打开提醒", rule.daily) { rule = rule.copy(daily = it) }
                Toggle("专注期加强提醒", rule.focus) { rule = rule.copy(focus = it) }
                Counter("等待秒数", rule.waitSec, 1..60) { rule = rule.copy(waitSec = it) }
                NumberField("每日上限分钟 · 留空不限", limit) { limit = it }
                Note("1 至 1440 分钟。到期续用依次等 10 秒、20 秒、2 分钟。")
            }
            TextButton({ done(null) }) { Text("移除规则") }
        }
    }, { TextButton({ done(rule.copy(limitMin = limit.toIntOrNull())) },
        enabled = !rule.entertainment || limit.isEmpty() || limit.toIntOrNull() in 1..1440) { Text("保存") } },
        { TextButton(close) { Text("取消") } })
}

private fun hhmm(min: Int) = LocalTime.of(min / 60, min % 60).toString()
private fun inputTime(v: String) = runCatching { LocalTime.parse(v).toSecondOfDay() / 60 }.getOrNull()
@Composable private fun PeriodDialog(initial: Protection, close: () -> Unit, done: (Protection) -> Unit) {
    var days by remember { mutableStateOf(initial.weekdays) }
    var start by remember { mutableStateOf(hhmm(initial.start)) }
    var end by remember { mutableStateOf(hhmm(initial.end)) }
    val from = inputTime(start)
    val to = inputTime(end)
    WarmStudioAlertDialog(close, { Text(initial.name) }, {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Actions {
                (1..7).forEach { n ->
                    FilterChip(n in days, { days = if (n in days) days - n else days + n }, { Text("一二三四五六日"[n - 1].toString()) })
                }
            }
            OutlinedTextField(start, { start = it }, label = { Text("开始 HH:mm") }, singleLine = true)
            OutlinedTextField(end, { end = it }, label = { Text("结束 HH:mm") }, singleLine = true)
            Note("至少选择一天。开始和结束不能相同。")
        }
    }, { TextButton({ done(initial.copy(weekdays = days, start = from!!, end = to!!)) },
        enabled = days.isNotEmpty() && from != null && to != null && from != to) { Text("保存") } },
        { TextButton(close) { Text("取消") } })
}

@Composable private fun GoalPanel(repo: FocusRepository, book: FocusBook) {
    val goals = book.data.settings
    val days = book.phoneDays().filter { it.closed(System.currentTimeMillis()) && it.unlocks != null && it.funSec != null }.take(7)
    var cap by remember(goals.cap) { mutableStateOf(goals.cap.toString()) }
    var peaceCost by remember(goals.peaceCost) { mutableStateOf(goals.peaceCost.toString()) }
    var unlock by remember(goals.unlockGoal) { mutableStateOf(goals.unlockGoal?.toString().orEmpty()) }
    var funMin by remember(goals.funGoalMin) { mutableStateOf(goals.funGoalMin?.toString().orEmpty()) }
    Panel("积分、安心玩与目标") {
        Toggle("启用专注积分", goals.enabled) { value -> repo.goals { it.copy(enabled = value) } }
        Note("每累计 25 分钟 +3，满 2 小时 +5、4 小时 +10。三个目标各 +5。按上海时间结算。")
        NumberField("每日上限 0 至 500", cap) { cap = it }
        NumberField("安心玩 30 分钟积分单价（1 至 1000，默认 40）", peaceCost) { peaceCost = it }
        if (days.size < 7) Note("首周观察 · 已有 ${days.size}/7 个完整统计日。选择娱乐应用后才可形成基准。")
        else {
            val baseU = days.sumOf { it.unlocks!! } / 7
            val baseF = days.sumOf { it.funSec!! } / 420
            Note("首周日均解锁 $baseU 次，娱乐 $baseF 分钟。目标可留空。")
            TextButton({ unlock = (baseU * 9 / 10).toString(); funMin = (baseF * 9 / 10).toString() }) { Text("试试减少 10%") }
            NumberField("解锁目标次数", unlock) { unlock = it }
            Note("启用解锁目标后，原两档默认解锁奖励不再叠加。")
            NumberField("娱乐目标分钟", funMin) { funMin = it }
            Toggle("睡前保护达标奖", goals.bedtimeGoal) { value -> repo.goals { it.copy(bedtimeGoal = value) } }
        }
        val valid = cap.toIntOrNull() in 0..500 &&
            peaceCost.toIntOrNull() in 1..1000 &&
            (funMin.isEmpty() || funMin.toIntOrNull() in 0..1440)
        OutlinedButton({
            repo.goals {
                it.copy(
                    cap = cap.toInt(),
                    peaceCost = peaceCost.toInt(),
                    unlockGoal = unlock.toIntOrNull(),
                    funGoalMin = funMin.toIntOrNull(),
                )
            }
        },
            enabled = valid && (cap.toIntOrNull() != goals.cap ||
                peaceCost.toIntOrNull() != goals.peaceCost ||
                unlock.toIntOrNull() != goals.unlockGoal ||
                funMin.toIntOrNull() != goals.funGoalMin)) {
            Text("保存积分与安心玩设置")
        }
    }
}
