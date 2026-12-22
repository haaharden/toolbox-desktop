package com.self.phonetodo.focus

import android.accessibilityservice.AccessibilityService
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.*
import android.view.WindowManager
import android.widget.*
import com.self.phonetodo.data.label
import com.self.phonetodo.domain.MealRequest
import com.self.phonetodo.domain.focus.*
import com.self.phonetodo.model.ThemeMode

internal class GuardOverlay(
    private val repo: FocusRepository, val pkg: String, val surface: Surface,
    val meal: MealRequest?, private val gate: Gate?, private val round: Round?, private val usage: Usage,
    private val renewal: Boolean, private val mode: ThemeMode, private val valid: () -> Boolean,
    private val finish: () -> Unit, private val photo: (MealRequest) -> Unit,
    private val skip: (MealRequest) -> Unit, private val drawn: () -> Unit,
    private val onContinuePass: (isApp: Boolean) -> Unit = {},
) {
    private val app = repo.app
    private val windows = app.getSystemService(WindowManager::class.java)
    private val dark = when (mode) {
        ThemeMode.SYSTEM -> app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        ThemeMode.LIGHT -> false
        else -> true
    }
    private val paper = if (dark) "#242120" else "#FFFAF5"
    private val ink = if (dark) "#FFF5EE" else "#30231D"
    private val secondary = if (dark) "#D0BFB4" else "#705C50"
    private val soft = if (dark) "#423731" else "#F4E9E1"
    private val accent = if (dark) "#FFAB88" else "#A5472C"
    private val onAccent = if (dark) "#422012" else "#FFFFFF"
    private val greenBg = if (dark) "#263D34" else "#E7F1E9"
    private val greenFg = if (dark) "#B3E3CA" else "#23573E"
    private val root = FrameLayout(app)
    private val card = column()
    private var mealBlock: LinearLayout? = null
    private var detail: TextView? = null
    private var proceed: Button? = null
    private var opened = 0L
    private var attached = false
    private val isApp get() = surface == Surface.APP
    private val wait = gate?.waitSec ?: GUARD_WAIT_SECONDS
    private val delayLabel = if (isApp) "继续看" else "继续使用"

    private fun dp(v: Int) = (v * app.resources.displayMetrics.density).toInt()
    private fun formatCountdown(ms: Long): String {
        val totalSec = ((ms + 999L) / 1000L).coerceAtLeast(0L)
        val m = totalSec / 60L
        val s = totalSec % 60L
        return "%d:%02d".format(m, s)
    }
    private fun column() = LinearLayout(app).apply { orientation = LinearLayout.VERTICAL }
    private fun rounded(color: String, radius: Int) = GradientDrawable().apply {
        setColor(Color.parseColor(color))
        cornerRadius = dp(radius).toFloat()
    }

    private fun line(text: String, size: Int, color: String = ink, bold: Boolean = false) = TextView(app).apply {
        this.text = text
        textSize = size.toFloat()
        setTextColor(Color.parseColor(color))
        if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        setPadding(dp(2), dp(2), dp(2), dp(5))
    }

    private fun active() = attached && opened > 0 && System.currentTimeMillis() - opened >= 200 && valid()

    private fun LinearLayout.button(
        title: String, bg: String = soft, fg: String = ink, action: () -> Unit,
    ) = Button(app).also { btn ->
        btn.isAllCaps = false
        btn.textSize = 15f
        btn.text = title
        btn.setTextColor(Color.parseColor(fg))
        btn.minHeight = dp(46)
        btn.minimumHeight = dp(46)
        btn.setPadding(dp(8), dp(9), dp(8), dp(9))
        btn.background = rounded(bg, 13)
        btn.stateListAnimator = null
        btn.setOnClickListener { if (active()) action() }
        addView(btn, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(8) })
    }

    fun show() {
        val metrics = app.resources.displayMetrics
        card.setPadding(dp(18), dp(18), dp(18), dp(18))
        card.background = rounded(paper, 24)
        card.isClickable = true
        val head = column()
        val actions = column()
        val now = System.currentTimeMillis()
        if (meal != null) {
            head.addView(line(meal.slot.type.label + if (isApp) "  ·  应用已暂停" else "", 14, accent, true))
            head.addView(line(if (meal.cards.isEmpty()) "吃饭前，拍张照吧" else "已记下这餐，补张照片？", 21, bold = true))
            if (meal.notes.isNotEmpty()) {
                val list = column()
                meal.notes.forEach { list.addView(line("•  $it", 16)) }
                head.addView(ScrollView(app).apply { addView(list) }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, 1f))
            }
            head.button(meal.action, accent, onAccent) { photo(meal) }
            card.addView(head, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT, 1f))
            mealBlock = head
        }
        if (surface == Surface.MEAL) {
            actions.button("先不拍") { skip(requireNotNull(meal)) }
        } else {
            val appName = app.label(pkg) ?: pkg.substringAfterLast('.')
            val quota = repo.state.value.data.settings.entertainmentQuota(now)
            val hasQuota = quota.remainingMs > 0L
            val balance = repo.rewardBalance()
            val title = when {
                !hasQuota -> "娱乐额度已用完"
                !isApp && renewal -> "用手机满 ${GUARD_PASS_MINUTES} 分钟了"
                !isApp -> "刚打开手机，现在要看什么？"
                gate?.mode == "schedule" -> "定时保护中 ·「$appName」"
                gate?.strong == true -> "专注进行中 ·「$appName」"
                gate?.limit == true -> "「$appName」今日限额已用完"
                gate?.renewal == true -> "${GUARD_PASS_MINUTES} 分钟到了，继续吗？"
                else -> "正在打开「$appName」"
            }
            val quotaText = when {
                !hasQuota -> "可用积分 $balance · ${quota.unitMinutes} 分钟 = ${quota.pricePoints} 积分"
                quota.dailyRemainingMs > 0L && quota.bankMs > 0L ->
                    "今日免费 ${formatCountdown(quota.dailyRemainingMs)} + 兑换余额 ${formatCountdown(quota.bankMs)}"
                quota.dailyRemainingMs > 0L ->
                    "今日娱乐额度 · 剩 ${formatCountdown(quota.dailyRemainingMs)}"
                else ->
                    "兑换余额（永久）· 剩 ${formatCountdown(quota.bankMs)}"
            }
            actions.addView(line(title, if (meal == null) 21 else 16, bold = true).apply {
                if (meal != null) setPadding(0, dp(14), 0, dp(4))
            })
            detail = line(quotaText, 13, secondary).also { actions.addView(it) }
            actions.button(
                if (isApp) "停下来 · 返回桌面" else "停下来 · 锁屏放下",
                if (meal == null) accent else soft,
                if (meal == null) onAccent else ink,
            ) {
                val service = GuardService.instance ?: return@button
                finish()
                if (isApp) {
                    if (service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)) repo.decision(pkg, true)
                } else if (!service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN)) {
                    service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
                }
            }
            if (gate?.strong == true) {
                actions.button("长按临时放行 $GUARD_PASS_MINUTES 分钟") {
                    Toast.makeText(app, "请长按确认临时放行 $GUARD_PASS_MINUTES 分钟", Toast.LENGTH_SHORT).show()
                }.setOnLongClickListener {
                    if (active()) {
                        finish()
                        repo.decision(pkg, false)
                        repo.pass(pkg, gate)
                    }
                    true
                }
                if (round != null && gate.mode == round.id) {
                    actions.button("结束本轮并记录分心") {
                        finish()
                        repo.decision(pkg, false)
                        repo.end(round.id)
                        repo.recordFocusReturn()
                    }
                }
            } else {
                if (hasQuota) {
                    actions.button("进入娱乐模式 · 剩 ${formatCountdown(quota.remainingMs)}", greenBg, greenFg) {
                        finish()
                        repo.enterEntertainmentMode()
                    }
                } else {
                    val peaceRow = LinearLayout(app).apply {
                        orientation = LinearLayout.HORIZONTAL
                        weightSum = PEACE_REDEMPTION_MINUTES.size.toFloat()
                        setPadding(0, dp(4), 0, 0)
                    }
                    PEACE_REDEMPTION_MINUTES.forEach { minutes ->
                        val cost = entertainmentRedeemCost(minutes, quota.unitMinutes, quota.pricePoints)
                        val button = Button(app).apply {
                            isAllCaps = false
                            textSize = 12f
                            text = "+${minutes}分\n${cost}积分"
                            setTextColor(Color.parseColor(greenFg))
                            minHeight = dp(46)
                            minimumHeight = dp(46)
                            setPadding(dp(2), dp(5), dp(2), dp(5))
                            background = rounded(greenBg, 13)
                            stateListAnimator = null
                            isEnabled = balance >= cost
                            alpha = if (isEnabled) 1f else 0.55f
                            setOnClickListener {
                                if (!active()) return@setOnClickListener
                                repo.redeemPeacePlay(minutes, enterImmediately = true).onSuccess {
                                    finish()
                                    Toast.makeText(app, "已加兑 $minutes 分钟并进入娱乐模式", Toast.LENGTH_SHORT).show()
                                }.onFailure { Toast.makeText(app, it.message ?: "积分不足", Toast.LENGTH_SHORT).show() }
                            }
                        }
                        peaceRow.addView(button, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f).apply {
                            marginStart = if (minutes == PEACE_REDEMPTION_MINUTES.first()) 0 else dp(4)
                        })
                    }
                    actions.addView(peaceRow, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = dp(6) })
                }
                if (gate?.limit != true) {
                    proceed = actions.button("$delayLabel · ${GUARD_PASS_MINUTES} 分钟后再提醒") {
                        finish()
                        onContinuePass(gate != null)
                        if (gate != null) repo.pass(pkg, gate) else repo.grantUnlockPass()
                    }.apply { isEnabled = false }
                }
            }
        }
        card.addView(actions)
        val width = minOf(dp(380), metrics.widthPixels - dp(24))
        root.apply {
            setBackgroundColor(Color.parseColor("#A618120E"))
            isClickable = true
            setPadding(dp(12), dp(26), dp(12), dp(26))
            val body = if (metrics.heightPixels < dp(540) || app.resources.configuration.fontScale > 1.2f) {
                mealBlock?.let { it.layoutParams = LinearLayout.LayoutParams(MATCH_PARENT, dp(226)) }
                ScrollView(app).apply { addView(card) }
            } else card
            addView(body, FrameLayout.LayoutParams(width, WRAP_CONTENT, Gravity.CENTER))
        }
        val params = WindowManager.LayoutParams(
            MATCH_PARENT, MATCH_PARENT, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SECURE,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.CENTER; title = "Toolbox · ${surface.name}" }
        root.viewTreeObserver.addOnPreDrawListener(object : android.view.ViewTreeObserver.OnPreDrawListener {
            override fun onPreDraw(): Boolean {
                root.viewTreeObserver.removeOnPreDrawListener(this)
                if (!attached || !valid()) {
                    root.post { if (attached) finish() }
                    return false
                }
                opened = System.currentTimeMillis()
                tick(opened)
                root.postOnAnimation { if (attached && root.isShown && valid()) drawn() }
                return true
            }
        })
        windows.addView(root, params)
        attached = true
    }

    fun expireMeal() {
        mealBlock?.visibility = View.INVISIBLE
    }

    fun tick(now: Long) {
        if (opened == 0L) return
        if (round != null && gate?.mode == round.id) {
            val label = if (round.countingUp) "本轮限制还剩" else "剩余"
            val value = "已用 ${duration(now - round.startedAt)} · $label ${duration(round.endsAt - now)}"
            if (detail?.text != value) detail?.text = value
        }
        proceed?.let {
            val left = (opened + wait * 1000L - now + 999) / 1000
            val caption = if (left > 0) "$delayLabel · 等待 ${left} 秒" else "$delayLabel · ${GUARD_PASS_MINUTES} 分钟后再提醒"
            if (it.text != caption) it.text = caption
            it.isEnabled = left <= 0
            it.alpha = if (it.isEnabled) 1f else 0.55f
        }
    }

    fun hide() {
        if (attached) {
            attached = false
            runCatching { windows.removeViewImmediate(root) }
        }
    }
}
