package com.self.phonetodo.focus

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.PowerManager
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.*
import com.self.phonetodo.data.usageMarks
import com.self.phonetodo.domain.focus.*
import com.self.toolbox.pluginapi.findToolboxService
import java.time.ZoneId
import kotlinx.coroutines.*

@Suppress("DEPRECATION")
internal fun Context.protectedHandlers(): Set<String> = buildSet {
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    val actions = listOf(home, Intent(Intent.ACTION_DIAL, Uri.parse("tel:")),
        Intent(MediaStore.ACTION_IMAGE_CAPTURE), Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0")),
        Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName")),
        Intent(android.provider.Settings.ACTION_SETTINGS), Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay")))
    for (intent in actions) packageManager.queryIntentActivities(intent, 0).forEach { add(it.activityInfo.packageName) }
    add(packageName)
    addAll(getSystemService(android.view.inputmethod.InputMethodManager::class.java).inputMethodList.map { it.packageName })
}

@Suppress("DEPRECATION")
internal fun Context.eligible(pkg: String, protected: Set<String> = protectedHandlers()) =
    !sensitive(pkg) && pkg !in protected && runCatching {
        val info = packageManager.getApplicationInfo(pkg, 0)
        val name = packageManager.getApplicationLabel(info).toString()
        info.flags and ApplicationInfo.FLAG_SYSTEM == 0 && packageManager.getLaunchIntentForPackage(pkg) != null &&
            !Regex("银行|钱包|支付|地图|导航|相机|电话|急救|设置|权限|桌面|输入法|密码|认证|金融|安全中心").containsMatchIn(name)
    }.getOrDefault(false)

/** Separate from the assistant service. Only TYPE_WINDOW_STATE_CHANGED + package identity. */
class GuardService : AccessibilityService() {
    companion object {
        @Volatile internal var instance: GuardService? = null
    }
    @Volatile internal var available = false
    private val main = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val windows by lazy { getSystemService(WindowManager::class.java) }
    private val repo get() = findToolboxService<FocusRepository>()
    private var foreground = ""
    private var prompt: View? = null
    private var job: Job? = null
    private var bypassUntil = 0L

    override fun onServiceConnected() {
        instance = this
        available = true
        repo?.refresh()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val prefs = repo?.state?.value?.prefs
        if (prefs == null || !prefs.collect || !prefs.guard) { clearPrompt(); return }
        val pkg = event.packageName?.toString().orEmpty()
        if (!available) {
            available = true
            repo?.refresh()
        }
        if (pkg == packageName && prompt != null) {
            // Own overlay events have no corresponding foreground activity. A genuine
            // return to Toolbox must still dismiss an outstanding prompt.
            main.launch {
                delay(120)
                val realSwitch = withContext(Dispatchers.IO) {
                    val now = System.currentTimeMillis()
                    usageMarks(now - 2000, now)?.lastOrNull { it.signal == Signal.RESUME }?.pkg == packageName
                }
                if (realSwitch) clearPrompt()
            }
            return
        }
        if (pkg == foreground && (prompt != null || job?.isActive == true)) return
        hide()
        foreground = pkg
        if (prefs.entertainment(pkg) && !sensitive(pkg)) reevaluate()
    }

    private fun unlocked() = getSystemService(PowerManager::class.java).isInteractive &&
        !getSystemService(KeyguardManager::class.java).isKeyguardLocked

    internal fun clearPrompt() {
        main.launch { foreground = ""; hide() }
    }

    private fun hide() {
        job?.cancel()
        job = null
        prompt?.let { runCatching { windows.removeViewImmediate(it) } }
        prompt = null
    }

    internal fun reevaluate() {
        main.launch {
            hide()
            val pkg = foreground
            val owner = repo ?: return@launch
            if (!unlocked() || !owner.state.value.prefs.entertainment(pkg) || !available) return@launch
            job = main.launch {
                try {
                    delay(400)
                    evaluate(pkg, owner)
                } catch (_: CancellationException) {
                    // Another foreground event already took over.
                } catch (_: Exception) {
                    if (isActive) {
                        available = false
                        owner.guardInterrupted()
                        hide()
                        owner.refresh()
                    }
                }
            }
        }
    }

    private suspend fun evaluate(pkg: String, owner: FocusRepository) {
        val b = owner.state.value
        val check = System.currentTimeMillis()
        if (!b.prefs.guard || !owner.readPermissions().ready || !eligible(pkg)) return
        val zone = ZoneId.systemDefault()
        val date = check.local(zone).toLocalDate()
        val key = date.toString()
        val measured = withContext(Dispatchers.IO) {
            val marks = usageMarks(date.start(zone) - LIMIT, check) ?: return@withContext null
            measure(marks, date, zone, check, b.prefs, b.data.intervals(check, zone)[date].orEmpty(),
                b.observedSince, b.measured[key]?.apps.orEmpty())
        }
        // Ambiguous top or multi-resume: never draw over the other pane.
        if (measured?.top != pkg || measured.split || !unlocked() || foreground != pkg) return
        val now = System.currentTimeMillis()
        val pass = b.passes[pkg]
        val usage = measured.apps[pkg] ?: Usage()
        val round = b.current(now)
        val rule = b.prefs.rules[pkg] ?: return
        val gate = b.prefs.gate(pkg, now.local(zone), round, b.executing, pass, usage.millis)
        val periodEdge = b.prefs.periods.mapNotNull { it.nextChange(now.local(zone)) }.minOrNull()
        val deadline = listOfNotNull(round?.endsAt, pass?.until, periodEdge, b.prefs.pausedUntil,
            rule.limitMin?.let { now + it * MINUTE - usage.millis }, bypassUntil,
            date.plusDays(1).start(zone)).filter { it > now }.minOrNull()
        if (gate == null || now < bypassUntil) {
            if (deadline != null) {
                delay(deadline - now + 100)
                reevaluate()
            }
            return
        }
        if (!owner.readPermissions().ready) return
        showPrompt(pkg, owner, gate, round, usage, now, deadline)
    }

    private fun dp(size: Int) = (resources.displayMetrics.density * size).toInt()
    private fun background(color: String, radius: Int) = GradientDrawable().apply {
        setColor(Color.parseColor(color))
        cornerRadius = dp(radius).toFloat()
    }

    private suspend fun showPrompt(pkg: String, owner: FocusRepository, gate: Gate, round: Round?,
        row: Usage, now: Long, boundary: Long?) {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(15), dp(18), dp(12))
            background = background("#FFFAF5", 20)
        }
        fun caption(size: Float, label: String) = TextView(this).apply {
            text = label
            textSize = size
            setTextColor(Color.parseColor("#483A32"))
            setPadding(0, dp(4), 0, dp(7))
            column.addView(this)
        }
        fun button(label: String, primary: Boolean = false, click: () -> Unit) = Button(this).apply {
            text = label
            textSize = 15f
            minHeight = dp(48)
            setTextColor(Color.parseColor(if (primary) "#FFFFFF" else "#80422F"))
            background = background(if (primary) "#A5472C" else "#FFF1E6", 12)
            setOnClickListener { if (prompt != null) click() }
            column.addView(this, LinearLayout.LayoutParams(-1, -2).also { it.topMargin = dp(6) })
        }
        val strong = gate.strong
        caption(18f, when {
            gate.mode == "schedule" -> "定时保护中"
            strong -> "专注进行中"
            gate.limit -> "今日额度已用完"
            gate.renewals >= 3 -> "建议先冷静 2 分钟"
            gate.renewal -> "这段时间到了"
            else -> "现在真的想打开吗？"
        })
        val detail = caption(14f, "今日已打开 ${row.opens} 次 · 已用 ${duration(row.millis)}")
        fun leave() {
            clearPrompt()
            if (performGlobalAction(GLOBAL_ACTION_HOME)) owner.decision(pkg, true)
        }
        button("放弃并返回桌面", true, ::leave)
        fun escape() {
            bypassUntil = System.currentTimeMillis() + 3 * MINUTE
            clearPrompt()
            runCatching { owner.preferences { it.copy(pausedUntil = bypassUntil) } }
        }
        button("紧急退出 · 暂停 3 分钟", click = ::escape)
        val countdown = caption(14f, "")
        val choices = mutableListOf<Button>()
        fun allow(minutes: Int) {
            if (!unlocked() || foreground != pkg || !owner.readPermissions().ready) {
                clearPrompt()
                return
            }
            if (strong) owner.decision(pkg, false)
            owner.pass(pkg, gate, minutes)
        }
        if (strong) {
            button("长按临时放行 3 分钟") { countdown.text = "请长按确认临时放行" }
                .setOnLongClickListener { allow(3); true }
            if (round != null && gate.mode == round.id) button("结束本轮并记录分心") {
                owner.decision(pkg, false)
                owner.end(round.id)
            }
        } else if (!gate.limit) {
            choices += button(if (gate.renewal) "续 5 分钟" else "使用 5 分钟") { allow(5) }
            if (!gate.renewal) {
                choices += button("使用 15 分钟") { allow(15) }
                val custom = caption(14f, "自定义 10 分钟")
                val slider = SeekBar(this).apply {
                    max = 179
                    progress = 9
                    minimumHeight = dp(48)
                    contentDescription = "自定义分钟"
                    setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                        override fun onProgressChanged(bar: SeekBar?, v: Int, user: Boolean) { custom.text = "自定义 ${v + 1} 分钟" }
                        override fun onStartTrackingTouch(bar: SeekBar?) {}
                        override fun onStopTrackingTouch(bar: SeekBar?) {}
                    })
                }
                column.addView(slider)
                choices += button("按自定义时间使用") { allow(slider.progress + 1) }
            }
        }
        choices.forEach { it.isEnabled = false }
        val root = ScrollView(this).apply { addView(column) }
        val size = resources.displayMetrics
        val width = minOf(dp(350), size.widthPixels - dp(36))
        root.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(size.heightPixels * 3 / 4, View.MeasureSpec.AT_MOST))
        // A normal application overlay honours HIDE_OVERLAY_WINDOWS. It never consumes system navigation.
        val params = WindowManager.LayoutParams(width, root.measuredHeight,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_SECURE, PixelFormat.TRANSLUCENT).apply { gravity = Gravity.CENTER }
        windows.addView(root, params)
        prompt = root
        val ready = now + gate.waitSec * 1000L
        while (prompt === root) {
            val at = System.currentTimeMillis()
            if (!unlocked() || !owner.readPermissions().ready || at > ready + 45_000 || at < now) {
                clearPrompt()
                return
            }
            if (boundary != null && at >= boundary) {
                reevaluate()
                return
            }
            if (round != null && gate.mode == round.id) {
                val label = if (round.countingUp) "本轮限制还剩" else "剩余"
                detail.text = "已用 ${duration(at - round.startedAt)} · $label ${duration(round.endsAt - at)}"
            }
            if (choices.isNotEmpty()) {
                countdown.text = if (at < ready) "再等 ${(ready - at + 999) / 1000} 秒" else "选择这次使用时长"
                choices.forEach { it.isEnabled = at >= ready; it.alpha = if (it.isEnabled) 1f else 0.55f }
            }
            delay(500)
        }
    }

    override fun onInterrupt() {
        clearPrompt()
        available = false
        repo?.guardInterrupted()
        repo?.refresh()
    }
    override fun onUnbind(intent: Intent?): Boolean {
        disconnect()
        return super.onUnbind(intent)
    }
    private fun disconnect() {
        available = false
        repo?.guardInterrupted()
        hide()
        if (instance === this) instance = null
        repo?.refresh()
    }
    override fun onDestroy() {
        disconnect()
        main.cancel()
        super.onDestroy()
    }
}
