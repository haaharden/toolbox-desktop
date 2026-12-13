package com.self.phonetodo.ui.thought

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.graphics.SolidColor
import com.self.phonetodo.ui.theme.LocalStudioColors
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.Lightbulb
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.self.phonetodo.domain.ThoughtEngine
import com.self.phonetodo.model.Thought
import com.self.phonetodo.ui.components.TodoPageLayout
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.TodoMotion
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun ThoughtScreen(
    thoughts: List<Thought>,
    nowMillis: Long,
    expandByDefault: Boolean,
    bottomPadding: Dp = 108.dp,
    onEditThought: (Thought) -> Unit,
    onTogglePin: (Thought) -> Unit,
    onCreateNew: () -> Unit,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = LocalStudioColors.current
    var searchQuery by rememberSaveable { mutableStateOf("") }
    val sorted = remember(thoughts) { ThoughtEngine.sortThoughts(thoughts) }
    val filtered = remember(sorted, searchQuery) {
        val q = searchQuery.trim()
        if (q.isEmpty()) sorted
        else sorted.filter {
            it.title.contains(q, ignoreCase = true) || it.content.contains(q, ignoreCase = true)
        }
    }
    var toggledIds by remember(expandByDefault) { mutableStateOf(setOf<String>()) }

    fun isExpanded(id: String): Boolean = (id in toggledIds) xor expandByDefault

    fun toggleExpand(id: String) {
        TodoHaptics.tick(view)
        toggledIds = if (id in toggledIds) toggledIds - id else toggledIds + id
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .imePadding(),
    ) {
        if (sorted.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 18.dp)
                    .padding(top = TodoPageLayout.firstCardTop, bottom = bottomPadding),
                contentAlignment = Alignment.TopCenter,
            ) {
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
                            .padding(horizontal = 24.dp, vertical = 32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = colors.primaryContainer,
                            modifier = Modifier.size(44.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = Icons.Rounded.Lightbulb,
                                    contentDescription = null,
                                    tint = colors.onPrimaryContainer,
                                    modifier = Modifier.size(22.dp),
                                )
                            }
                        }
                        Spacer(Modifier.height(14.dp))
                        Text(
                            text = "还没有思考主题",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.onSurface,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "定一个主题，把值得反复咀嚼的想法沉淀在这里，平时折叠收好，想看时一键展开。",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant,
                        )
                        Spacer(Modifier.height(18.dp))
                        Surface(
                            shape = RoundedCornerShape(20.dp),
                            color = colors.primary,
                            contentColor = colors.onPrimary,
                            modifier = Modifier
                                .clip(RoundedCornerShape(20.dp))
                                .clickable {
                                    TodoHaptics.confirm(view)
                                    onCreateNew()
                                },
                        ) {
                            Text(
                                text = "写下第一条思考",
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.onPrimary,
                                modifier = Modifier.padding(horizontal = 18.dp, vertical = 9.dp),
                            )
                        }
                    }
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = TodoPageLayout.padding(bottomPadding, top = TodoPageLayout.top),
                verticalArrangement = Arrangement.spacedBy(TodoPageLayout.gap),
            ) {
                item(key = "thought_search") {
                    Row(
                        modifier = Modifier.fillMaxWidth().height(TodoPageLayout.toolbarHeight),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = studio.surfaceSubtle,
                            contentColor = colors.onSurface,
                            border = BorderStroke(0.5.dp, colors.outlineVariant),
                            modifier = Modifier.weight(1f),
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Search,
                                    contentDescription = null,
                                    tint = colors.onSurfaceVariant,
                                    modifier = Modifier.size(18.dp),
                                )
                                Box(
                                    modifier = Modifier.weight(1f),
                                    contentAlignment = Alignment.CenterStart,
                                ) {
                                    if (searchQuery.isEmpty()) {
                                        Text(
                                            text = "搜索思考标题或正文…",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = colors.onSurfaceVariant.copy(alpha = 0.72f),
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    BasicTextField(
                                        value = searchQuery,
                                        onValueChange = { searchQuery = it },
                                        singleLine = true,
                                        textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.onSurface),
                                        cursorBrush = SolidColor(colors.primary),
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                }
                                if (searchQuery.isNotEmpty()) {
                                    IconButton(
                                        onClick = { searchQuery = "" },
                                        modifier = Modifier.size(24.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Close,
                                            contentDescription = "清除搜索",
                                            tint = colors.onSurfaceVariant,
                                            modifier = Modifier.size(16.dp),
                                        )
                                    }
                                }
                            }
                        }

                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = colors.primary,
                            contentColor = colors.onPrimary,
                            modifier = Modifier
                                .clip(RoundedCornerShape(14.dp))
                                .clickable {
                                    TodoHaptics.confirm(view)
                                    onCreateNew()
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Add,
                                    contentDescription = null,
                                    tint = colors.onPrimary,
                                    modifier = Modifier.size(17.dp),
                                )
                                Text(
                                    text = "新建",
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.onPrimary,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }

                if (filtered.isEmpty()) {
                    item(key = "thought_no_match") {
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = colors.surface,
                            contentColor = colors.onSurface,
                            border = BorderStroke(0.5.dp, colors.outlineVariant),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = "没有找到与「${searchQuery.trim()}」匹配的思考记录。",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                                modifier = Modifier.padding(18.dp),
                            )
                        }
                    }
                } else {
                    items(items = filtered, key = { it.id }) { thought ->
                        ThoughtCard(
                            thought = thought,
                            expanded = isExpanded(thought.id),
                            nowMillis = nowMillis,
                            onToggleExpand = { toggleExpand(thought.id) },
                            onEdit = {
                                TodoHaptics.tap(view)
                                onEditThought(thought)
                            },
                            onTogglePin = {
                                TodoHaptics.tick(view)
                                onTogglePin(thought)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ThoughtCard(
    thought: Thought,
    expanded: Boolean,
    nowMillis: Long,
    onToggleExpand: () -> Unit,
    onEdit: () -> Unit,
    onTogglePin: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val preview = remember(thought.content) { ThoughtEngine.previewLine(thought.content) }
    val charCount = remember(thought.content) {
        thought.content.count { !it.isWhitespace() }
    }
    val chevronRotation by animateFloatAsState(
        targetValue = if (expanded) 180f else 0f,
        animationSpec = TodoMotion.SpringSnappy,
        label = "thoughtChevronRotation",
    )

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        contentColor = colors.onSurface,
        border = BorderStroke(
            width = if (thought.pinned) 0.85.dp else 0.5.dp,
            color = if (thought.pinned) {
                colors.primary.copy(alpha = 0.38f)
            } else {
                colors.outlineVariant
            },
        ),
        modifier = Modifier
            .fillMaxWidth()
            .animateContentSize(animationSpec = TodoMotion.SpringSizeSmooth),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            // Header zone with top Pin & Edit triggers so long notes never require scrolling to bottom
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(onClick = onToggleExpand)
                    .padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = thought.title,
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.onSurface,
                        maxLines = if (expanded) Int.MAX_VALUE else 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(
                        onClick = onTogglePin,
                        modifier = Modifier.size(32.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PushPin,
                            contentDescription = if (thought.pinned) "取消置顶" else "置顶",
                            tint = if (thought.pinned) colors.primary else colors.onSurfaceVariant,
                            modifier = Modifier
                                .size(16.dp)
                                .graphicsLayer { rotationZ = 35f },
                        )
                    }
                    IconButton(
                        onClick = onEdit,
                        modifier = Modifier.size(32.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Edit,
                            contentDescription = "编辑思考",
                            tint = colors.onSurfaceVariant,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                    Box(
                        modifier = Modifier.size(28.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ExpandMore,
                            contentDescription = if (expanded) "收起思考" else "展开思考",
                            tint = colors.onSurfaceVariant,
                            modifier = Modifier
                                .size(20.dp)
                                .graphicsLayer { rotationZ = chevronRotation },
                        )
                    }
                }

                if (!expanded && preview.isNotBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = preview,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(end = 8.dp),
                    )
                }

                Spacer(Modifier.height(4.dp))
                Text(
                    text = formatThoughtMeta(thought.updatedAt, nowMillis, charCount),
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (expanded) {
                HorizontalDivider(
                    modifier = Modifier.padding(horizontal = 16.dp),
                    thickness = 0.5.dp,
                    color = colors.outlineVariant,
                )

                val studio = LocalStudioColors.current
                val parsed = remember(thought.content) { ThoughtEngine.parseStructuredThought(thought.content) }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (parsed.sections.isNotEmpty()) {
                        if (parsed.intro.isNotBlank()) {
                            SelectionContainer {
                                Text(
                                    text = parsed.intro,
                                    style = MaterialTheme.typography.bodyMedium.copy(lineHeight = 22.sp),
                                    color = colors.onSurfaceVariant,
                                )
                            }
                        }
                        parsed.sections.forEach { sec ->
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = studio.surfaceSubtle,
                                border = BorderStroke(0.5.dp, colors.outlineVariant),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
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
                                        Text(
                                            text = sec.title,
                                            style = MaterialTheme.typography.labelLarge,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.onSurface,
                                        )
                                    }
                                    if (sec.body.isNotBlank()) {
                                        SelectionContainer {
                                            Text(
                                                text = sec.body,
                                                style = MaterialTheme.typography.bodyMedium.copy(lineHeight = 23.sp),
                                                color = colors.onSurface,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    } else if (thought.content.isNotBlank()) {
                        SelectionContainer {
                            Text(
                                text = thought.content,
                                style = MaterialTheme.typography.bodyLarge.copy(
                                    lineHeight = 25.sp,
                                ),
                                color = colors.onSurface,
                            )
                        }
                    } else {
                        Text(
                            text = "暂无正文，点击右上角编辑图标补充关于这个主题的思考…",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

private fun formatThoughtMeta(updatedAt: Long, nowMillis: Long, charCount: Int): String {
    val zone = ZoneId.systemDefault()
    val updatedZoned = Instant.ofEpochMilli(updatedAt).atZone(zone)
    val nowZoned = Instant.ofEpochMilli(nowMillis).atZone(zone)
    val datePart = when {
        updatedZoned.toLocalDate() == nowZoned.toLocalDate() ->
            "今天 ${updatedZoned.format(DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT))}"
        updatedZoned.year == nowZoned.year ->
            "${updatedZoned.monthValue}月${updatedZoned.dayOfMonth}日"
        else ->
            "${updatedZoned.year}年${updatedZoned.monthValue}月${updatedZoned.dayOfMonth}日"
    }
    return if (charCount > 0) "更新于 $datePart · $charCount 字" else "更新于 $datePart"
}
