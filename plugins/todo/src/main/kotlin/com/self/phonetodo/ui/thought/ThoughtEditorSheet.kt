package com.self.phonetodo.ui.thought

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarToday
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.self.phonetodo.domain.ThoughtEngine
import com.self.phonetodo.model.Thought
import com.self.phonetodo.ui.components.EditorSheetContainer
import com.self.phonetodo.ui.components.EditorSheetController
import com.self.phonetodo.ui.components.LocalEditorDraftFlushRegistry
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ThoughtEditorSheet(
    editingThought: Thought?,
    onDelete: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    onSave: (
        title: String,
        content: String,
        pinned: Boolean,
        autoSaved: Boolean,
        closeSheet: Boolean,
    ) -> Unit,
) {
    val view = LocalView.current

    var title by rememberSaveable(editingThought?.id) { mutableStateOf(editingThought?.title.orEmpty()) }
    var contentValue by rememberSaveable(editingThought?.id, stateSaver = TextFieldValue.Saver) {
        val initial = editingThought?.content.orEmpty()
        mutableStateOf(TextFieldValue(text = initial, selection = TextRange(initial.length)))
    }
    var pinned by rememberSaveable(editingThought?.id) { mutableStateOf(editingThought?.pinned ?: false) }
    var rawMode by rememberSaveable(editingThought?.id) { mutableStateOf(false) }
    var structured by remember(editingThought?.id) {
        mutableStateOf(ThoughtEngine.parseStructuredThought(editingThought?.content.orEmpty()))
    }
    var newSectionTitle by remember(editingThought?.id) { mutableStateOf("") }
    var showDiscardDialog by remember { mutableStateOf(false) }
    var activeController by remember { mutableStateOf<EditorSheetController?>(null) }
    var draftResolved by remember(editingThought?.id) { mutableStateOf(false) }

    fun commitStructured(next: ThoughtEngine.StructuredThought) {
        structured = next
        val serialized = ThoughtEngine.serializeStructuredThought(next.intro, next.sections)
        contentValue = TextFieldValue(text = serialized, selection = TextRange(serialized.length))
    }

    fun addSubTopic(rawTitle: String) {
        val clean = rawTitle.trim()
        if (clean.isEmpty()) return
        val next = structured.copy(sections = structured.sections + ThoughtEngine.ThoughtSection(clean, ""))
        commitStructured(next)
        newSectionTitle = ""
    }

    fun resolvedTitle(): String {
        val trimmed = title.trim()
        if (trimmed.isNotEmpty() || editingThought?.title?.isBlank() == true) return trimmed
        val preview = ThoughtEngine.previewLine(contentValue.text)
        return preview.take(20)
    }

    fun hasChanges(): Boolean {
        val cleanTitle = title.trim()
        val cleanContent = contentValue.text.trimEnd()
        val current = editingThought ?: return cleanTitle.isNotEmpty() || cleanContent.isNotEmpty()
        return cleanTitle != current.title.trim() ||
            cleanContent != current.content.trimEnd() ||
            pinned != current.pinned
    }

    fun flushPendingDraft() {
        if (draftResolved) return
        draftResolved = true
        val cleanTitle = resolvedTitle()
        val cleanContent = contentValue.text.trimEnd()
        val shouldSave = (cleanTitle.isNotEmpty() || (editingThought != null && cleanContent.isNotBlank())) && hasChanges()
        if (shouldSave) {
            onSave(cleanTitle, cleanContent, pinned, true, false)
        }
    }

    fun autoSaveAndClose(controller: EditorSheetController) {
        if (controller.isClosing) return
        flushPendingDraft()
        controller.closeWithAnimation(onDismiss)
    }

    val flushRegistry = LocalEditorDraftFlushRegistry.current
    val flushKey = remember(editingThought?.id) { Any() }
    val latestFlush by rememberUpdatedState(::flushPendingDraft)
    DisposableEffect(flushRegistry, flushKey) {
        flushRegistry?.register(flushKey) { latestFlush() }
        onDispose { flushRegistry?.unregister(flushKey) }
    }

    val charCount = remember(contentValue.text) {
        contentValue.text.count { !it.isWhitespace() }
    }
    val canSave = title.isNotBlank() || contentValue.text.isNotBlank()

    EditorSheetContainer(
        topInsetPadding = 28.dp,
        initialHeightDp = 720.dp,
        surfaceModifier = Modifier
            .fillMaxHeight()
            .imePadding(),
        onAutoSaveAndClose = { controller -> autoSaveAndClose(controller) },
        headerContent = { controller ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 20.dp, end = 12.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = if (editingThought == null) "新建思考" else "编辑思考",
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )

                TextButton(
                    onClick = {
                        if (hasChanges()) {
                            activeController = controller
                            showDiscardDialog = true
                        } else {
                            draftResolved = true
                            controller.closeWithAnimation(onDismiss)
                        }
                    },
                ) {
                    Text("取消", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                if (onDelete != null) {
                    TextButton(
                        onClick = {
                            draftResolved = true
                            TodoHaptics.tap(view)
                            controller.closeWithAnimation(onDelete)
                        },
                    ) {
                        Text("删除", color = MaterialTheme.colorScheme.error)
                    }
                }

                TextButton(
                    enabled = canSave,
                    onClick = {
                        val cleanTitle = resolvedTitle()
                        if (cleanTitle.isNotEmpty() || (editingThought != null && canSave)) {
                            draftResolved = true
                            TodoHaptics.confirm(view)
                            if (editingThought == null || hasChanges()) {
                                onSave(cleanTitle, contentValue.text.trimEnd(), pinned, false, false)
                            }
                            controller.closeWithAnimation(onDismiss)
                        }
                    },
                ) {
                    Text(
                        text = "保存",
                        fontWeight = FontWeight.SemiBold,
                        color = if (canSave) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f)
                        },
                    )
                }
            }
        },
        bodyContent = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    placeholder = {
                        Text(
                            text = "思考主题，例如：关于下一阶段的工作节奏",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    },
                    textStyle = MaterialTheme.typography.titleMedium,
                    maxLines = 3,
                    colors = warmStudioTextFieldColors(),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(
                        selected = pinned,
                        onClick = {
                            TodoHaptics.tick(view)
                            pinned = !pinned
                        },
                        colors = warmStudioFilterChipColors(),
                        border = warmStudioFilterChipBorder(pinned),
                        label = {
                            Text(
                                text = if (pinned) "已置顶" else "置顶",
                                style = MaterialTheme.typography.labelMedium,
                            )
                        },
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Rounded.PushPin,
                                contentDescription = null,
                                modifier = Modifier
                                    .size(15.dp)
                                    .graphicsLayer { rotationZ = 35f },
                            )
                        },
                    )

                    FilterChip(
                        selected = rawMode,
                        onClick = {
                            TodoHaptics.tick(view)
                            if (rawMode) {
                                structured = ThoughtEngine.parseStructuredThought(contentValue.text)
                            }
                            rawMode = !rawMode
                        },
                        colors = warmStudioFilterChipColors(),
                        border = warmStudioFilterChipBorder(rawMode),
                        label = {
                            Text(
                                text = if (rawMode) "切回分栏" else "原文",
                                style = MaterialTheme.typography.labelMedium,
                            )
                        },
                    )

                    if (rawMode || structured.sections.isEmpty()) {
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = MaterialTheme.studioColors.surfaceSubtle,
                        contentColor = MaterialTheme.colorScheme.onSurface,
                        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable {
                                TodoHaptics.tick(view)
                                val cursor = contentValue.selection.end
                                val (nextText, nextCursor) = ThoughtEngine.insertDateDivider(
                                    content = contentValue.text,
                                    cursorIndex = cursor,
                                )
                                contentValue = TextFieldValue(
                                    text = nextText,
                                    selection = TextRange(nextCursor),
                                )
                                structured = ThoughtEngine.parseStructuredThought(nextText)
                            },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.CalendarToday,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(14.dp),
                            )
                            Spacer(Modifier.width(5.dp))
                            Text(
                                text = "日期分隔",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                    }

                    Spacer(Modifier.weight(1f))

                    Text(
                        text = "$charCount 字",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                if (rawMode) {
                    OutlinedTextField(
                        value = contentValue,
                        onValueChange = { contentValue = it },
                        placeholder = {
                            Text(
                                text = "在这里展开写下关于这个主题的思考、拆解或阶段结论…",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        },
                        textStyle = MaterialTheme.typography.bodyLarge.copy(lineHeight = 24.sp),
                        colors = warmStudioTextFieldColors(),
                        shape = RoundedCornerShape(16.dp),
                        minLines = 8,
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    val studio = MaterialTheme.studioColors
                    val colors = MaterialTheme.colorScheme
                    if (structured.sections.isEmpty() || structured.intro.isNotBlank()) {
                        OutlinedTextField(
                            value = structured.intro,
                            onValueChange = { nextIntro ->
                                commitStructured(structured.copy(intro = nextIntro))
                            },
                            label = if (structured.sections.isNotEmpty()) ({ Text("总述 / 开头记录") }) else null,
                            placeholder = {
                                Text(
                                    text = "写下思考总述，或直接在下方点击「+ 子主题」拆分成独立子框…",
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            },
                            textStyle = MaterialTheme.typography.bodyLarge.copy(lineHeight = 23.sp),
                            colors = warmStudioTextFieldColors(),
                            shape = RoundedCornerShape(14.dp),
                            minLines = if (structured.sections.isEmpty()) 4 else 2,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }

                    structured.sections.forEachIndexed { idx, sec ->
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = studio.surfaceSubtle,
                            border = BorderStroke(0.5.dp, colors.outlineVariant),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(6.dp)
                                            .clip(CircleShape)
                                            .background(if (sec.body.isNotBlank()) studio.terracotta else colors.outlineVariant),
                                    )
                                    OutlinedTextField(
                                        value = sec.title,
                                        onValueChange = { nextTitle ->
                                            val updated = structured.sections.mapIndexed { i, item ->
                                                if (i == idx) item.copy(title = nextTitle) else item
                                            }
                                            commitStructured(structured.copy(sections = updated))
                                        },
                                        placeholder = { Text("子主题名称") },
                                        singleLine = true,
                                        colors = warmStudioTextFieldColors(),
                                        shape = RoundedCornerShape(10.dp),
                                        modifier = Modifier.weight(1f),
                                    )
                                    IconButton(
                                        onClick = {
                                            TodoHaptics.tick(view)
                                            commitStructured(structured.copy(sections = structured.sections.filterIndexed { i, _ -> i != idx }))
                                        },
                                        modifier = Modifier.size(30.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = "删除子主题",
                                            tint = colors.onSurfaceVariant,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                }
                                OutlinedTextField(
                                    value = sec.body,
                                    onValueChange = { nextBody ->
                                        val updated = structured.sections.mapIndexed { i, item ->
                                            if (i == idx) item.copy(body = nextBody) else item
                                        }
                                        commitStructured(structured.copy(sections = updated))
                                    },
                                    placeholder = { Text("写下关于「${sec.title}」的思考…") },
                                    colors = warmStudioTextFieldColors(),
                                    shape = RoundedCornerShape(12.dp),
                                    minLines = 2,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    }

                    // Quick add sub-topic card bar
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = studio.surfaceSubtle,
                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                listOf("核心问题", "拆解思路", "结论与行动").forEach { preset ->
                                    Surface(
                                        shape = RoundedCornerShape(999.dp),
                                        color = colors.surface,
                                        border = BorderStroke(0.5.dp, colors.outlineVariant),
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .clickable {
                                                TodoHaptics.tick(view)
                                                addSubTopic(preset)
                                            },
                                    ) {
                                        Text(
                                            text = "+ $preset",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.onSurfaceVariant,
                                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                                        )
                                    }
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                OutlinedTextField(
                                    value = newSectionTitle,
                                    onValueChange = { newSectionTitle = it },
                                    placeholder = { Text("输入自定义子主题，新增独立子框…") },
                                    singleLine = true,
                                    colors = warmStudioTextFieldColors(),
                                    shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.weight(1f),
                                )
                                Surface(
                                    shape = RoundedCornerShape(10.dp),
                                    color = if (newSectionTitle.isNotBlank()) colors.primary else colors.surfaceVariant,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(10.dp))
                                        .clickable(enabled = newSectionTitle.isNotBlank()) {
                                            TodoHaptics.confirm(view)
                                            addSubTopic(newSectionTitle)
                                        },
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Add,
                                            contentDescription = null,
                                            tint = if (newSectionTitle.isNotBlank()) colors.onPrimary else colors.onSurfaceVariant,
                                            modifier = Modifier.size(15.dp),
                                        )
                                        Text(
                                            text = "子框",
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = if (newSectionTitle.isNotBlank()) colors.onPrimary else colors.onSurfaceVariant,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(Modifier.height(2.dp))
            }
        },
    )

    if (showDiscardDialog) {
        WarmStudioAlertDialog(
            onDismissRequest = { showDiscardDialog = false },
            title = { Text("放弃未保存的修改？") },
            text = { Text("当前思考内容尚未保存，确定放弃本次编辑吗？") },
            confirmButton = {
                TextButton(
                    onClick = {
                        draftResolved = true
                        showDiscardDialog = false
                        val ctrl = activeController
                        if (ctrl != null) ctrl.closeWithAnimation(onDismiss) else onDismiss()
                    },
                ) {
                    Text("放弃", color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showDiscardDialog = false }) {
                    Text("继续编辑")
                }
            },
        )
    }
}
