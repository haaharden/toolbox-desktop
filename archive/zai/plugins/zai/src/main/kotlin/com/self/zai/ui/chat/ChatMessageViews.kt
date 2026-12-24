package com.self.zai.ui.chat

import android.content.Context
import android.content.Intent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.ui.platform.LocalView
import com.self.zai.ui.components.OpticalAuraRing
import com.self.zai.ui.components.ZaiHaptics
import com.self.zai.ui.components.ZaiMotion
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.PictureAsPdf
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.self.zai.data.AttachmentManager
import com.self.zai.model.ActionStep
import com.self.zai.model.AttachmentKind
import com.self.zai.model.ChatMessage
import com.self.zai.model.ChatSession
import com.self.zai.model.MessageRole
import com.self.zai.model.StepState
import com.self.zai.ui.components.ZaiCopyIconButton
import com.self.zai.ui.components.ZaiEmblemMark
import com.self.zai.ui.components.ZaiMarkdownText
import kotlinx.coroutines.delay

@Composable
internal fun EditorialEmptyCanvas(
    piReady: Boolean,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier.size(96.dp),
            contentAlignment = Alignment.Center,
        ) {
            OpticalAuraRing(
                energy = if (piReady) 0.45f else 0.75f,
                active = !piReady,
                modifier = Modifier.fillMaxSize(),
            )
            ZaiEmblemMark(size = 52.dp)
        }
        Spacer(Modifier.height(18.dp))
        Text(
            text = "有什么可以帮你？",
            style = MaterialTheme.typography.displaySmall,
            color = MaterialTheme.colorScheme.onBackground,
        )
        if (!piReady) {
            Spacer(Modifier.height(10.dp))
            Text(
                text = "引擎启动中…",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
internal fun UserBubble(
    message: ChatMessage,
    onOpenLightbox: (ImageLightboxData) -> Unit,
) {
    val bubbleBg = MaterialTheme.colorScheme.surfaceVariant
    val bubbleFg = MaterialTheme.colorScheme.onSurface
    val imageAttachments = remember(message.attachments) {
        message.attachments.filter { it.kind == AttachmentKind.IMAGE }
    }
    val fileAttachments = remember(message.attachments) {
        message.attachments.filter { it.kind == AttachmentKind.FILE }
    }

    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (imageAttachments.isNotEmpty()) {
            val allPaths = imageAttachments.mapNotNull { it.localPath }
            if (imageAttachments.size == 1) {
                val img = imageAttachments.first()
                LocalImageThumbnail(
                    path = img.localPath,
                    contentDescription = img.displayName,
                    maxSidePx = 560,
                    modifier = Modifier
                        .size(width = 186.dp, height = 148.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .border(0.5.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(16.dp))
                        .clickable(enabled = !img.localPath.isNullOrBlank()) {
                            img.localPath?.let { path ->
                                onOpenLightbox(ImageLightboxData(paths = listOf(path), title = img.displayName))
                            }
                        },
                )
            } else {
                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.widthIn(max = 290.dp),
                ) {
                    itemsIndexed(imageAttachments, key = { _, att -> att.id }) { idx, img ->
                        LocalImageThumbnail(
                            path = img.localPath,
                            contentDescription = img.displayName,
                            maxSidePx = 360,
                            modifier = Modifier
                                .size(104.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .border(0.5.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(14.dp))
                                .clickable(enabled = allPaths.isNotEmpty()) {
                                    onOpenLightbox(
                                        ImageLightboxData(
                                            paths = allPaths,
                                            title = img.displayName,
                                            initialIndex = idx.coerceAtMost(allPaths.lastIndex),
                                        ),
                                    )
                                },
                        )
                    }
                }
            }
        }

        if (fileAttachments.isNotEmpty()) {
            Column(
                horizontalAlignment = Alignment.End,
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                fileAttachments.forEach { fileAtt ->
                    val previewPaths = when {
                        fileAtt.pageImagePaths.isNotEmpty() -> fileAtt.pageImagePaths
                        !fileAtt.localPath.isNullOrBlank() -> listOf(fileAtt.localPath)
                        else -> emptyList()
                    }
                    Surface(
                        onClick = {
                            if (previewPaths.isNotEmpty()) {
                                onOpenLightbox(ImageLightboxData(paths = previewPaths, title = fileAtt.displayName))
                            }
                        },
                        enabled = previewPaths.isNotEmpty(),
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
                        modifier = Modifier.widthIn(max = 270.dp),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 11.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(9.dp),
                        ) {
                            if (!fileAtt.localPath.isNullOrBlank()) {
                                LocalImageThumbnail(
                                    path = fileAtt.localPath,
                                    contentDescription = fileAtt.displayName,
                                    maxSidePx = 160,
                                    modifier = Modifier
                                        .size(width = 30.dp, height = 38.dp)
                                        .clip(RoundedCornerShape(6.dp))
                                        .border(0.5.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(6.dp)),
                                )
                            } else {
                                Icon(
                                    imageVector = if (fileAtt.mimeType == "application/pdf") {
                                        Icons.Rounded.PictureAsPdf
                                    } else {
                                        Icons.Rounded.Description
                                    },
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text(
                                    text = fileAtt.displayName,
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = fileAtt.metaLabel.ifBlank { AttachmentManager.formatFileSize(fileAtt.sizeBytes) },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }
            }
        }

        if (message.text.isNotBlank()) {
            Surface(
                shape = RoundedCornerShape(
                    topStart = 20.dp,
                    topEnd = 20.dp,
                    bottomStart = 20.dp,
                    bottomEnd = 6.dp,
                ),
                color = bubbleBg,
                contentColor = bubbleFg,
                modifier = Modifier.widthIn(max = 290.dp),
            ) {
                Text(
                    text = message.text,
                    style = MaterialTheme.typography.bodyLarge,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 11.dp),
                )
            }
        }
    }
}

@Composable
internal fun AssistantTurn(
    message: ChatMessage,
    isActiveTurn: Boolean,
    liveStepLabel: String,
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (message.thinking.isNotBlank()) {
            ThinkingProcessCard(
                messageId = message.id,
                thinking = message.thinking,
                isCurrentlyThinking = isActiveTurn && message.text.isBlank(),
            )
        }

        val hasRunningStep = message.steps.any { it.state == StepState.RUNNING }
        if (message.steps.isNotEmpty()) {
            ToolTimelineCard(
                messageId = message.id,
                steps = message.steps,
                isOperatingNow = hasRunningStep || (isActiveTurn && message.text.isBlank()),
            )
        }

        if (message.text.isNotBlank()) {
            ZaiMarkdownText(
                markdown = message.text,
                textColor = if (message.isError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onBackground,
                baseTextStyle = MaterialTheme.typography.bodyLarge.copy(lineHeight = 26.sp),
                isStreaming = isActiveTurn && !hasRunningStep,
            )
            if (isActiveTurn && !hasRunningStep && liveStepLabel.isNotBlank() && liveStepLabel != "思考中…" && liveStepLabel != "正在操作手机") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    PulsingDot(color = MaterialTheme.colorScheme.primary)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = liveStepLabel,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else if (!isActiveTurn) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.Start,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ZaiCopyIconButton(
                        textToCopy = message.text,
                        showLabel = true,
                    )
                }
            }
        } else if (isActiveTurn && message.steps.isEmpty() && message.thinking.isBlank()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                PulsingDot(color = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text(
                    text = liveStepLabel.ifBlank { "思考中…" },
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/**
 * Collapsible Apple × DSH-style thinking card:
 * - Shows a compact 3-line live tail preview + live elapsed timer while actively thinking.
 * - Auto-collapses cleanly once answer text starts streaming, and formats expanded reasoning with Markdown.
 */
@Composable
private fun ThinkingProcessCard(
    messageId: String,
    thinking: String,
    isCurrentlyThinking: Boolean,
) {
    val view = LocalView.current
    var expanded by remember(messageId) { mutableStateOf(false) }
    var elapsedMs by remember(messageId) { mutableLongStateOf(0L) }

    LaunchedEffect(messageId, isCurrentlyThinking) {
        if (isCurrentlyThinking) {
            val startAt = System.currentTimeMillis() - elapsedMs
            while (true) {
                elapsedMs = System.currentTimeMillis() - startAt
                delay(150L)
            }
        }
    }

    val durationLabel = remember(elapsedMs) {
        if (elapsedMs >= 500L) {
            String.format(java.util.Locale.US, "%.1fs", elapsedMs / 1000.0)
        } else {
            ""
        }
    }
    val headerTitle = when {
        isCurrentlyThinking && durationLabel.isNotEmpty() -> "深度思考中 · $durationLabel"
        isCurrentlyThinking -> "深度思考中"
        durationLabel.isNotEmpty() -> "已深度思考 · $durationLabel"
        else -> "思考过程"
    }

    // Live 3-line tail preview while actively streaming reasoning
    val liveTailPreview = remember(thinking, isCurrentlyThinking, expanded) {
        if (!isCurrentlyThinking || expanded) {
            ""
        } else {
            thinking.trim()
                .replace(Regex("\\s+"), " ")
                .takeLast(140)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(15.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .border(
                width = 0.5.dp,
                color = if (isCurrentlyThinking) {
                    MaterialTheme.colorScheme.primary.copy(alpha = 0.35f)
                } else {
                    MaterialTheme.colorScheme.outlineVariant
                },
                shape = RoundedCornerShape(15.dp),
            )
            .animateContentSize(animationSpec = ZaiMotion.SpringSizeSmooth)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
            ) {
                ZaiHaptics.tick(view)
                expanded = !expanded
            }
            .padding(horizontal = 13.dp, vertical = 10.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (isCurrentlyThinking) {
                PulsingDot(color = MaterialTheme.colorScheme.primary)
            } else {
                Icon(
                    imageVector = Icons.Rounded.AutoAwesome,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f),
                    modifier = Modifier.size(14.dp),
                )
            }
            Text(
                text = headerTitle,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = if (isCurrentlyThinking) {
                    MaterialTheme.colorScheme.onSurface
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                modifier = Modifier.weight(1f),
            )
            Icon(
                imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                contentDescription = if (expanded) "收起思考" else "展开思考",
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(16.dp),
            )
        }

        if (expanded) {
            Spacer(Modifier.height(8.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(0.5.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.65f)),
            )
            Spacer(Modifier.height(8.dp))
            ZaiMarkdownText(
                markdown = thinking,
                textColor = MaterialTheme.colorScheme.onSurfaceVariant,
                baseTextStyle = MaterialTheme.typography.bodySmall.copy(lineHeight = 20.sp),
                selectable = false,
            )
        } else if (liveTailPreview.isNotEmpty()) {
            Spacer(Modifier.height(5.dp))
            Text(
                text = liveTailPreview,
                style = MaterialTheme.typography.bodySmall.copy(lineHeight = 18.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.82f),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * DSH Go × Apple structured Agent tool timeline card:
 * - Collapsed by default into a calm single-row status summary pill (count + active/latest action).
 * - Tapping expands smoothly into a vertical timeline of structured tool steps (status, tool badge, label, detail).
 */
@Composable
private fun ToolTimelineCard(
    messageId: String,
    steps: List<ActionStep>,
    isOperatingNow: Boolean,
) {
    val view = LocalView.current
    var expanded by remember(messageId) { mutableStateOf(false) }

    val runningStep = steps.lastOrNull { it.state == StepState.RUNNING }
    val errorCount = steps.count { it.state == StepState.ERROR }
    val latestStep = runningStep ?: steps.lastOrNull()
    val summaryText = when {
        runningStep != null -> runningStep.label.ifBlank { runningStep.tool }
        isOperatingNow -> latestStep?.label?.ifBlank { "正在执行…" } ?: "正在执行…"
        errorCount > 0 -> "已完成 ${steps.size} 步（$errorCount 项异常）"
        steps.size == 1 -> latestStep?.label?.ifBlank { "已完成 1 步操作" } ?: "已完成 1 步操作"
        else -> "已完成 ${steps.size} 步操作"
    }
    val trailingHint = when {
        runningStep != null -> "第 ${steps.size} 步"
        !isOperatingNow && steps.size > 1 && latestStep != null -> latestStep.label.take(14)
        else -> ""
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(15.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(
                width = 0.5.dp,
                color = when {
                    isOperatingNow -> MaterialTheme.colorScheme.primary.copy(alpha = 0.42f)
                    errorCount > 0 -> MaterialTheme.colorScheme.error.copy(alpha = 0.35f)
                    else -> MaterialTheme.colorScheme.outlineVariant
                },
                shape = RoundedCornerShape(15.dp),
            )
            .animateContentSize(animationSpec = ZaiMotion.SpringSizeSmooth),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                ) {
                    ZaiHaptics.tick(view)
                    expanded = !expanded
                }
                .padding(horizontal = 13.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            when {
                isOperatingNow -> PulsingDot(color = MaterialTheme.colorScheme.primary)
                errorCount > 0 -> Box(
                    modifier = Modifier
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(MaterialTheme.colorScheme.error),
                )
                else -> Icon(
                    imageVector = Icons.Rounded.Build,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.secondary,
                    modifier = Modifier.size(13.5.dp),
                )
            }

            Text(
                text = summaryText,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = if (isOperatingNow) {
                    MaterialTheme.colorScheme.onSurface
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )

            if (trailingHint.isNotBlank() && !expanded) {
                Text(
                    text = trailingHint,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.widthIn(max = 110.dp),
                )
            }

            Icon(
                imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                contentDescription = if (expanded) "收起步骤" else "查看步骤",
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(16.dp),
            )
        }

        if (expanded) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(0.5.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.65f)),
            )
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 13.dp, vertical = 10.dp),
            ) {
                steps.forEachIndexed { idx, step ->
                    ToolStepTimelineRow(
                        step = step,
                        isLast = idx == steps.lastIndex,
                    )
                }
            }
        }
    }
}

@Composable
private fun ToolStepTimelineRow(
    step: ActionStep,
    isLast: Boolean,
) {
    val view = LocalView.current
    var detailExpanded by remember(step.id) { mutableStateOf(false) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min),
    ) {
        // Left vertical timeline rail + status node
        Column(
            modifier = Modifier
                .width(18.dp)
                .fillMaxHeight(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .padding(top = 3.dp)
                    .size(14.dp)
                    .clip(CircleShape)
                    .background(
                        when (step.state) {
                            StepState.RUNNING -> MaterialTheme.colorScheme.primary.copy(alpha = 0.16f)
                            StepState.DONE -> MaterialTheme.colorScheme.secondary.copy(alpha = 0.16f)
                            StepState.ERROR -> MaterialTheme.colorScheme.error.copy(alpha = 0.16f)
                        },
                    ),
                contentAlignment = Alignment.Center,
            ) {
                when (step.state) {
                    StepState.RUNNING -> PulsingDot(color = MaterialTheme.colorScheme.primary)
                    StepState.DONE -> Icon(
                        imageVector = Icons.Rounded.Check,
                        contentDescription = "完成",
                        tint = MaterialTheme.colorScheme.secondary,
                        modifier = Modifier.size(9.dp),
                    )
                    StepState.ERROR -> Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "失败",
                        tint = MaterialTheme.colorScheme.error,
                        modifier = Modifier.size(9.dp),
                    )
                }
            }
            if (!isLast) {
                Box(
                    modifier = Modifier
                        .width(1.dp)
                        .weight(1f)
                        .padding(vertical = 3.dp)
                        .background(MaterialTheme.colorScheme.outlineVariant),
                )
            }
        }

        Spacer(Modifier.width(8.dp))

        // Right step content (label + tool pill + expandable detail)
        Column(
            modifier = Modifier
                .weight(1f)
                .padding(bottom = if (isLast) 2.dp else 10.dp)
                .then(
                    if (step.detail.isNotBlank()) {
                        Modifier.clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                        ) {
                            ZaiHaptics.tick(view)
                            detailExpanded = !detailExpanded
                        }
                    } else {
                        Modifier
                    },
                ),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = step.label.ifBlank { step.tool },
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (step.tool.isNotBlank()) {
                    Text(
                        text = step.tool,
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainerLow)
                            .padding(horizontal = 5.dp, vertical = 1.dp),
                    )
                }
            }

            if (step.detail.isNotBlank()) {
                Text(
                    text = step.detail,
                    style = MaterialTheme.typography.labelSmall.copy(lineHeight = 16.sp),
                    fontFamily = FontFamily.Monospace,
                    color = if (step.state == StepState.ERROR) {
                        MaterialTheme.colorScheme.error
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.85f)
                    },
                    maxLines = if (detailExpanded) Int.MAX_VALUE else 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
internal fun PulsingDot(color: Color) {
    val transition = rememberInfiniteTransition(label = "pulse")
    val alpha by transition.animateFloat(
        initialValue = 1f,
        targetValue = 0.25f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 850),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "pulseAlpha",
    )
    Box(
        modifier = Modifier
            .size(6.5.dp)
            .alpha(alpha)
            .clip(CircleShape)
            .background(color),
    )
}

internal fun shareSessionAsMarkdown(context: Context, session: ChatSession) {
    val md = buildString {
        append("# ").append(session.title).append("\n\n")
        for (msg in session.messages) {
            val heading = when (msg.role) {
                MessageRole.USER -> "## 用户"
                MessageRole.ASSISTANT -> "## Zai"
                MessageRole.SYSTEM_NOTE -> "## 系统记录"
            }
            append(heading).append("\n\n")
            if (msg.attachments.isNotEmpty()) {
                for (att in msg.attachments) {
                    val label = if (att.kind == AttachmentKind.IMAGE) "图片" else "文件"
                    val meta = att.metaLabel.takeIf { it.isNotBlank() }?.let { " ($it)" }.orEmpty()
                    append("[").append(label).append("：").append(att.displayName).append(meta).append("]\n")
                }
                append("\n")
            }
            if (msg.text.isNotBlank()) {
                append(msg.text.trim()).append("\n\n")
            }
        }
    }.trim()
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, session.title)
        putExtra(Intent.EXTRA_TEXT, md)
    }
    runCatching {
        context.startActivity(Intent.createChooser(intent, "导出对话"))
    }
}
