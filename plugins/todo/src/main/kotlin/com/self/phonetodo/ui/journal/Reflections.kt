package com.self.phonetodo.ui.journal

import com.self.phonetodo.ui.components.AddGlyph
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Archive
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.Unarchive
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.JournalRepository
import com.self.phonetodo.data.RewardRepository
import com.self.phonetodo.domain.AlarmDelivery
import com.self.phonetodo.domain.DailyCheckinDraftOverride
import com.self.phonetodo.domain.effectiveReflectionReminderTime
import com.self.phonetodo.domain.isReflectionCompleted
import com.self.phonetodo.domain.JournalEngine
import com.self.phonetodo.domain.PlannerEngine
import com.self.phonetodo.domain.editedField
import com.self.phonetodo.model.JournalData
import com.self.phonetodo.model.JournalEntry
import com.self.phonetodo.model.ReflectionTopic
import com.self.phonetodo.ui.components.TodoPageLayout
import com.self.phonetodo.ui.components.PointsField
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.parsePointsInput
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

@Composable
internal fun ReflectionInput(
    topic: ReflectionTopic,
    day: String,
    entry: JournalEntry?,
    drafts: MutableMap<String, String> = remember { mutableMapOf() },
    readOnly: Boolean = false,
    save: (String) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val saved = entry?.content.orEmpty()
    val draftKey = "$day:${topic.id}"
    val subTopics = remember(topic.prompt) { JournalEngine.parseReflectionSubTopics(topic.prompt) }
    var draft by remember(draftKey) {
        mutableStateOf(drafts[draftKey] ?: saved)
    }
    var structured by remember(draftKey, subTopics) {
        mutableStateOf(
            if (subTopics.isNotEmpty()) JournalEngine.parseStructuredReflection(drafts[draftKey] ?: saved, subTopics)
            else JournalEngine.StructuredReflection(emptyMap(), emptyList(), ""),
        )
    }

    LaunchedEffect(saved, draftKey, subTopics) {
        if (draftKey !in drafts && saved != draft) {
            draft = saved
            if (subTopics.isNotEmpty()) {
                structured = JournalEngine.parseStructuredReflection(saved, subTopics)
            }
        }
    }

    // Switching days or scrolling an editor offscreen can cancel the debounce.
    DisposableEffect(draftKey, readOnly) {
        onDispose {
            if (!readOnly) drafts.remove(draftKey)?.let(save)
        }
    }

    // Auto-debounce save so typing in-line never silently drops unsaved thoughts
    LaunchedEffect(draft, saved, readOnly) {
        if (!readOnly && draft != saved) {
            delay(900L)
            if (draft != saved) {
                save(draft)
                drafts.remove(draftKey)
            }
        }
    }

    val isRecorded = saved.isNotBlank()
    val isDirty = draft != saved
    val allSubSections = remember(subTopics, structured.extraOrder) { subTopics + structured.extraOrder }
    val filledSubCount = remember(allSubSections, structured.sections) {
        allSubSections.count { !structured.sections[it].isNullOrBlank() }
    }

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        contentColor = colors.onSurface,
        border = BorderStroke(
            width = 0.5.dp,
            color = if (isDirty) colors.primary.copy(alpha = 0.45f) else colors.outlineVariant,
        ),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = topic.name,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                    modifier = Modifier.weight(1f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )

                if (subTopics.isNotEmpty()) {
                    Text(
                        text = "$filledSubCount/${allSubSections.size}",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Medium,
                        color = if (filledSubCount == allSubSections.size && allSubSections.isNotEmpty()) studio.success else colors.onSurfaceVariant,
                    )
                }

                if (isDirty && !readOnly) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = colors.primary,
                        contentColor = colors.onPrimary,
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .clickable {
                                save(draft)
                                drafts.remove(draftKey)
                            },
                    ) {
                        Text(
                            text = "保存",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.onPrimary,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                } else if (isRecorded) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = studio.success.copy(alpha = if (studio.isDark) 0.18f else 0.11f),
                        contentColor = studio.success,
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.Check,
                                contentDescription = null,
                                tint = studio.success,
                                modifier = Modifier.size(12.dp),
                            )
                            Text(
                                text = if (topic.points != 0) {
                                    "已记录 " + (if (topic.points > 0) "+${topic.points}" else "${topic.points}") + "分"
                                } else {
                                    "已记录"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Medium,
                                color = studio.success,
                            )
                        }
                    }
                } else if (topic.points != 0) {
                    val ptColor = if (topic.points > 0) studio.success else studio.danger
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = ptColor.copy(alpha = if (studio.isDark) 0.16f else 0.09f),
                    ) {
                        Text(
                            text = (if (topic.points > 0) "+" else "") + "${topic.points} 分",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Medium,
                            color = ptColor,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                        )
                    }
                }
            }

            if (subTopics.isEmpty()) {
                val inlinePrompt = remember(topic.prompt) { JournalEngine.formatPromptInline(topic.prompt) }
                if (inlinePrompt.isNotEmpty()) {
                    Text(
                        text = inlinePrompt,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                    )
                }

                OutlinedTextField(
                    value = draft,
                    onValueChange = { next ->
                        draft = next
                        if (next == saved) drafts.remove(draftKey) else drafts[draftKey] = next
                    },
                    readOnly = readOnly,
                    placeholder = { Text("写下今天的思考与复盘…") },
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                    maxLines = 6,
                )
            } else {
                fun commitStructured(next: JournalEngine.StructuredReflection) {
                    structured = next
                    val serialized = JournalEngine.serializeStructuredReflection(
                        subTopics = subTopics,
                        extraOrder = next.extraOrder,
                        sections = next.sections,
                        freeText = next.freeText,
                    )
                    draft = serialized
                    if (serialized == saved) drafts.remove(draftKey) else drafts[draftKey] = serialized
                }

                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (structured.freeText.isNotBlank()) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = studio.surfaceSubtle,
                            border = BorderStroke(0.5.dp, colors.outlineVariant),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Text(
                                    text = "原有记录（未分栏）",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.Medium,
                                    color = colors.onSurfaceVariant,
                                )
                                OutlinedTextField(
                                    value = structured.freeText,
                                    onValueChange = { nextFree ->
                                        commitStructured(structured.copy(freeText = nextFree))
                                    },
                                    readOnly = readOnly,
                                    placeholder = { Text("历史未分栏记录…") },
                                    colors = warmStudioTextFieldColors(),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                    minLines = 1,
                                    maxLines = 4,
                                )
                            }
                        }
                    }

                    allSubSections.forEach { heading ->
                        val sectionValue = structured.sections[heading].orEmpty()
                        val filled = sectionValue.isNotBlank()
                        val isLegacySection = heading !in subTopics
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = studio.surfaceSubtle,
                            border = BorderStroke(
                                width = 0.5.dp,
                                color = if (filled) studio.success.copy(alpha = 0.35f) else colors.outlineVariant,
                            ),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(6.dp)
                                            .clip(CircleShape)
                                            .background(if (filled) studio.success else colors.outlineVariant),
                                    )
                                    Text(
                                        text = heading,
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.onSurface,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (isLegacySection) {
                                        Text(
                                            text = "历史子主题",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.onSurfaceVariant,
                                        )
                                    }
                                }
                                OutlinedTextField(
                                    value = sectionValue,
                                    onValueChange = { nextVal ->
                                        val nextMap = structured.sections.toMutableMap().apply { put(heading, nextVal) }
                                        commitStructured(structured.copy(sections = nextMap))
                                    },
                                    readOnly = readOnly,
                                    placeholder = { Text("写下关于「$heading」的复盘…") },
                                    colors = warmStudioTextFieldColors(),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.fillMaxWidth(),
                                    minLines = 1,
                                    maxLines = 5,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun ReflectionsScreen(
    repository: JournalRepository,
    rewards: RewardRepository,
    todayKey: String,
    requestedDay: String?,
    onDayConsumed: () -> Unit,
    schedule: AlarmDelivery?,
    retrySchedule: () -> Unit,
    testReminder: () -> Unit,
    bottomPadding: Dp = 108.dp,
    drafts: MutableMap<String, String> = remember { mutableMapOf() },
    focusSummary: @Composable (String) -> Unit = {},
    setTime: (String?) -> Unit,
    onSaveDailyCheckin: (day: String, breathSeverity: Int?, aerobicMinutes: Int?, strengthDone: Boolean?, markCompleted: Boolean) -> Unit = { day, breath, aerobic, strength, markCompleted ->
        repository.saveDailyCheckin(day, breath, aerobic, strength, markCompleted)
    },
    onSnoozeReminder: () -> Unit = {},
) {
    val data by repository.data.collectAsState()
    ReflectionsScreenContent(
        data = data,
        todayKey = todayKey,
        requestedDay = requestedDay,
        onDayConsumed = onDayConsumed,
        schedule = schedule,
        retrySchedule = retrySchedule,
        testReminder = testReminder,
        bottomPadding = bottomPadding,
        drafts = drafts,
        setTime = setTime,
        focusSummary = focusSummary,
        onSaveReflection = { topicId, day, content ->
            repository.saveReflection(
                topicId = topicId,
                day = day,
                content = content,
                rewards = rewards,
                markDraftCheckin = day == todayKey,
            )
        },
        onSaveDailyCheckin = onSaveDailyCheckin,
        onSnoozeReminder = onSnoozeReminder,
        onAddTopic = { draft -> repository.saveTopic(draft) },
        onUpdateTopic = { initial, name, prompt, points ->
            repository.updateTopic(initial.id) { current ->
                current.copy(
                    name = editedField(initial.name, name.trim(), current.name),
                    prompt = editedField(initial.prompt, prompt.trim(), current.prompt),
                    points = editedField(initial.points, points, current.points),
                )
            }
        },
        onToggleArchiveTopic = { topic ->
            repository.updateTopic(topic.id) { current -> current.copy(archived = !topic.archived) }
        },
        onDeleteTopic = { topicId -> repository.deleteTopic(topicId) },
        onOrderTopics = { ids -> repository.orderTopics(ids) },
    )
}

@Composable
internal fun ReflectionsScreenContent(
    data: JournalData,
    todayKey: String,
    initialDayKey: String = todayKey,
    requestedDay: String? = null,
    onDayConsumed: () -> Unit = {},
    schedule: AlarmDelivery? = null,
    retrySchedule: () -> Unit = {},
    testReminder: (() -> Unit)? = null,
    bottomPadding: Dp = 108.dp,
    drafts: MutableMap<String, String> = remember { mutableMapOf() },
    focusSummary: @Composable (String) -> Unit = {},
    setTime: (String?) -> Unit,
    onSaveReflection: (topicId: String, day: String, content: String) -> Unit,
    onSaveDailyCheckin: (day: String, breathSeverity: Int?, aerobicMinutes: Int?, strengthDone: Boolean?, markCompleted: Boolean) -> Unit = { _, _, _, _, _ -> },
    onSnoozeReminder: () -> Unit = {},
    onAddTopic: (ReflectionTopic) -> Unit,
    onUpdateTopic: (initial: ReflectionTopic, name: String, prompt: String, points: Int) -> Unit,
    onToggleArchiveTopic: (ReflectionTopic) -> Unit,
    onDeleteTopic: (String) -> Unit,
    onOrderTopics: (List<String>) -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val todayDate = remember(todayKey) { PlannerEngine.parseDayKey(todayKey) }

    val listState = rememberLazyListState()
    // The week overview may fill the screen. Selecting a date should reveal its editor.
    val editorIndex = 3 // week selector, reminder, week overview
    var dayKey by rememberSaveable { mutableStateOf(initialDayKey) }
    var lastObservedToday by remember { mutableStateOf(todayKey) }
    var managing by rememberSaveable { mutableStateOf(false) }
    var editing by remember { mutableStateOf<ReflectionTopic?>(null) }
    var pendingDeleteTopic by remember { mutableStateOf<ReflectionTopic?>(null) }

    // Auto-follow midnight rollover when user was viewing today, and clamp future dates
    LaunchedEffect(todayKey) {
        if (dayKey == lastObservedToday || PlannerEngine.parseDayKey(dayKey).isAfter(todayDate)) {
            dayKey = todayKey
        }
        lastObservedToday = todayKey
    }
    LaunchedEffect(requestedDay) {
        if (requestedDay != null) {
            dayKey = requestedDay
            managing = false
            editing = null
            pendingDeleteTopic = null
            listState.requestScrollToItem(editorIndex)
            onDayConsumed()
        }
    }

    val topics = remember(data) {
        data.reflectionTopics
            .filter { it.deletedAt == null }
            .sortedWith(
                compareBy(ReflectionTopic::order, ReflectionTopic::createdAt, ReflectionTopic::id),
            )
    }
    val weekKey = remember(dayKey) { PlannerEngine.weekKeyOfDay(dayKey) }
    val week = remember(data, topics, weekKey) {
        val days = PlannerEngine.daysOfWeek(weekKey)
        val entries = data.activeEntries().filter { it.dateKey in days }.groupBy { it.dateKey }
        val checkins = data.activeDailyCheckins().filter { it.dateKey in days }.associateBy { it.dateKey }
        days.associateWith { ReflectionDay(topics, entries[it].orEmpty(), checkins[it]) }
    }
    val editingDay = dayKey
    val selectedDay = week.getValue(editingDay)
    val visibleTopics = selectedDay.visibleTopics
    val orphanedEntries = selectedDay.history
    val isFutureDay = PlannerEngine.parseDayKey(dayKey).isAfter(todayDate)
    val isToday = editingDay == todayKey
    val savedCheckin = remember(data, editingDay) { data.activeDailyCheckin(editingDay) }
    val isDayCompleted = remember(data, editingDay) { isReflectionCompleted(data, editingDay) }
    val reminderEnabled = remember(data) { effectiveReflectionReminderTime(data) != null }

    var draftBreath by remember(editingDay) { mutableStateOf(savedCheckin?.breathSeverity) }
    var draftAerobic by remember(editingDay) { mutableStateOf(savedCheckin?.aerobicMinutes) }
    var draftAerobicText by remember(editingDay) { mutableStateOf(savedCheckin?.aerobicMinutes?.toString().orEmpty()) }
    var draftStrength by remember(editingDay) { mutableStateOf(savedCheckin?.strengthDone) }
    var checkinDirty by remember(editingDay) { mutableStateOf(false) }
    var missingTopicNotice by remember(editingDay) { mutableStateOf<String?>(null) }

    LaunchedEffect(savedCheckin, editingDay) {
        if (!checkinDirty) {
            draftBreath = savedCheckin?.breathSeverity
            draftAerobic = savedCheckin?.aerobicMinutes
            draftAerobicText = savedCheckin?.aerobicMinutes?.toString().orEmpty()
            draftStrength = savedCheckin?.strengthDone
        }
    }

    val hasCheckinChanges = draftBreath != savedCheckin?.breathSeverity ||
        draftAerobic != savedCheckin?.aerobicMinutes ||
        draftStrength != savedCheckin?.strengthDone

    val canCompleteTopics = hasRequiredFixedTopicAnswer(
        topics = topics,
        dayKey = editingDay,
        savedByTopicId = selectedDay.latest,
        drafts = drafts,
    )
    LaunchedEffect(canCompleteTopics, isDayCompleted) {
        if (canCompleteTopics || isDayCompleted) {
            missingTopicNotice = null
        }
    }
    val firstTopicIndex = if (managing) editorIndex + 3 else editorIndex + 2
    val coroutineScope = androidx.compose.runtime.rememberCoroutineScope()

    val weeklyPreview = remember(data.dailyCheckins, editingDay, draftAerobic, draftStrength, isFutureDay) {
        JournalEngine.weeklyExerciseProgress(
            checkins = data.dailyCheckins,
            referenceDayKey = editingDay,
            draftOverride = if (isFutureDay) null else DailyCheckinDraftOverride(
                dateKey = editingDay,
                aerobicMinutes = draftAerobic,
                strengthDone = draftStrength,
            ),
        )
    }

    fun flushTopicDraftsForDay(targetDay: String) {
        val prefix = "$targetDay:"
        val keys = drafts.keys.filter { it.startsWith(prefix) }.toList()
        for (draftKey in keys) {
            val content = drafts.remove(draftKey) ?: continue
            val topicId = draftKey.removePrefix(prefix)
            onSaveReflection(topicId, targetDay, content)
        }
    }

    LazyColumn(
        state = listState,
        modifier = Modifier
            .fillMaxSize()
            .imePadding(),
        contentPadding = TodoPageLayout.padding(bottomPadding, top = TodoPageLayout.top),
        verticalArrangement = Arrangement.spacedBy(TodoPageLayout.gap),
    ) {
        item(key = "week_selector") {
            ReflectionWeekNavigation(PlannerEngine.parseDayKey(dayKey), todayDate) { dayKey = it.toString() }
        }
        item(key = "reflection_reminder") {
            ReflectionReminderRow(
                effectiveReflectionReminderTime(data), setTime, schedule, retrySchedule, testReminder,
            )
        }
        item(key = "week_overview") {
            ReflectionWeekOverview(week, dayKey, todayKey) {
                dayKey = it
                listState.requestScrollToItem(editorIndex)
            }
        }
        item(key = "controls_row") {
            if (!isFutureDay) focusSummary(editingDay)
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val badge = JournalEngine.formatDateBadge(dayKey, todayKey)
                Column(Modifier.weight(1f).padding(start = 2.dp)) {
                    Text(badge.substringBefore(" · "), style = MaterialTheme.typography.titleMedium)
                    badge.substringAfter(" · ", "").takeIf { it.isNotEmpty() }?.let { relativeDay ->
                        Text(relativeDay, style = MaterialTheme.typography.labelSmall, color = studio.terracotta)
                    }
                }
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = if (managing) colors.primaryContainer else studio.surfaceSubtle,
                    contentColor = if (managing) colors.onPrimaryContainer else colors.onSurfaceVariant,
                    border = BorderStroke(0.5.dp, if (managing) colors.primary.copy(alpha = 0.35f) else colors.outlineVariant),
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable {
                            TodoHaptics.tick(view)
                            if (topics.isEmpty()) {
                                onAddTopic(ReflectionTopic(UUID.randomUUID().toString(), "每日反思"))
                                listState.requestScrollToItem(editorIndex)
                            } else {
                                managing = !managing
                            }
                        },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Tune,
                            contentDescription = null,
                            tint = if (managing) colors.onPrimaryContainer else colors.onSurfaceVariant,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = when {
                                topics.isEmpty() -> "开始记录"
                                managing -> "完成管理"
                                else -> "管理主题"
                            },
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Medium,
                            color = if (managing) colors.onPrimaryContainer else colors.onSurfaceVariant,
                        )
                    }
                }
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = colors.primary,
                    contentColor = colors.onPrimary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable {
                            TodoHaptics.tap(view)
                            editing = ReflectionTopic(
                                id = "",
                                name = "",
                                order = (topics.maxOfOrNull { it.order } ?: -1) + 1,
                            )
                        },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        AddGlyph(editing?.id == "", null, Modifier.size(14.dp), colors.onPrimary)
                        Text(
                            text = "主题",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.onPrimary,
                        )
                    }
                }
            }
        }

        if (managing) {
            item(key = "manage_topics_card") {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = colors.surface,
                    contentColor = colors.onSurface,
                    border = BorderStroke(0.5.dp, colors.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (topics.isEmpty()) {
                        Text(
                            text = "暂无反思主题，点击右上角「+ 主题」添加。",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier.padding(16.dp),
                        )
                    } else {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            topics.forEachIndexed { index, topic ->
                                if (index > 0) {
                                    HorizontalDivider(
                                        thickness = 0.5.dp,
                                        color = colors.outlineVariant,
                                        modifier = Modifier.padding(horizontal = 14.dp),
                                    )
                                }
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            TodoHaptics.tap(view)
                                            editing = topic
                                        }
                                        .padding(start = 14.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            Text(
                                                text = topic.name,
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.Medium,
                                                color = if (topic.archived) colors.onSurfaceVariant else colors.onSurface,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f, fill = false),
                                            )
                                            if (topic.archived) {
                                                Text(
                                                    text = "已归档",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = colors.onSurfaceVariant,
                                                )
                                            }
                                            if (topic.points != 0) {
                                                val ptColor = if (topic.points > 0) studio.success else studio.danger
                                                Text(
                                                    text = (if (topic.points > 0) "+" else "") + "${topic.points}分",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = FontWeight.SemiBold,
                                                    color = ptColor,
                                                )
                                            }
                                        }
                                        val inlinePrompt = remember(topic.prompt) { JournalEngine.formatPromptInline(topic.prompt) }
                                        if (inlinePrompt.isNotEmpty()) {
                                            Text(
                                                text = inlinePrompt,
                                                style = MaterialTheme.typography.bodySmall,
                                                color = colors.onSurfaceVariant,
                                            )
                                        }
                                    }
                                    if (index > 0) {
                                        IconButton(
                                            onClick = {
                                                TodoHaptics.tick(view)
                                                onOrderTopics(
                                                    topics.map { it.id }.toMutableList().apply {
                                                        add(index - 1, removeAt(index))
                                                    },
                                                )
                                            },
                                            modifier = Modifier.size(32.dp),
                                        ) {
                                            Icon(
                                                Icons.Rounded.ArrowUpward,
                                                contentDescription = "上移",
                                                tint = colors.onSurfaceVariant,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                    }
                                    IconButton(
                                        onClick = {
                                            TodoHaptics.tick(view)
                                            onToggleArchiveTopic(topic)
                                        },
                                        modifier = Modifier.size(32.dp),
                                    ) {
                                        Icon(
                                            imageVector = if (topic.archived) Icons.Rounded.Unarchive else Icons.Rounded.Archive,
                                            contentDescription = if (topic.archived) "恢复主题" else "归档主题",
                                            tint = colors.onSurfaceVariant,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                    IconButton(
                                        onClick = {
                                            TodoHaptics.tick(view)
                                            pendingDeleteTopic = topic
                                        },
                                        modifier = Modifier.size(32.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.DeleteOutline,
                                            contentDescription = "删除主题",
                                            tint = colors.error,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        item(key = "daily_checkin_card:$editingDay") {
            DailyReflectionCheckinCard(
                isToday = isToday,
                isFutureDay = isFutureDay,
                isCompleted = isDayCompleted,
                hasUnsavedChanges = hasCheckinChanges,
                reminderEnabled = reminderEnabled,
                breathSeverity = draftBreath,
                aerobicMinutes = draftAerobic,
                aerobicText = draftAerobicText,
                strengthDone = draftStrength,
                weeklyPreview = weeklyPreview,
                missingTopicNotice = missingTopicNotice,
                onJumpToTopics = if (visibleTopics.isNotEmpty()) {
                    {
                        coroutineScope.launch {
                            listState.animateScrollToItem(firstTopicIndex)
                        }
                    }
                } else null,
                onSelectBreath = { next ->
                    draftBreath = next
                    checkinDirty = true
                },
                onChangeAerobicMinutes = { nextMinutes, nextText ->
                    draftAerobic = nextMinutes
                    draftAerobicText = nextText
                    checkinDirty = true
                },
                onSelectStrength = { next ->
                    draftStrength = next
                    checkinDirty = true
                },
                onCompleteOrSave = {
                    if (isToday && !isDayCompleted && !canCompleteTopics) {
                        // Preserve filled status/exercise draft without marking today completed or stopping reminders.
                        if (hasCheckinChanges) {
                            onSaveDailyCheckin(editingDay, draftBreath, draftAerobic, draftStrength, false)
                            checkinDirty = false
                        }
                        missingTopicNotice = "还有固定反思题未填，请至少在下方填写 1 道反思题（不限字数）后再完成；当前草稿已保留。"
                        if (visibleTopics.isNotEmpty()) {
                            coroutineScope.launch {
                                listState.animateScrollToItem(firstTopicIndex)
                            }
                        }
                    } else {
                        missingTopicNotice = null
                        flushTopicDraftsForDay(editingDay)
                        onSaveDailyCheckin(editingDay, draftBreath, draftAerobic, draftStrength, isToday)
                        checkinDirty = false
                    }
                },
                onSnoozeReminder = onSnoozeReminder,
            )
        }

        if (visibleTopics.isEmpty() && orphanedEntries.isEmpty()) {
            item(key = "reflections_empty") {
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = colors.surface,
                    contentColor = colors.onSurface,
                    border = BorderStroke(0.5.dp, colors.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 26.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = "还没有反思主题",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.onSurface,
                        )
                        Text(
                            text = "点「开始记录」创建每日反思，或点「＋ 主题」自定义问题。",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant,
                        )
                    }
                }
            }
        } else {
            items(visibleTopics, key = { "topic:$editingDay:${it.id}" }) { topic ->
                ReflectionInput(
                    topic = topic,
                    day = editingDay,
                    entry = selectedDay.latest[topic.id],
                    drafts = drafts,
                    readOnly = isFutureDay,
                    save = { content -> onSaveReflection(topic.id, editingDay, content) },
                )
            }
        }

        // Historical entries from deleted/unlinked topics rendered as calm read-only Warm Studio cards
        if (orphanedEntries.isNotEmpty()) {
            item(key = "orphaned_header") {
                Text(
                    text = "历史反思记录（只读）",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.onSurfaceVariant,
                    modifier = Modifier.padding(start = 4.dp, top = 4.dp),
                )
            }
            items(orphanedEntries, key = { "entry:" + it.id }) { entry ->
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = studio.surfaceSubtle,
                    contentColor = colors.onSurface,
                    border = BorderStroke(0.5.dp, colors.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = entry.title.ifBlank { "历史反思" },
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.onSurface,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                text = "已归档/删除主题",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.onSurfaceVariant,
                            )
                        }
                        if (entry.content.isNotBlank()) {
                            SelectionContainer {
                                Text(
                                    text = entry.content,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = colors.onSurface,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    editing?.let { topic ->
        val isNew = topic.id.isEmpty()
        var name by remember(topic.id) { mutableStateOf(topic.name) }
        var prompt by remember(topic.id) { mutableStateOf(topic.prompt) }
        var points by remember(topic.id) { mutableStateOf(topic.points.toString()) }
        val parsedPoints = parsePointsInput(points)
        WarmStudioAlertDialog(
            onDismissRequest = { editing = null },
            title = { Text(if (isNew) "新建反思主题" else "编辑反思主题", style = MaterialTheme.typography.titleMedium) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it },
                        label = { Text("主题名称") },
                        placeholder = { Text("例如：今日复盘") },
                        singleLine = true,
                        colors = warmStudioTextFieldColors(),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = prompt,
                        onValueChange = { prompt = it },
                        label = { Text("子主题（每行一个，自动拆分为独立输入框）") },
                        placeholder = { Text("例如：\n饮食\n运动\n久坐") },
                        minLines = 3,
                        colors = warmStudioTextFieldColors(),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    PointsField(points, { points = it })
                }
            },
            confirmButton = {
                TextButton(
                    enabled = name.isNotBlank() && parsedPoints != null,
                    onClick = {
                        val pts = parsePointsInput(points) ?: return@TextButton
                        if (isNew) {
                            onAddTopic(
                                topic.copy(
                                    id = UUID.randomUUID().toString(),
                                    name = name.trim(),
                                    prompt = prompt.trim(),
                                    points = pts,
                                ),
                            )
                        } else {
                            onUpdateTopic(topic, name, prompt, pts)
                        }
                        editing = null
                    },
                ) {
                    Text("保存", fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { editing = null }) {
                    Text("取消", color = colors.onSurfaceVariant)
                }
            },
        )
    }

    pendingDeleteTopic?.let { target ->
        WarmStudioAlertDialog(
            onDismissRequest = { pendingDeleteTopic = null },
            title = { Text("删除反思主题") },
            text = { Text("确定删除「${target.name}」吗？该主题过往的反思记录仍会以只读形式保留。") },
            confirmButton = {
                TextButton(
                    onClick = {
                        TodoHaptics.confirm(view)
                        onDeleteTopic(target.id)
                        pendingDeleteTopic = null
                    },
                ) {
                    Text("删除", color = colors.error, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteTopic = null }) {
                    Text("取消", color = colors.onSurfaceVariant)
                }
            },
        )
    }
}
