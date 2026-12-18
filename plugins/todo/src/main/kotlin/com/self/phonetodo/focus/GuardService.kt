package com.self.phonetodo.focus

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.PowerManager
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.widget.*
import androidx.core.content.ContextCompat
import com.self.phonetodo.data.label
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

    private enum class PromptKind { UNLOCK, APP }

    @Volatile internal var available = false
    private val main = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val windows by lazy { getSystemService(WindowManager::class.java) }
    private val repo get() = findToolboxService<FocusRepository>()
    private var foreground = ""
    private var foregroundClass: String? = null
    private var prompt: View? = null
    private var promptKind: PromptKind? = null
    private var promptShownAt = 0L
    private var job: Job? = null
    private var unlockRecheckJob: Job? = null
    private var screenOnCheckJob: Job? = null
    private var transientVerifyJob: Job? = null
    private var bypassUntil = 0L
    private var screenReceiverRegistered = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_USER_PRESENT -> {
                    screenOnCheckJob?.cancel()
                    screenOnCheckJob = null
                    repo?.unlock(System.currentTimeMillis())
                }
                Intent.ACTION_SCREEN_ON -> {
                    screenOnCheckJob?.cancel()
                    screenOnCheckJob = main.launch {
                        delay(350)
                        if (unlocked()) {
                            repo?.unlock(System.currentTimeMillis())
                        }
                    }
                }
                Intent.ACTION_SCREEN_OFF -> {
                    screenOnCheckJob?.cancel()
                    screenOnCheckJob = null
                    repo?.screenOff()
                }
            }
        }
    }

    override fun onServiceConnected() {
        instance = this
        available = true
        registerScreenReceiver()
        repo?.refresh()
    }

    private fun registerScreenReceiver() {
        if (screenReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        runCatching {
            ContextCompat.registerReceiver(this, screenReceiver, filter, ContextCompat.RECEIVER_EXPORTED)
            screenReceiverRegistered = true
        }
    }

    private fun unregisterScreenReceiver() {
        if (!screenReceiverRegistered) return
        screenReceiverRegistered = false
        runCatching { unregisterReceiver(screenReceiver) }
    }

    private fun inputMethodPackages(): Set<String> = runCatching {
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            ?.inputMethodList?.map { it.packageName }?.toSet().orEmpty()
    }.getOrDefault(emptySet())

    private fun hasLaunchIntent(pkg: String): Boolean = runCatching {
        packageManager.getLaunchIntentForPackage(pkg) != null
    }.getOrDefault(false)

    private fun isWidgetViewClass(className: String?): Boolean {
        val cls = className?.trim().orEmpty()
        return cls.startsWith("android.widget.") || cls.startsWith("android.view.")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val owner = repo ?: return
        val book = owner.state.value
        val now = System.currentTimeMillis()
        if (!book.prefs.guardActive(book.data.settings, now)) { clearPrompt(); return }
        val pkg = event.packageName?.toString().orEmpty()
        val cls = event.className?.toString()
        if (!available) {
            available = true
            owner.refresh()
        }
        val imePkgs = inputMethodPackages()
        if (prompt != null) {
            val action = resolveWindowWhilePromptVisible(
                promptIsUnlock = promptKind == PromptKind.UNLOCK,
                currentForeground = foreground,
                eventPkg = pkg,
                eventClass = cls,
                promptAgeMs = if (promptShownAt > 0L) (now - promptShownAt).coerceAtLeast(0L) else Long.MAX_VALUE,
                selfPkg = packageName,
                shouldGuardEventPkg = book.prefs.shouldGuardApp(pkg) && !isPaymentOrSafetyClass(pkg, cls),
                inputMethodPackages = imePkgs,
                eventHasLaunchIntent = if (pkg.isBlank() || pkg == packageName || pkg == foreground) null else hasLaunchIntent(pkg),
            )
            when (action) {
                PromptWindowAction.KEEP_PROMPT -> {
                    if (promptKind == PromptKind.UNLOCK && pkg.isNotBlank() && pkg != packageName &&
                        !isTransientSystemWindow(pkg, cls, imePkgs)
                    ) {
                        foreground = pkg
                        foregroundClass = cls
                    }
                }
                PromptWindowAction.VERIFY_SELF_SWITCH -> {
                    // Own overlay events have no corresponding foreground activity. A genuine
                    // return to Toolbox must still dismiss an outstanding prompt (but never within
                    // the initial unlock grace window when Toolbox was already open before lock).
                    val expectedPrompt = prompt
                    val expectedKind = promptKind
                    val expectedShownAt = promptShownAt
                    transientVerifyJob?.cancel()
                    transientVerifyJob = main.launch {
                        delay(120)
                        if (prompt !== expectedPrompt) return@launch
                        if (expectedKind == PromptKind.UNLOCK &&
                            System.currentTimeMillis() - expectedShownAt < UNLOCK_SELF_GRACE_MS
                        ) return@launch
                        val lastResume = withContext(Dispatchers.IO) {
                            val at = System.currentTimeMillis()
                            usageMarks(at - 2000, at)?.lastOrNull { it.signal == Signal.RESUME }
                        }
                        val realSwitch = lastResume?.pkg == packageName &&
                            (expectedKind != PromptKind.UNLOCK || lastResume.at >= expectedShownAt)
                        if (realSwitch && prompt === expectedPrompt) clearPrompt()
                    }
                }
                PromptWindowAction.VERIFY_TRANSIENT -> {
                    // Transient system overlays (status bar, IME, volume panel, edge gestures) must
                    // never dismiss the reminder unless usageMarks confirms a real foreground switch.
                    val expectedPrompt = prompt
                    val expectedForeground = foreground
                    transientVerifyJob?.cancel()
                    transientVerifyJob = main.launch {
                        delay(200)
                        if (prompt !== expectedPrompt) return@launch
                        val lastResume = withContext(Dispatchers.IO) {
                            val at = System.currentTimeMillis()
                            usageMarks(at - 2000, at)?.lastOrNull { it.signal == Signal.RESUME }
                        } ?: return@launch
                        if (prompt !== expectedPrompt) return@launch
                        val realPkg = lastResume.pkg
                        if (realPkg.isBlank() || realPkg == expectedForeground) return@launch
                        val latestBook = repo?.state?.value ?: return@launch
                        if (realPkg == packageName) {
                            clearPrompt()
                        } else if (isHardSafetyForeground(realPkg)) {
                            foreground = realPkg
                            foregroundClass = null
                            hide()
                        } else if (latestBook.prefs.shouldGuardApp(realPkg)) {
                            foreground = realPkg
                            foregroundClass = null
                            hide()
                            reevaluate()
                        } else {
                            foreground = realPkg
                            foregroundClass = null
                            hide()
                        }
                    }
                }
                PromptWindowAction.DISMISS -> {
                    foreground = pkg
                    foregroundClass = cls
                    hide()
                }
                PromptWindowAction.SWITCH_AND_EVALUATE -> {
                    foreground = pkg
                    foregroundClass = cls
                    hide()
                    reevaluate()
                }
            }
            return
        }

        if (pkg.isBlank()) return
        if (isPaymentOrSafetyClass(pkg, cls)) {
            foreground = pkg
            foregroundClass = cls
            hide()
            return
        }
        if (pkg == foreground && isPaymentOrSafetyClass(pkg, foregroundClass) && isWidgetViewClass(cls)) {
            return
        }
        if (pkg != foreground && pkg != packageName &&
            isTransientSystemWindow(pkg, cls, imePkgs, hasLaunchIntent = hasLaunchIntent(pkg))
        ) {
            return
        }
        if (pkg == foreground && job?.isActive == true) {
            if (!isWidgetViewClass(cls)) foregroundClass = cls
            return
        }
        hide()
        foreground = pkg
        foregroundClass = cls
        if (book.prefs.shouldGuardApp(pkg) && !isPaymentOrSafetyClass(pkg, cls)) reevaluate()
    }

    private fun isScreenInteractive() = getSystemService(PowerManager::class.java).isInteractive
    private fun isKeyguardLockedNow() = getSystemService(KeyguardManager::class.java).isKeyguardLocked
    private fun unlocked() = isScreenInteractive() && !isKeyguardLockedNow()

    internal fun clearPrompt(resetForeground: Boolean = true) {
        main.launch {
            if (resetForeground && promptKind == PromptKind.APP) {
                foreground = ""
                foregroundClass = null
            }
            hide()
        }
    }

    internal fun onScreenOff() {
        main.launch {
            screenOnCheckJob?.cancel()
            screenOnCheckJob = null
            unlockRecheckJob?.cancel()
            unlockRecheckJob = null
            foreground = ""
            foregroundClass = null
            hide()
        }
    }

    internal fun onPeaceEnded() {
        main.launch {
            val owner = repo ?: return@launch
            val b = owner.state.value
            val now = System.currentTimeMillis()
            if (!unlocked() || !available || !b.prefs.guardActive(b.data.settings, now)) return@launch
            if (foreground.isNotBlank() && b.prefs.shouldGuardApp(foreground) &&
                !isPaymentOrSafetyClass(foreground, foregroundClass)
            ) {
                reevaluate()
            } else if (!isHardSafetyForeground(foreground, foregroundClass) && prompt == null) {
                showUnlockReminder(renewal = true)
            }
        }
    }

    private fun hide() {
        job?.cancel()
        job = null
        transientVerifyJob?.cancel()
        transientVerifyJob = null
        prompt?.let { runCatching { windows.removeViewImmediate(it) } }
        prompt = null
        promptKind = null
        promptShownAt = 0L
    }

    internal fun scheduleUnlockRecheck(untilMs: Long) {
        main.launch {
            unlockRecheckJob?.cancel()
            val delayMs = (untilMs - System.currentTimeMillis()).coerceAtLeast(100L)
            unlockRecheckJob = main.launch {
                delay(delayMs + 150L)
                val owner = repo ?: return@launch
                if (!unlocked() || !available) return@launch
                val b = owner.state.value
                val now = System.currentTimeMillis()
                if (b.unlockPassUntil > now) {
                    scheduleUnlockRecheck(b.unlockPassUntil)
                    return@launch
                }
                if (prompt != null) return@launch
                val topPkg = foreground
                val topCls = foregroundClass
                if (topPkg.isNotBlank() && b.prefs.shouldGuardApp(topPkg) &&
                    !isPaymentOrSafetyClass(topPkg, topCls) && eligible(topPkg)
                ) {
                    reevaluate()
                    return@launch
                }
                if (shouldRecheckUnlock(b.prefs, b.data.settings, now, b.current(now), b.unlockPassUntil, topPkg, topCls)) {
                    showUnlockReminder(renewal = true)
                }
            }
        }
    }

    internal fun showUnlockReminder(renewal: Boolean) {
        main.launch {
            if (prompt != null && promptKind == PromptKind.APP) return@launch
            val owner = repo ?: return@launch
            val perm = owner.readPermissions()
            if (!available || !perm.overlay || !perm.connected) return@launch
            val initialBook = owner.state.value
            val initialNow = System.currentTimeMillis()
            if (initialNow < bypassUntil || !initialBook.prefs.guardActive(initialBook.data.settings, initialNow)) return@launch
            if (initialBook.current(initialNow)?.resting == true) return@launch
            hide()
            job = main.launch {
                try {
                    // Wait briefly for MIUI/HyperOS keyguard dismissal animation to complete.
                    var waited = 0L
                    while (!unlocked() && waited < 800L) {
                        if (!isScreenInteractive()) return@launch
                        delay(100)
                        waited += 100L
                    }
                    if (!unlocked() || !available) return@launch
                    val b = owner.state.value
                    val now = System.currentTimeMillis()
                    val latestPerm = owner.readPermissions()
                    if (!latestPerm.overlay || !latestPerm.connected || now < bypassUntil ||
                        !b.prefs.guardActive(b.data.settings, now) || b.current(now)?.resting == true
                    ) return@launch
                    val fg = foreground
                    val fgCls = foregroundClass
                    if (fg.isNotBlank() && isHardSafetyForeground(fg, fgCls)) {
                        val allowFreshOnToolbox = !renewal && fg == packageName
                        val residualKeyguard = !renewal && isKeyguardTransient(fg, fgCls)
                        if (!allowFreshOnToolbox && !residualKeyguard) return@launch
                    }
                    presentUnlockPrompt(owner, renewal, now)
                } catch (_: CancellationException) {
                    // Replaced or dismissed.
                } catch (_: Exception) {
                    if (isActive) {
                        hide()
                    }
                }
            }
        }
    }

    internal fun reevaluate() {
        main.launch {
            val pkg = foreground
            val cls = foregroundClass
            val owner = repo ?: return@launch
            val b = owner.state.value
            val now = System.currentTimeMillis()
            val shouldGuardCurrent = b.prefs.shouldGuardApp(pkg) && !isPaymentOrSafetyClass(pkg, cls)
            if (promptKind == PromptKind.UNLOCK && b.prefs.guardActive(b.data.settings, now) && !shouldGuardCurrent) {
                return@launch
            }
            hide()
            if (!unlocked() || !available || !b.prefs.guardActive(b.data.settings, now) || !shouldGuardCurrent) return@launch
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
        if (!b.prefs.guardActive(b.data.settings, check) || !owner.readPermissions().ready ||
            !eligible(pkg) || isPaymentOrSafetyClass(pkg, foregroundClass)
        ) return
        val zone = ZoneId.systemDefault()
        val date = check.local(zone).toLocalDate()
        val key = date.toString()
        val measured = withContext(Dispatchers.IO) {
            val marks = usageMarks(date.start(zone) - LIMIT, check) ?: return@withContext null
            measure(marks, date, zone, check, b.prefs, b.data.intervals(check, zone)[date].orEmpty(),
                b.observedSince, b.measured[key]?.apps.orEmpty())
        }
        // Ambiguous top or multi-resume: never draw over the other pane.
        if (measured?.top != pkg || measured.split || !unlocked() || foreground != pkg ||
            isPaymentOrSafetyClass(pkg, foregroundClass)
        ) return
        val now = System.currentTimeMillis()
        val pass = b.passes[pkg]
        val usage = measured.apps[pkg] ?: Usage()
        val round = b.current(now)
        val rule = b.prefs.rules[pkg]
        val gate = b.prefs.gate(
            pkg = pkg,
            at = now.local(zone),
            round = round,
            executingId = b.executing,
            pass = pass,
            todayMs = usage.millis,
            guardEnabled = b.data.settings.guardEnabled,
            peaceUntil = b.data.settings.peaceUntil,
        )
        val periodEdge = b.prefs.periods.mapNotNull { it.nextChange(now.local(zone)) }.minOrNull()
        val deadline = listOfNotNull(
            round?.endsAt,
            pass?.until,
            periodEdge,
            b.prefs.pausedUntil,
            b.data.settings.peaceUntil,
            rule?.limitMin?.let { now + it * MINUTE - usage.millis },
            bypassUntil,
            date.plusDays(1).start(zone),
        ).filter { it > now }.minOrNull()
        if (gate == null || now < bypassUntil) {
            if (deadline != null) {
                delay(deadline - now + 100)
                reevaluate()
            }
            return
        }
        if (!owner.readPermissions().ready) return
        showAppPrompt(pkg, owner, gate, round, usage, now, deadline)
    }

    private fun dp(size: Int) = (resources.displayMetrics.density * size).toInt()
    private fun roundedBg(color: String, radius: Int, strokeColor: String? = null) = GradientDrawable().apply {
        setColor(Color.parseColor(color))
        cornerRadius = dp(radius).toFloat()
        if (strokeColor != null) setStroke(dp(1), Color.parseColor(strokeColor))
    }

    @android.annotation.SuppressLint("ClickableViewAccessibility")
    private fun createScrimAndCard(): Triple<FrameLayout, LinearLayout, WindowManager.LayoutParams> {
        val size = resources.displayMetrics
        val cardWidth = minOf(dp(388), size.widthPixels - dp(24))
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            isClickable = true
            setOnClickListener { /* 拦截卡片空白处点击 */ }
            setPadding(dp(22), dp(24), dp(22), dp(16))
            background = roundedBg("#FFFAF5", 26, "#E7D8CC")
            elevation = dp(12).toFloat()
        }
        val scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            addView(column, FrameLayout.LayoutParams(cardWidth, FrameLayout.LayoutParams.WRAP_CONTENT))
        }
        val scrim = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#A618120E"))
            isClickable = true
            isFocusable = false
            setOnClickListener { /* 拦截外围点击，不关闭提醒 */ }
            setOnTouchListener { _, _ -> true }
            setPadding(dp(12), dp(28), dp(12), dp(28))
            addView(
                scroll,
                FrameLayout.LayoutParams(cardWidth, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER),
            )
        }
        // Full-screen translucent scrim blocks passthrough taps/scrolls without hijacking system bars or lockscreen.
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_SECURE,
            PixelFormat.TRANSLUCENT,
        ).apply { gravity = Gravity.CENTER }
        return Triple(scrim, column, params)
    }

    private fun addTitle(column: LinearLayout, text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 22f
        setTypeface(Typeface.DEFAULT_BOLD)
        setTextColor(Color.parseColor("#2D211B"))
        setLineSpacing(dp(2).toFloat(), 1.12f)
        setPadding(0, 0, 0, dp(8))
        column.addView(this)
    }

    private fun addSubtitle(column: LinearLayout, text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTextColor(Color.parseColor("#6B584C"))
        setPadding(0, 0, 0, dp(14))
        column.addView(this)
    }

    private fun addBigButton(
        column: LinearLayout,
        label: String,
        bgColor: String,
        textColor: String,
        topMarginDp: Int = 10,
        click: () -> Unit,
    ): Button = Button(this).apply {
        text = label
        textSize = 16f
        isAllCaps = false
        minHeight = dp(52)
        minimumHeight = dp(52)
        setPadding(dp(16), dp(12), dp(16), dp(12))
        setTextColor(Color.parseColor(textColor))
        background = roundedBg(bgColor, 14)
        stateListAnimator = null
        setOnClickListener { if (prompt != null) click() }
        column.addView(
            this,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).also { it.topMargin = dp(topMarginDp) },
        )
    }

    private fun addPeaceButton(column: LinearLayout, owner: FocusRepository): Button {
        val btn = addBigButton(column, "", "#E6F0EA", "#255B41", topMarginDp = 10) {
            val res = owner.redeemPeacePlay()
            res.onSuccess {
                Toast.makeText(applicationContext, "已兑换 30 分钟安心玩免打扰", Toast.LENGTH_SHORT).show()
                clearPrompt(resetForeground = false)
            }.onFailure { err ->
                Toast.makeText(applicationContext, err.message ?: "积分不足，无法兑换", Toast.LENGTH_SHORT).show()
            }
        }
        fun syncPeaceButton() {
            val cost = owner.state.value.data.settings.peaceCost.coerceIn(1, 1000)
            val balance = owner.rewardBalance()
            val canAfford = balance >= cost
            btn.isEnabled = canAfford
            btn.text = if (canAfford) {
                "花 $cost 积分安心玩 30 分钟（余额 $balance）"
            } else {
                "花 $cost 积分安心玩 30 分钟（余额 $balance，还差 ${cost - balance}）"
            }
            btn.background = roundedBg(if (canAfford) "#E6F0EA" else "#EFECE9", 14)
            btn.setTextColor(Color.parseColor(if (canAfford) "#255B41" else "#9B8D84"))
            btn.alpha = if (canAfford) 1f else 0.72f
        }
        syncPeaceButton()
        return btn
    }

    private fun addEmergencyEscape(column: LinearLayout, owner: FocusRepository) {
        TextView(this).apply {
            text = "紧急暂停 3 分钟"
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#8A796E"))
            setPadding(dp(12), dp(14), dp(12), dp(6))
            setOnClickListener {
                if (prompt != null) {
                    bypassUntil = System.currentTimeMillis() + 3 * MINUTE
                    clearPrompt()
                    runCatching { owner.preferences { it.copy(pausedUntil = bypassUntil) } }
                }
            }
            column.addView(
                this,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).also { it.topMargin = dp(4) },
            )
        }
    }

    private suspend fun presentUnlockPrompt(owner: FocusRepository, renewal: Boolean, now: Long) {
        val (scrim, column, params) = createScrimAndCard()
        val (unlocksCount, funMs) = owner.todayGuardStats(now)
        addTitle(column, if (renewal) "用手机满 5 分钟了，要停下来吗？" else "刚打开手机，现在要看什么？")
        addSubtitle(column, "今日已解锁 ${maxOf(unlocksCount, 1)} 次 · 娱乐已用 ${duration(funMs)}")

        addBigButton(column, "停下来 · 锁屏放下", "#A5472C", "#FFFFFF", topMarginDp = 4) {
            clearPrompt()
            if (!performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)) {
                performGlobalAction(GLOBAL_ACTION_HOME)
            }
        }

        val waitSec = if (renewal) 5 else 2
        val continueBtn = addBigButton(column, "继续使用 · 5 分钟后再提醒", "#F5E9DF", "#483A32") {
            val at = System.currentTimeMillis()
            owner.grantUnlockPass(at)
            clearPrompt()
            scheduleUnlockRecheck(at + UNLOCK_PASS_MS)
        }
        continueBtn.isEnabled = false
        continueBtn.alpha = 0.55f

        addPeaceButton(column, owner)
        addEmergencyEscape(column, owner)

        windows.addView(scrim, params)
        val shownAt = System.currentTimeMillis()
        prompt = scrim
        promptKind = PromptKind.UNLOCK
        promptShownAt = shownAt
        val ready = shownAt + waitSec * 1000L
        while (prompt === scrim) {
            val at = System.currentTimeMillis()
            val cur = owner.state.value
            val perm = owner.readPermissions()
            val interactive = isScreenInteractive()
            val lockedAfterGrace = isKeyguardLockedNow() && (at - shownAt >= UNLOCK_KEYGUARD_GRACE_MS)
            val hardSafetyActive = foreground.isNotBlank() &&
                foreground != packageName &&
                isHardSafetyForeground(foreground, foregroundClass) &&
                !(isKeyguardTransient(foreground, foregroundClass) && at - shownAt < UNLOCK_KEYGUARD_GRACE_MS)
            if (!interactive || lockedAfterGrace || hardSafetyActive || !available || !perm.overlay || !perm.connected ||
                at < shownAt || !cur.prefs.guardActive(cur.data.settings, at) || cur.current(at)?.resting == true
            ) {
                clearPrompt()
                return
            }
            if (at < ready) {
                val left = (ready - at + 999) / 1000
                continueBtn.text = "继续使用 · 5 分钟后再提醒（${left}s）"
                continueBtn.isEnabled = false
                continueBtn.alpha = 0.55f
            } else if (!continueBtn.isEnabled) {
                continueBtn.text = "继续使用 · 5 分钟后再提醒"
                continueBtn.isEnabled = true
                continueBtn.alpha = 1f
            }
            delay(300)
        }
    }

    private suspend fun showAppPrompt(
        pkg: String,
        owner: FocusRepository,
        gate: Gate,
        round: Round?,
        row: Usage,
        now: Long,
        boundary: Long?,
    ) {
        val (scrim, column, params) = createScrimAndCard()
        val appName = label(pkg) ?: pkg.substringAfterLast('.')
        val strong = gate.strong
        addTitle(
            column,
            when {
                gate.mode == "schedule" -> "定时保护中 · 暂停「$appName」"
                strong -> "专注进行中 · 暂停「$appName」"
                gate.limit -> "「$appName」今日额度已用完"
                gate.renewal -> "5 分钟到了，还要继续看「$appName」吗？"
                else -> "正在打开「$appName」，要继续吗？"
            },
        )
        val detail = addSubtitle(column, "今日已打开 ${row.opens} 次 · 已用 ${duration(row.millis)}")

        addBigButton(column, "停下来 · 返回桌面", "#A5472C", "#FFFFFF", topMarginDp = 4) {
            clearPrompt()
            if (performGlobalAction(GLOBAL_ACTION_HOME)) owner.decision(pkg, true)
        }

        fun allow(minutes: Int) {
            if (!unlocked() || foreground != pkg || !owner.readPermissions().ready) {
                clearPrompt()
                return
            }
            hide()
            if (strong) owner.decision(pkg, false)
            owner.pass(pkg, gate, minutes)
            val passDuration = if (strong) 3 * MINUTE else 5 * MINUTE
            scheduleUnlockRecheck(System.currentTimeMillis() + passDuration)
        }

        var continueBtn: Button? = null
        var hintView: TextView? = null
        if (strong) {
            hintView = TextView(this).apply {
                text = ""
                textSize = 13f
                setTextColor(Color.parseColor("#80422F"))
                setPadding(0, dp(6), 0, 0)
            }
            addBigButton(column, "长按临时放行 3 分钟", "#F5E9DF", "#483A32") {
                hintView.text = "请长按确认临时放行 3 分钟"
            }.setOnLongClickListener {
                allow(3)
                true
            }
            if (round != null && gate.mode == round.id) {
                addBigButton(column, "结束本轮并记录分心", "#FFF1E6", "#80422F") {
                    owner.decision(pkg, false)
                    owner.end(round.id)
                    clearPrompt()
                }
            }
            column.addView(hintView)
        } else if (!gate.limit) {
            continueBtn = addBigButton(column, "继续看 · 5 分钟后再提醒", "#F5E9DF", "#483A32") {
                allow(5)
            }.apply {
                isEnabled = false
                alpha = 0.55f
            }
        }

        addPeaceButton(column, owner)
        addEmergencyEscape(column, owner)

        windows.addView(scrim, params)
        val shownAt = System.currentTimeMillis()
        prompt = scrim
        promptKind = PromptKind.APP
        promptShownAt = shownAt
        val ready = shownAt + gate.waitSec * 1000L
        while (prompt === scrim) {
            val at = System.currentTimeMillis()
            val cur = owner.state.value
            if (!unlocked() || !owner.readPermissions().ready || at < shownAt ||
                isPaymentOrSafetyClass(pkg, foregroundClass) ||
                !cur.prefs.guardActive(cur.data.settings, at) || cur.current(at)?.resting == true
            ) {
                clearPrompt()
                return
            }
            if (boundary != null && at >= boundary) {
                reevaluate()
                return
            }
            if (round != null && gate.mode == round.id) {
                val labelText = if (round.countingUp) "本轮限制还剩" else "剩余"
                detail.text = "已用 ${duration(at - round.startedAt)} · $labelText ${duration(round.endsAt - at)}"
            }
            continueBtn?.let { btn ->
                if (at < ready) {
                    val left = (ready - at + 999) / 1000
                    btn.text = "继续看 · 5 分钟后再提醒（${left}s）"
                    btn.isEnabled = false
                    btn.alpha = 0.55f
                } else if (!btn.isEnabled) {
                    btn.text = "继续看 · 5 分钟后再提醒"
                    btn.isEnabled = true
                    btn.alpha = 1f
                }
            }
            delay(300)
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
        unregisterScreenReceiver()
        screenOnCheckJob?.cancel()
        screenOnCheckJob = null
        unlockRecheckJob?.cancel()
        unlockRecheckJob = null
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
