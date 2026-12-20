package com.self.phonetodo.ui.meals

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors

@Composable
internal fun DietPanel(
    onClick: (() -> Unit)? = null,
    warning: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = if (warning) colors.errorContainer.copy(alpha = 0.25f) else colors.surface,
        border = BorderStroke(0.5.dp, if (warning) colors.error.copy(alpha = 0.5f) else colors.outlineVariant),
        modifier = Modifier.fillMaxWidth().then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick)),
    ) {
        Column(
            Modifier.padding(horizontal = 13.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
            content = content,
        )
    }
}

@Composable
internal fun DietStrip(content: @Composable RowScope.() -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

@Composable
internal fun DietHeading(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
}

@Composable
internal fun DietHint(text: String, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    if (text.isNotBlank()) Text(text, color = color, style = MaterialTheme.typography.bodySmall)
}

@Composable
internal fun DietField(label: String, value: String, lines: Int = 1, change: (String) -> Unit) {
    OutlinedTextField(
        value, change, label = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 8,
        shape = RoundedCornerShape(12.dp), colors = warmStudioTextFieldColors(), modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
internal fun CompactDietInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    height: Dp = 38.dp,
    focusRequester: FocusRequester? = null,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    leadingIcon: (@Composable () -> Unit)? = null,
    trailingIcon: (@Composable () -> Unit)? = null,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    var focused by remember { mutableStateOf(false) }
    val fieldMod = Modifier
        .fillMaxWidth()
        .heightIn(min = height)
        .onFocusChanged { focused = it.isFocused }
        .semantics { contentDescription = placeholder }
        .let { if (focusRequester != null) it.focusRequester(focusRequester) else it }
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.onSurface),
        cursorBrush = SolidColor(colors.primary),
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        modifier = modifier.then(fieldMod),
        decorationBox = { innerTextField ->
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = studio.surfaceSubtle,
                border = BorderStroke(
                    width = if (focused) 1.dp else 0.5.dp,
                    color = if (focused) colors.primary else colors.outlineVariant,
                ),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = height)
                        .padding(
                            start = if (leadingIcon != null) 9.dp else 10.dp,
                            end = if (trailingIcon != null) 2.dp else 10.dp,
                        ),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    leadingIcon?.invoke()
                    Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                        if (value.isEmpty()) {
                            Text(
                                text = placeholder,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant.copy(alpha = 0.78f),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        innerTextField()
                    }
                    trailingIcon?.invoke()
                }
            }
        },
    )
}

@Composable
internal fun DietSearch(label: String, query: String, change: (String) -> Unit) {
    CompactDietInput(
        value = query,
        onValueChange = change,
        placeholder = label,
        modifier = Modifier.fillMaxWidth(),
        height = 38.dp,
        leadingIcon = {
            Icon(
                Icons.Rounded.Search,
                null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(16.dp),
            )
        },
        trailingIcon = if (query.isEmpty()) null else {
            {
                IconButton(onClick = { change("") }, modifier = Modifier.size(30.dp)) {
                    Icon(
                        Icons.Rounded.Close,
                        "清除搜索",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(15.dp),
                    )
                }
            }
        },
    )
}

@Composable
internal fun FavoriteButton(selected: Boolean, toggle: () -> Unit) {
    IconButton(toggle, modifier = Modifier.size(32.dp)) {
        Icon(if (selected) Icons.Rounded.Star else Icons.Rounded.StarOutline,
            if (selected) "取消收藏" else "收藏",
            modifier = Modifier.size(19.dp),
            tint = if (selected) MaterialTheme.studioColors.terracotta else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun DietToggle(label: String, checked: Boolean, change: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { change(!checked) }, verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Switch(checked, change)
    }
}

/** A separate window keeps the dock and pager from intercepting gestures on long forms. */
@Composable
internal fun DietSheet(
    title: String,
    close: () -> Unit,
    action: String = "保存",
    enabled: Boolean = true,
    save: (() -> Unit)? = null,
    delete: (() -> Unit)? = null,
    scroll: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    var confirm by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    fun execute(block: () -> Unit) {
        runCatching(block).onFailure { error = true }
    }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().imePadding(), contentAlignment = Alignment.BottomCenter) {
            Box(Modifier.matchParentSize().clickable(onClick = close))
            Surface(
                Modifier.widthIn(max = 680.dp).fillMaxWidth().fillMaxHeight(0.95f),
                color = MaterialTheme.colorScheme.surface,
                shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp),
            ) {
                Column(Modifier.navigationBarsPadding()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        IconButton(close) { Icon(Icons.Rounded.Close, "关闭") }
                        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (delete != null) IconButton({ confirm = true }) {
                            Icon(Icons.Rounded.DeleteOutline, "删除", tint = MaterialTheme.colorScheme.error)
                        }
                        if (save != null) Button({ execute(save) }, enabled = enabled,
                            contentPadding = PaddingValues(horizontal = 14.dp)) { Text(action) }
                    }
                    HorizontalDivider(thickness = 0.5.dp)
                    if (error) Text("保存失败，请检查存储空间或重新打开最新记录。", Modifier.padding(12.dp),
                        color = MaterialTheme.colorScheme.error)
                    Column(
                        Modifier.weight(1f).fillMaxWidth()
                            .then(if (scroll) Modifier.verticalScroll(rememberScrollState()) else Modifier)
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp), content = content,
                    )
                }
            }
        }
    }
    if (confirm && delete != null) AlertDialog(
        onDismissRequest = { confirm = false },
        title = { Text("确认删除这条记录？") },
        text = { Text("已保存的餐次和历史记录不会改变。") },
        confirmButton = { TextButton({ confirm = false; execute(delete) }) { Text("删除", color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton({ confirm = false }) { Text("取消") } },
    )
}
