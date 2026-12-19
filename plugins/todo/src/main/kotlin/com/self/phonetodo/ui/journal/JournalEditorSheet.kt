package com.self.phonetodo.ui.journal

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.self.phonetodo.domain.JournalEngine
import com.self.phonetodo.domain.JournalTemplate
import com.self.phonetodo.model.JournalEntry
import com.self.phonetodo.model.JournalMood
import com.self.phonetodo.ui.components.EditorSheetContainer
import com.self.phonetodo.ui.components.EditorSheetController
import com.self.phonetodo.ui.components.LocalEditorDraftFlushRegistry
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.theme.warmStudioFilterChipBorder
import com.self.phonetodo.ui.theme.warmStudioFilterChipColors

@Composable
fun JournalEditorSheet(
    editingEntry: JournalEntry?,
    todayKey: String,
    onDelete: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    onSave: (
        dateKey: String,
        title: String,
        content: String,
        mood: JournalMood?,
        autoSaved: Boolean,
        closeSheet: Boolean,
    ) -> Unit,
) {
    val view = LocalView.current

    var dateKey by remember(editingEntry?.id) {
        mutableStateOf(editingEntry?.dateKey ?: todayKey)
    }
    var title by remember(editingEntry?.id) { mutableStateOf(editingEntry?.title.orEmpty()) }
    var contentValue by remember(editingEntry?.id) {
        val initial = editingEntry?.content.orEmpty()
        mutableStateOf(TextFieldValue(text = initial, selection = TextRange(initial.length)))
    }
    var selectedMood by remember(editingEntry?.id) { mutableStateOf(editingEntry?.mood) }
    var showTemplateMenu by remember { mutableStateOf(false) }
    var showDiscardDialog by remember { mutableStateOf(false) }
    var activeController by remember { mutableStateOf<EditorSheetController?>(null) }
    var draftResolved by remember(editingEntry?.id) { mutableStateOf(false) }

    val canSave = title.isNotBlank() || contentValue.text.isNotBlank()

    fun hasChanges(): Boolean {
        val cleanTitle = title.trim()
        val cleanContent = contentValue.text.trimEnd()
        val current = editingEntry ?: return cleanTitle.isNotEmpty() || cleanContent.trim().isNotEmpty()
        return dateKey != current.dateKey ||
            cleanTitle != current.title.trim() ||
            cleanContent != current.content.trimEnd() ||
            selectedMood != current.mood
    }

    fun flushPendingDraft() {
        if (draftResolved) return
        val cleanTitle = title.trim()
        val cleanContent = contentValue.text.trimEnd()
        val shouldSave = (cleanTitle.isNotEmpty() || cleanContent.trim().isNotEmpty()) &&
            (editingEntry == null || hasChanges())
        if (shouldSave) {
            onSave(dateKey, cleanTitle, cleanContent, selectedMood, true, false)
        }
        draftResolved = true
    }

    fun autoSaveAndClose(controller: EditorSheetController) {
        if (controller.isClosing) return
        flushPendingDraft()
        controller.closeWithAnimation(onDismiss)
    }

    val flushRegistry = LocalEditorDraftFlushRegistry.current
    val flushKey = remember(editingEntry?.id) { Any() }
    val latestFlush by rememberUpdatedState(::flushPendingDraft)
    DisposableEffect(flushRegistry, flushKey) {
        flushRegistry?.register(flushKey) { latestFlush() }
        onDispose { flushRegistry?.unregister(flushKey) }
    }

    val charCount = remember(contentValue.text) {
        contentValue.text.count { !it.isWhitespace() }
    }
    val dateLabel = remember(dateKey, todayKey) {
        JournalEngine.formatDateBadge(dateKey, todayKey)
    }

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
                    text = if (editingEntry == null) "写日记" else "编辑日记",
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
                        if (canSave) {
                            draftResolved = true
                            TodoHaptics.confirm(view)
                            if (editingEntry == null || hasChanges()) {
                                onSave(dateKey, title.trim(), contentValue.text.trimEnd(), selectedMood, false, false)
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
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                // Lightweight date switcher for backfilling yesterday or earlier days
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                    border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 4.dp, vertical = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconButton(
                            onClick = {
                                TodoHaptics.tick(view)
                                dateKey = JournalEngine.shiftDateKey(dateKey, -1L)
                            },
                            modifier = Modifier.size(34.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.ChevronLeft,
                                contentDescription = "前一天",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(20.dp),
                            )
                        }

                        Text(
                            text = dateLabel,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )

                        if (dateKey != todayKey) {
                            TextButton(
                                onClick = {
                                    TodoHaptics.tick(view)
                                    dateKey = todayKey
                                },
                            ) {
                                Text(
                                    text = "回到今天",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                        }

                        IconButton(
                            enabled = dateKey < todayKey,
                            onClick = {
                                TodoHaptics.tick(view)
                                val next = JournalEngine.shiftDateKey(dateKey, 1L)
                                dateKey = if (next > todayKey) todayKey else next
                            },
                            modifier = Modifier.size(34.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.ChevronRight,
                                contentDescription = "后一天",
                                tint = if (dateKey < todayKey) {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.28f)
                                },
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }
                }

                // Optional state/mood tags
                LazyRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(JournalMood.entries) { mood ->
                        val selected = selectedMood == mood
                        FilterChip(
                            selected = selected,
                            onClick = {
                                TodoHaptics.tick(view)
                                selectedMood = if (selected) null else mood
                            },
                            colors = warmStudioFilterChipColors(),
                            border = warmStudioFilterChipBorder(selected),
                            label = {
                                Text(
                                    text = mood.label,
                                    style = MaterialTheme.typography.labelMedium,
                                )
                            },
                        )
                    }
                }

                // Optional short headline
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    placeholder = {
                        Text(
                            text = "一句话概括（可选）",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    },
                    textStyle = MaterialTheme.typography.titleMedium,
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )

                // Reflection template button + word count
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f),
                            border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    TodoHaptics.tick(view)
                                    showTemplateMenu = true
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.AutoAwesome,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(14.dp),
                                )
                                Spacer(Modifier.width(5.dp))
                                Text(
                                    text = "复盘模板",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurface,
                                )
                            }
                        }

                        DropdownMenu(
                            expanded = showTemplateMenu,
                            onDismissRequest = { showTemplateMenu = false },
                        ) {
                            JournalTemplate.entries.forEach { template ->
                                DropdownMenuItem(
                                    text = {
                                        Column {
                                            Text(
                                                text = template.label,
                                                style = MaterialTheme.typography.bodyMedium,
                                                fontWeight = FontWeight.Medium,
                                            )
                                            Text(
                                                text = when (template) {
                                                    JournalTemplate.DAILY_REFLECTION -> "亮点 · 卡点 · 想微调的"
                                                    JournalTemplate.STAGE_REVIEW -> "近期状态 · 收获 · 下一步重心"
                                                },
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }
                                    },
                                    onClick = {
                                        showTemplateMenu = false
                                        TodoHaptics.confirm(view)
                                        val (nextText, nextCursor) = JournalEngine.insertTemplate(
                                            content = contentValue.text,
                                            cursorIndex = contentValue.selection.end,
                                            template = template,
                                        )
                                        contentValue = TextFieldValue(
                                            text = nextText,
                                            selection = TextRange(nextCursor),
                                        )
                                    },
                                )
                            }
                        }
                    }

                    Spacer(Modifier.weight(1f))

                    Text(
                        text = "$charCount 字",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
                    )
                }

                // Long-form reflection body
                OutlinedTextField(
                    value = contentValue,
                    onValueChange = { contentValue = it },
                    placeholder = {
                        Text(
                            text = "随手记下今天的感受、总结或想对自己说的话…",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    },
                    textStyle = MaterialTheme.typography.bodyLarge.copy(lineHeight = 24.sp),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f),
                )

                Spacer(Modifier.height(2.dp))
            }
        },
    )

    if (showDiscardDialog) {
        AlertDialog(
            onDismissRequest = { showDiscardDialog = false },
            containerColor = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shape = RoundedCornerShape(18.dp),
            title = { Text("放弃未保存的修改？") },
            text = { Text("当前日记内容尚未保存，确定放弃本次编辑吗？") },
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
