package com.self.zai.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.PriorityHigh
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material.icons.rounded.WrapText
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

/**
 * Editorial Apple-styled Markdown renderer supporting headings, GFM tables, checklists,
 * GitHub callouts, full-height blockquotes, syntax-highlighted code blocks with wrap/fold/copy,
 * recursive nested inline formatting, streaming pulse cursor, and native text selection.
 */
@Composable
fun ZaiMarkdownText(
    markdown: String,
    modifier: Modifier = Modifier,
    textColor: Color = MaterialTheme.colorScheme.onBackground,
    baseTextStyle: TextStyle = MaterialTheme.typography.bodyLarge.copy(lineHeight = 26.sp),
    selectable: Boolean = true,
    isStreaming: Boolean = false,
) {
    val blocks = remember(markdown) { ZaiMarkdownParser.parseBlocks(markdown) }
    val isDark = MaterialTheme.colorScheme.background.luminance() < 0.4f
    val codeBg = if (isDark) Color(0xFF121215) else MaterialTheme.colorScheme.surfaceContainerLow
    val inlineCodeBg = if (isDark) Color(0xFF23262E) else Color(0xFFEAECEF)
    val inlineCodeFg = if (isDark) Color(0xFF7DD3FC) else Color(0xFF0A58CA)
    val linkColor = MaterialTheme.colorScheme.primary
    val mutedColor = MaterialTheme.colorScheme.onSurfaceVariant
    val outlineColor = MaterialTheme.colorScheme.outlineVariant

    val content: @Composable () -> Unit = {
        Column(modifier = modifier.fillMaxWidth()) {
            blocks.forEachIndexed { index, block ->
                val topGap = if (index == 0) 0.dp else blockTopSpacing(blocks[index - 1], block)
                if (topGap > 0.dp) {
                    Spacer(Modifier.height(topGap))
                }

                when (block) {
                    is MdBlock.Heading -> {
                        val headingStyle = when (block.level) {
                            1 -> baseTextStyle.copy(
                                fontSize = 20.sp,
                                lineHeight = 27.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = (-0.4).sp,
                            )
                            2 -> baseTextStyle.copy(
                                fontSize = 17.5.sp,
                                lineHeight = 24.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = (-0.25).sp,
                            )
                            3 -> baseTextStyle.copy(
                                fontSize = 15.8.sp,
                                lineHeight = 23.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = (-0.15).sp,
                            )
                            else -> baseTextStyle.copy(
                                fontSize = 14.5.sp,
                                lineHeight = 21.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                text = rememberInlineAnnotated(block.text, inlineCodeBg, inlineCodeFg, linkColor),
                                style = headingStyle,
                                color = if (block.level >= 4) mutedColor else textColor,
                            )
                            if (block.level == 1) {
                                Spacer(Modifier.height(6.dp))
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(0.5.dp)
                                        .background(outlineColor.copy(alpha = 0.7f)),
                                )
                            }
                        }
                    }

                    is MdBlock.Paragraph -> {
                        Text(
                            text = rememberInlineAnnotated(block.text, inlineCodeBg, inlineCodeFg, linkColor),
                            style = baseTextStyle,
                            color = textColor,
                        )
                    }

                    is MdBlock.BulletItem -> {
                        val marker = when (block.indent) {
                            0 -> "•"
                            1 -> "◦"
                            else -> "–"
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = (block.indent * 16).dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            Text(
                                text = marker,
                                style = baseTextStyle.copy(fontWeight = FontWeight.Bold),
                                color = if (block.indent == 0) linkColor.copy(alpha = 0.8f) else mutedColor,
                                modifier = Modifier.width(16.dp),
                            )
                            Text(
                                text = rememberInlineAnnotated(block.text, inlineCodeBg, inlineCodeFg, linkColor),
                                style = baseTextStyle,
                                color = textColor,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    is MdBlock.OrderedItem -> {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = (block.indent * 16).dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            Text(
                                text = "${block.number}.",
                                style = baseTextStyle.copy(
                                    fontWeight = FontWeight.SemiBold,
                                    fontFeatureSettings = "tnum",
                                ),
                                color = mutedColor,
                                modifier = Modifier.widthIn(min = 22.dp).padding(end = 6.dp),
                            )
                            Text(
                                text = rememberInlineAnnotated(block.text, inlineCodeBg, inlineCodeFg, linkColor),
                                style = baseTextStyle,
                                color = textColor,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    is MdBlock.TaskItem -> {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(start = (block.indent * 16).dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            Box(
                                modifier = Modifier
                                    .padding(top = 5.dp, end = 9.dp)
                                    .size(16.dp)
                                    .clip(RoundedCornerShape(5.dp))
                                    .background(
                                        if (block.checked) MaterialTheme.colorScheme.secondary
                                        else Color.Transparent,
                                    )
                                    .border(
                                        width = 1.2.dp,
                                        color = if (block.checked) {
                                            MaterialTheme.colorScheme.secondary
                                        } else {
                                            mutedColor.copy(alpha = 0.55f)
                                        },
                                        shape = RoundedCornerShape(5.dp),
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                if (block.checked) {
                                    Icon(
                                        Icons.Rounded.Check,
                                        contentDescription = "已完成",
                                        tint = Color.White,
                                        modifier = Modifier.size(11.dp),
                                    )
                                }
                            }
                            Text(
                                text = rememberInlineAnnotated(block.text, inlineCodeBg, inlineCodeFg, linkColor),
                                style = baseTextStyle.copy(
                                    textDecoration = if (block.checked) TextDecoration.LineThrough else TextDecoration.None,
                                ),
                                color = if (block.checked) mutedColor.copy(alpha = 0.72f) else textColor,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    is MdBlock.Quote -> {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(IntrinsicSize.Min)
                                .clip(RoundedCornerShape(12.dp))
                                .background(MaterialTheme.colorScheme.surfaceContainerLow.copy(alpha = 0.85f))
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .width(3.dp)
                                    .fillMaxHeight()
                                    .clip(CircleShape)
                                    .background(linkColor.copy(alpha = 0.65f)),
                            )
                            Spacer(Modifier.width(10.dp))
                            Text(
                                text = rememberInlineAnnotated(block.text, inlineCodeBg, inlineCodeFg, linkColor),
                                style = baseTextStyle.copy(
                                    fontSize = (baseTextStyle.fontSize.value - 0.5f).sp,
                                    lineHeight = (baseTextStyle.lineHeight.value - 2f).sp,
                                ),
                                color = mutedColor,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    is MdBlock.Callout -> {
                        MarkdownCalloutCard(
                            callout = block,
                            isDark = isDark,
                            baseTextStyle = baseTextStyle,
                            inlineCodeBg = inlineCodeBg,
                            inlineCodeFg = inlineCodeFg,
                            linkColor = linkColor,
                        )
                    }

                    is MdBlock.Table -> {
                        MarkdownTableCard(
                            table = block,
                            isDark = isDark,
                            baseTextStyle = baseTextStyle,
                            textColor = textColor,
                            inlineCodeBg = inlineCodeBg,
                            inlineCodeFg = inlineCodeFg,
                            linkColor = linkColor,
                            outlineColor = outlineColor,
                        )
                    }

                    is MdBlock.CodeBlock -> {
                        MarkdownCodeBlock(
                            language = block.language,
                            code = block.code,
                            isDark = isDark,
                            containerColor = codeBg,
                            borderColor = outlineColor,
                        )
                    }

                    MdBlock.HorizontalRule -> {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(0.5.dp)
                                .background(outlineColor),
                        )
                    }
                }
            }

            if (isStreaming) {
                Spacer(Modifier.height(6.dp))
                StreamingPulseCursor(color = linkColor)
            }
        }
    }

    if (selectable) {
        SelectionContainer {
            content()
        }
    } else {
        content()
    }
}

private fun blockTopSpacing(prev: MdBlock, current: MdBlock): Dp {
    val prevIsList = prev is MdBlock.BulletItem || prev is MdBlock.OrderedItem || prev is MdBlock.TaskItem
    val curIsList = current is MdBlock.BulletItem || current is MdBlock.OrderedItem || current is MdBlock.TaskItem
    return when {
        current is MdBlock.Heading -> when (current.level) {
            1 -> 20.dp
            2 -> 18.dp
            else -> 14.dp
        }
        prev is MdBlock.Heading -> 6.dp
        prevIsList && curIsList -> 5.dp
        current is MdBlock.HorizontalRule || prev is MdBlock.HorizontalRule -> 12.dp
        current is MdBlock.CodeBlock || current is MdBlock.Table || current is MdBlock.Callout -> 12.dp
        prev is MdBlock.CodeBlock || prev is MdBlock.Table || prev is MdBlock.Callout -> 12.dp
        else -> 11.dp
    }
}

@Composable
private fun StreamingPulseCursor(color: Color) {
    val transition = rememberInfiniteTransition(label = "streamCursor")
    val alpha by transition.animateFloat(
        initialValue = 0.95f,
        targetValue = 0.22f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 620),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "streamCursorAlpha",
    )
    Box(
        modifier = Modifier
            .size(width = 8.dp, height = 8.dp)
            .alpha(alpha)
            .clip(CircleShape)
            .background(color),
    )
}

@Composable
private fun rememberInlineAnnotated(
    text: String,
    inlineCodeBg: Color,
    inlineCodeFg: Color,
    linkColor: Color,
): AnnotatedString = remember(text, inlineCodeBg, inlineCodeFg, linkColor) {
    ZaiMarkdownParser.buildInlineAnnotatedString(
        text = text,
        inlineCodeBg = inlineCodeBg,
        inlineCodeFg = inlineCodeFg,
        linkColor = linkColor,
    )
}

@Composable
private fun MarkdownCalloutCard(
    callout: MdBlock.Callout,
    isDark: Boolean,
    baseTextStyle: TextStyle,
    inlineCodeBg: Color,
    inlineCodeFg: Color,
    linkColor: Color,
) {
    val accent = when (callout.kind) {
        CalloutKind.NOTE -> if (isDark) Color(0xFF0A84FF) else Color(0xFF007AFF)
        CalloutKind.TIP -> if (isDark) Color(0xFF30D158) else Color(0xFF248A3D)
        CalloutKind.IMPORTANT -> if (isDark) Color(0xFFBF5AF2) else Color(0xFF8944AB)
        CalloutKind.WARNING -> if (isDark) Color(0xFFFF9F0A) else Color(0xFFC97800)
        CalloutKind.CAUTION -> if (isDark) Color(0xFFFF453A) else Color(0xFFD70015)
    }
    val icon = when (callout.kind) {
        CalloutKind.NOTE -> Icons.Rounded.Info
        CalloutKind.TIP -> Icons.Rounded.Lightbulb
        CalloutKind.IMPORTANT -> Icons.Rounded.PriorityHigh
        CalloutKind.WARNING -> Icons.Rounded.WarningAmber
        CalloutKind.CAUTION -> Icons.Rounded.ErrorOutline
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .clip(RoundedCornerShape(14.dp))
            .background(accent.copy(alpha = if (isDark) 0.12f else 0.07f))
            .border(0.5.dp, accent.copy(alpha = 0.28f), RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 11.dp),
    ) {
        Box(
            modifier = Modifier
                .width(3.dp)
                .fillMaxHeight()
                .clip(CircleShape)
                .background(accent),
        )
        Spacer(Modifier.width(10.dp))
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = accent,
                    modifier = Modifier.size(15.dp),
                )
                Text(
                    text = callout.title,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = accent,
                )
            }
            if (callout.body.isNotBlank()) {
                Text(
                    text = rememberInlineAnnotated(callout.body, inlineCodeBg, inlineCodeFg, linkColor),
                    style = baseTextStyle.copy(
                        fontSize = (baseTextStyle.fontSize.value - 0.8f).sp,
                        lineHeight = (baseTextStyle.lineHeight.value - 3f).sp,
                    ),
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

@Composable
private fun MarkdownTableCard(
    table: MdBlock.Table,
    isDark: Boolean,
    baseTextStyle: TextStyle,
    textColor: Color,
    inlineCodeBg: Color,
    inlineCodeFg: Color,
    linkColor: Color,
    outlineColor: Color,
) {
    val colCount = table.headers.size.coerceAtLeast(1)
    // Compute balanced column widths so CJK & English cells read smoothly without 1-char vertical wrapping
    val colWidths = remember(table) {
        List(colCount) { col ->
            val maxChars = buildList {
                add(table.headers.getOrElse(col) { "" }.length)
                table.rows.forEach { r -> add(r.getOrElse(col) { "" }.length) }
            }.maxOrNull() ?: 4
            when {
                maxChars <= 4 -> 84.dp
                maxChars <= 10 -> 118.dp
                maxChars <= 18 -> 156.dp
                else -> 196.dp
            }
        }
    }

    val headerBg = if (isDark) Color(0xFF1C1C20) else Color(0xFFF3F4F7)
    val zebraBg = if (isDark) Color(0xFF141417) else Color(0xFFFAFAFC)
    val cellStyle = baseTextStyle.copy(fontSize = 13.5.sp, lineHeight = 20.sp)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(0.6.dp, outlineColor, RoundedCornerShape(14.dp))
            .horizontalScroll(rememberScrollState()),
    ) {
        // Header row
        Row(
            modifier = Modifier
                .background(headerBg)
                .padding(vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            table.headers.forEachIndexed { col, header ->
                val align = table.alignments.getOrElse(col) { TableAlign.LEFT }.toTextAlign()
                Text(
                    text = rememberInlineAnnotated(header, inlineCodeBg, inlineCodeFg, linkColor),
                    style = cellStyle.copy(fontWeight = FontWeight.SemiBold),
                    color = textColor,
                    textAlign = align,
                    modifier = Modifier
                        .width(colWidths[col])
                        .padding(horizontal = 12.dp),
                )
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(0.6.dp)
                .background(outlineColor),
        )

        // Data rows
        table.rows.forEachIndexed { rowIdx, row ->
            Row(
                modifier = Modifier
                    .background(if (rowIdx % 2 == 1) zebraBg else Color.Transparent)
                    .padding(vertical = 8.dp),
                verticalAlignment = Alignment.Top,
            ) {
                row.forEachIndexed { col, cell ->
                    val align = table.alignments.getOrElse(col) { TableAlign.LEFT }.toTextAlign()
                    Text(
                        text = rememberInlineAnnotated(cell, inlineCodeBg, inlineCodeFg, linkColor),
                        style = cellStyle,
                        color = textColor,
                        textAlign = align,
                        modifier = Modifier
                            .width(colWidths[col])
                            .padding(horizontal = 12.dp),
                    )
                }
            }
            if (rowIdx < table.rows.lastIndex) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(0.5.dp)
                        .background(outlineColor.copy(alpha = 0.65f)),
                )
            }
        }
    }
}

private fun TableAlign.toTextAlign(): TextAlign = when (this) {
    TableAlign.LEFT -> TextAlign.Start
    TableAlign.CENTER -> TextAlign.Center
    TableAlign.RIGHT -> TextAlign.End
}

@Composable
private fun MarkdownCodeBlock(
    language: String,
    code: String,
    isDark: Boolean,
    containerColor: Color,
    borderColor: Color,
) {
    val view = LocalView.current
    val lines = remember(code) { code.split('\n') }
    val isLong = lines.size > 22
    var wrapLines by remember { mutableStateOf(false) }
    var collapsed by remember(isLong) { mutableStateOf(false) }

    val displayCode = remember(code, collapsed) {
        if (collapsed && lines.size > 14) {
            lines.take(14).joinToString("\n") + "\n…"
        } else {
            code
        }
    }
    val highlighted = remember(displayCode, language, isDark) {
        ZaiCodeHighlighter.highlight(displayCode, language, isDark)
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(containerColor)
            .border(0.6.dp, borderColor, RoundedCornerShape(14.dp))
            .animateContentSize(animationSpec = ZaiMotion.SpringSizeSmooth),
    ) {
        DisableSelection {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(
                        if (isDark) Color(0xFF1A1A1F) else Color(0xFFECEEF2).copy(alpha = 0.65f),
                    )
                    .padding(start = 12.dp, end = 6.dp, top = 5.dp, bottom = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = language.ifBlank { "code" }.lowercase(),
                    style = MaterialTheme.typography.labelSmall,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )

                if (isLong) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(7.dp))
                            .clickable {
                                ZaiHaptics.tick(view)
                                collapsed = !collapsed
                            }
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Icon(
                                imageVector = if (collapsed) Icons.Rounded.ExpandMore else Icons.Rounded.ExpandLess,
                                contentDescription = if (collapsed) "展开代码" else "收起代码",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = if (collapsed) "${lines.size}行" else "收起",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .size(28.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            if (wrapLines) MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)
                            else Color.Transparent,
                        )
                        .clickable {
                            ZaiHaptics.tick(view)
                            wrapLines = !wrapLines
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.WrapText,
                        contentDescription = if (wrapLines) "取消换行" else "自动换行",
                        tint = if (wrapLines) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f)
                        },
                        modifier = Modifier.size(14.dp),
                    )
                }

                ZaiCopyIconButton(
                    textToCopy = code,
                    clipLabel = "Zai Code",
                    iconSizeDp = 14,
                )
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(0.5.dp)
                .background(borderColor.copy(alpha = 0.75f)),
        )
        Text(
            text = highlighted,
            style = MaterialTheme.typography.bodySmall.copy(
                fontFamily = FontFamily.Monospace,
                fontSize = 12.5.sp,
                lineHeight = 19.5.sp,
            ),
            modifier = Modifier
                .fillMaxWidth()
                .then(if (wrapLines) Modifier else Modifier.horizontalScroll(rememberScrollState()))
                .padding(horizontal = 12.dp, vertical = 10.dp),
        )
    }
}

/**
 * Restrained one-tap copy icon that confirms with haptic feedback and a quiet check mark.
 */
@Composable
fun ZaiCopyIconButton(
    textToCopy: String,
    clipLabel: String = "Zai Reply",
    iconSizeDp: Int = 15,
    showLabel: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val view = LocalView.current
    var copied by remember(textToCopy) { mutableStateOf(false) }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1_400L)
            copied = false
        }
    }

    val tint = if (copied) {
        MaterialTheme.colorScheme.secondary
    } else {
        MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f)
    }

    Row(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable {
                ZaiHaptics.confirm(view)
                copyPlainText(context, clipLabel, textToCopy)
                copied = true
            }
            .padding(
                horizontal = if (showLabel) 8.dp else 6.dp,
                vertical = 6.dp,
            ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(
            imageVector = if (copied) Icons.Rounded.Check else Icons.Rounded.ContentCopy,
            contentDescription = if (copied) "已复制" else "复制",
            tint = tint,
            modifier = Modifier.size(iconSizeDp.dp),
        )
        if (showLabel) {
            Text(
                text = if (copied) "已复制" else "复制",
                style = MaterialTheme.typography.labelSmall,
                color = tint,
            )
        }
    }
}

fun copyPlainText(context: Context, label: String, text: String) {
    runCatching {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText(label, text))
    }
}
