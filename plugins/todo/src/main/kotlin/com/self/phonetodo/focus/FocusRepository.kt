package com.self.phonetodo.focus

import android.app.AppOpsManager
import android.app.Application
import android.provider.Settings
import com.self.phonetodo.data.*
import com.self.phonetodo.domain.focus.*
import com.self.toolbox.pluginapi.*
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable internal data class Finish(val id: String, val points: Int, val at: Long)

@Serializable internal data class FocusBook(
    val data: FocusData = FocusData(), val prefs: Preferences = Preferences(),
    val measured: Map<String, Measured> = emptyMap(), val paid: Map<String, Int> = emptyMap(),
    val passes: Map<String, Pass> = emptyMap(), val executing: String? = null,
    val released: Set<String> = emptySet(),
    val observedSince: Long = 0, val lastCheck: Long = 0, val lastReminder: Long = 0,
    val finish: Finish? = null, val migrated: Boolean = false,
) {
    fun current(now: Long) = data.latest()?.takeIf { it.active(now) }
    fun phoneDays(): List<PhoneDay> = (data.days.associateBy { it.day } +
        measured.mapValues { it.value.phone() }).values.sortedBy { it.day }
    fun localData() = data.copy(days = phoneDays())
    fun projection() = data.copy(days = if (!prefs.share) emptyList()
        else if (prefs.shareApps) data.days else data.days.map { it.copy(apps = emptyList()) })
}

internal data class Permissions(val usage: Boolean, val overlay: Boolean, val connected: Boolean) {
    val ready get() = usage && overlay && connected
}

internal fun FocusBook.resolveGuard(now: Long, perm: Permissions, hasTargets: Boolean): FocusBook {
    val r = data.latest()
    val active = r?.takeIf { it.active(now) }
    val elapsed = active?.countingUp == true && (active.protectionElapsed(now) || active.id in released ||
        data.ack?.let { it.sessionId == active.id && it.status == "released" && it.at >= active.endsAt } == true)
    val enabled = active?.restrict == true && !elapsed && prefs.enabled(now) && hasTargets
    val runningGuard = executionId(active, executing, now, enabled && perm.ready)
    val ack = r?.let {
        if (it.active(now) && it.restrict && enabled && perm.ready && runningGuard == null) {
            // Too old for a first activation. A stale command is unconfirmed, never acknowledged as applied.
            return@let data.ack?.takeUnless { oldAck -> oldAck.sessionId == it.id && oldAck.opId == it.opId }
        }
        val status = when {
            active == null || !it.restrict || elapsed -> "released"
            !enabled -> "disabled"
            !perm.ready -> "permission"
            runningGuard == it.id -> "applied"
            else -> "disabled"
        }
        data.ack?.takeIf { a -> a.sessionId == it.id && a.opId == it.opId && a.status == status &&
            a.at in it.updatedAt..now && (active == null || elapsed || !active.restrict && !active.resting || now - a.at < 45_000) }
            ?: Receipt(it.id, it.opId, status, now)
    }
    val releasedIds = if (elapsed) released + active.id else released
    return copy(data = data.copy(ack = ack), executing = runningGuard, released = releasedIds,
        observedSince = if (perm.usage && prefs.collect) observedSince else 0)
}

/** All local actions, alarms and Drive commits use the same mutation lock. No network inside it. */
internal class FocusRepository(
    val app: Application, private val rewards: RewardRepository,
    private val usage: UsageRepository, private val settings: SettingsRepository,
) {
    private val store = DurableJsonFile(File(app.noBackupFilesDir, "focus.json"),
        Json { encodeDefaults = true; ignoreUnknownKeys = true }, FocusBook.serializer())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val clock = FocusAlarm(app)
    val state = MutableStateFlow(store.load() ?: FocusBook())
    val permissions = MutableStateFlow(readPermissions())
    val localOverview get() = usage.overview
    val legacy get() = settings.settings.value.focusTracker
    val cloud get() = (app as? CloudOwner)?.cloud
    private var heartbeat: Job? = null
    private val ops = app.getSystemService(AppOpsManager::class.java)
    // Memory only. A process restart or an interruption invalidates evidence of continuous protection.
    @Volatile private var guardSince = 0L
    @Synchronized fun guardInterrupted() { guardSince = 0 }
    private val listener = AppOpsManager.OnOpChangedListener { _, _ ->
        guardInterrupted()
        GuardService.instance?.clearPrompt()
        refresh(true)
    }
    @Volatile private var stopped = false
    private var handled = state.value.data.latest()

    fun readPermissions() = Permissions(usage.hasUsageStatsPermission(), Settings.canDrawOverlays(app),
        GuardService.instance?.available == true)

    fun activate() {
        listOf(AppOpsManager.OPSTR_GET_USAGE_STATS, AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW).forEach {
            runCatching { ops.startWatchingMode(it, app.packageName, listener) }
        }
        val now = System.currentTimeMillis()
        val running = settings.settings.value.focusTracker.runningStartedAt
        if (!state.value.migrated) {
            val legacy = running?.let { Round.start(it, null, false).copy(id = "legacy-$it", opId = "legacy-$it") }
            val book = state.value
            save(book.copy(migrated = true, data = legacy?.let { book.data.update(it) } ?: book.data))
        }
        // Preserve settled history and the previous day/month totals, without a second running clock.
        if (running != null) settings.update { it.copy(focusTracker = it.focusTracker.copy(runningStartedAt = null)) }
        settings.updateFocus(rewards, now)
        refresh(true)
    }

    @Synchronized fun disable() {
        end(state.value.current(System.currentTimeMillis())?.id ?: "")
        stopped = true
        ops.stopWatchingMode(listener)
        clock.cancel()
        scope.cancel()
        GuardService.instance?.clearPrompt()
    }

    private fun save(next: FocusBook, publish: Boolean = true) {
        val old = state.value
        if (old == next) return
        store.write(next)
        state.value = next
        if (publish && old.projection() != next.projection()) cloud?.edited("focus")
    }

    fun start(minutes: Int?, restrict: Boolean, rest: Boolean = false) = mutate { b, now ->
        if (b.current(now) != null || (b.data.latest()?.startedAt ?: 0L) >= now) b else {
            val round = Round.start(now, minutes, restrict, rest)
            b.copy(data = b.data.expire(now).update(round), finish = null,
                prefs = if (rest) b.prefs else b.prefs.copy(minutes = minutes, restrict = restrict))
        }
    }

    fun end(id: String) = mutate { b, now ->
        val r = b.current(now)?.takeIf { it.id == id }
        if (r == null) b else b.copy(data = b.data.update(r.finish(now)))
    }

    fun extend(id: String, opId: String, minutes: Int) = mutate { b, now ->
        val r = b.current(now)?.takeIf { it.id == id && it.opId == opId }
        if (r == null) b else b.copy(data = b.data.update(r.extend(minutes, now)))
    }

    fun dismiss() = mutate { b, _ -> b.copy(finish = null) }
    fun goals(edit: (Goals) -> Goals) = mutate { b, now ->
        b.copy(data = b.data.copy(settings = edit(b.data.settings).copy(updatedAt = maxOf(now, b.data.settings.updatedAt + 1))))
    }
    fun preferences(edit: (Preferences) -> Preferences) {
        mutate { b, now ->
            val p = edit(b.prefs)
            val reset = p.collect != b.prefs.collect || p.periods != b.prefs.periods ||
                p.rules != b.prefs.rules || p.guard != b.prefs.guard || p.pausedUntil != b.prefs.pausedUntil
            b.copy(prefs = p, observedSince = if (reset) 0 else b.observedSince,
                passes = if (!p.guard) emptyMap() else b.passes,
                data = if (p.share && !b.prefs.share || p.shareApps != b.prefs.shareApps)
                    b.data.copy(days = b.measured.values.sortedBy { it.day }.map { report(it, p).copy(updatedAt = now) })
                else b.data)
        }
        refresh(true)
    }

    fun pass(pkg: String, gate: Gate, minutes: Int) = mutate { b, now ->
        b.copy(passes = b.passes + (pkg to gate.grant(now, minutes)))
    }
    fun decision(pkg: String, giveUp: Boolean) = mutate { b, now ->
        val key = now.local(ZoneId.systemDefault()).toLocalDate().toString()
        val m = b.measured[key] ?: return@mutate b
        val row = m.apps[pkg] ?: Usage()
        val changed = if (giveUp) row.copy(gives = row.gives + 1) else row.copy(distractions = row.distractions + 1)
        val updated = m.copy(at = now, apps = m.apps + (pkg to changed))
        b.copy(measured = b.measured + (key to updated),
            passes = if (giveUp) b.passes - pkg else b.passes,
            data = if (b.prefs.share) b.data.withDay(report(updated, b.prefs)) else b.data)
    }

    private fun FocusData.withDay(v: PhoneDay) = copy(days = (days.filterNot { it.day == v.day } + v).sortedBy { it.day })
    private fun report(m: Measured, p: Preferences) = m.phone(
        if (p.shareApps) m.apps.keys.mapNotNull { pkg -> app.label(pkg)?.let { pkg to it } }.toMap() else null)

    fun refresh(collect: Boolean = false) = scope.launch {
        tick()
        if (collect) sample()
    }
    fun tick() = mutate { book, _ -> book }

    @Synchronized private fun mutate(transform: (FocusBook, Long) -> FocusBook) {
        if (stopped) return
        val now = System.currentTimeMillis()
        val old = state.value
        val changed = transform(old, now)
        val data = changed.data.expire(now)
        val r = data.latest()
        val active = r?.takeIf { it.active(now) }
        val p = changed.prefs
        val perm = readPermissions()
        permissions.value = perm
        if (!perm.ready || !p.enabled(now) || p.rules != old.prefs.rules || p.periods != old.prefs.periods ||
            p.rules.none { it.value.entertainment } || active?.resting == true) guardSince = 0
        else if (guardSince !in 1L..now) guardSince = now
        var next = changed.copy(data = data).resolveGuard(now, perm, hasTargets =
            active?.restrict == true && p.enabled(now) && p.rules.any { (pkg, rule) ->
                rule.entertainment && rule.focus && app.eligible(pkg)
            })
        val closed = r != null && r.endedAt != null && handled?.let {
            it.id == r.id && it.endedAt == null
        } == true
        // Record the terminal state before any side effect. Paid IDs in the ledger cover crash recovery.
        save(next)
        val known = rewards.data.value.ledger.filter { it.id.startsWith("focus-v1:") }.associate { it.id to it.pointsDelta }
        val paid = next.paid + known
        val grants = next.localData().awards(now, paid)
        if (grants.isNotEmpty()) rewards.applyEvents(grants.map { (key, value) ->
            PointEvent("", key.split(':')[1], awardTitle(key), value, true, source = key,
                onceIncludingRevoked = true, stableId = key)
        }, now)
        val finish = if (closed && !r.resting && now - r.endedAt < 300_000) {
            val earned = rewards.data.value.ledger.filter { it.revokedAt == null }.associate { it.id to it.pointsDelta }
            Finish(r.id, data.earnedIn(r, earned), now)
        } else next.finish
        next = next.copy(paid = paid + grants, finish = finish)
        save(next)
        cloud?.watchFocus(active != null)
        val newOperation = handled != r
        if (newOperation || !clock.initialized || old.released != next.released) clock.update(active, next, closed)
        handled = r
        if (newOperation || active == null) {
            heartbeat?.cancel()
            heartbeat = null
        }
        if (active != null && heartbeat?.isActive != true) heartbeat = scope.launch {
            while (isActive) {
                val at = System.currentTimeMillis()
                val current = state.value.current(at)
                if (current == null) {
                    tick()
                    break
                }
                delay(current.nextTick(at))
                tick()
            }
        }
        if (old.prefs != p || old.executing != next.executing || newOperation || old.passes != next.passes)
            GuardService.instance?.reevaluate()
    }

    private val sampling = Any()
    fun sample() = synchronized(sampling) {
        val b = state.value
        if (stopped || !b.prefs.collect || !readPermissions().usage) return@synchronized
        val now = System.currentTimeMillis()
        val zone = ZoneId.systemDefault()
        val today = now.local(zone).toLocalDate()
        val first = if (b.lastCheck < today.start(zone)) today.minusDays(1) else today
        val marks = app.usageMarks(first.start(zone) - LIMIT, now) ?: return@synchronized
        val since = if (b.observedSince == 0L || now - b.lastCheck !in 0..(36 * 60 * MINUTE)) now else b.observedSince
        val coverage = guardSince
        val intervals = b.data.intervals(now, zone)
        val samples = listOf(first, today).distinct().mapNotNull { date ->
            measure(marks, date, zone, now, b.prefs, intervals[date].orEmpty(), since,
                b.measured[date.toString()]?.apps.orEmpty(), coverage)
        }
        mutate { current, _ ->
            val perm = readPermissions()
            if (current.prefs != b.prefs || current.measured != b.measured || !perm.usage ||
                coverage != guardSince || coverage != 0L && !perm.ready) return@mutate current
            var shared = current.data
            val mapped = current.measured.toMutableMap()
            for (day in samples) {
                mapped[day.day] = day
                if (b.prefs.share && (day.complete || now - (shared.days.find { it.day == day.day }?.updatedAt ?: 0) >= 5 * MINUTE))
                    shared = shared.withDay(report(day, b.prefs))
            }
            current.copy(data = shared, measured = mapped, lastCheck = now, observedSince = since)
        }
    }

    private val unlocks = ArrayDeque<Long>()
    private var briefCount = 0
    fun unlock(now: Long) {
        cloud?.checkFocus()
        val b = state.value
        if (!b.prefs.collect || !b.prefs.remind || b.current(now)?.resting == true) return
        unlocks.add(now)
        while (unlocks.isNotEmpty() && unlocks.first() < now - 10 * MINUTE) unlocks.removeFirst()
        if (b.prefs.shouldRemind(now, unlocks, briefCount, b.lastReminder)) {
            clock.reminder(unlocks.size)
            mutate { book, _ -> book.copy(lastReminder = now) }
            briefCount = 0
        }
        refresh()
    }

    fun screenOff() {
        GuardService.instance?.clearPrompt()
        val now = System.currentTimeMillis()
        val last = unlocks.lastOrNull() ?: return
        if (now - last in 0..15_000 && readPermissions().usage) {
            val events = app.usageMarks(last, now)
            if (events != null && events.none { it.signal == Signal.RESUME && !sensitive(it.pkg) }) briefCount++ else briefCount = 0
        } else briefCount = 0
    }

    @Synchronized fun receive(before: JsonObject, result: FocusData, check: () -> Unit): JsonObject {
        val b = state.value
        if (b.projection().wire() != before) throw CloudIssue("专注已变更，正在重新同步")
        check()
        val now = System.currentTimeMillis()
        val merged = mergeFocus(listOf(b.data.expire(now), result)).expire(now)
        save(b.copy(data = merged), publish = false)
        // An ack is a new local operation. Never mark it as uploaded with the incoming head.
        scope.launch { delay(150); tick() }
        return state.value.projection().wire()
    }
}

internal class FocusCloud(private val repo: () -> FocusRepository) : CloudScope {
    override val id = "focus"
    override val title = "专注与数字健康"
    override fun snapshot() = repo().state.value.projection().wire()
    override fun showHistoryDetail() = false
    private fun decode(value: JsonObject): FocusData {
        require(value["version"] == JsonPrimitive(1) && value["sessions"] is JsonArray)
        return focusJson.decodeFromJsonElement<FocusData>(value).checked()
    }
    override fun describe(data: JsonObject) = "专注和休息 · ${decode(data).sessions.size} 轮"
    override fun reconcile(local: JsonObject, heads: List<JsonObject>, first: Boolean, files: CloudFiles,
        restore: JsonObject?): JsonObject {
        files.checkActive()
        val now = System.currentTimeMillis()
        val previous = restore?.let { decode(it).expire(now) }?.let { saved ->
            val active = saved.latest()?.takeIf { it.active(now) }
            if (active == null) saved else saved.update(active.finish(now))
        }
        return mergeFocus(listOf(decode(local).expire(now)) + heads.map(::decode) + listOfNotNull(previous)).expire(now).wire()
    }
    override fun apply(before: JsonObject, result: JsonObject, checkActive: () -> Unit) =
        repo().receive(before, decode(result), checkActive)
}
