package com.self.toolbox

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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.SystemUpdateAlt
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.toolbox.coreui.ToolboxHeaderIconButton
import com.self.toolbox.coreui.ToolboxTheme
import com.self.toolbox.pluginapi.ToolboxPlugin

/**
 * Fallback screen shown only when zero plugins are currently enabled (or explicitly chosen as HUB).
 */
@Composable
fun ToolboxHubScreen(
    enabledPlugins: List<ToolboxPlugin>,
    hasAnyUpdate: Boolean,
    onOpenPlugin: (String) -> Unit,
    onOpenUpdateCenter: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val ext = ToolboxTheme.colors
    Surface(
        modifier = Modifier.fillMaxSize(),
        color = colors.background,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(horizontal = 24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (enabledPlugins.isEmpty()) {
                Text(
                    text = "Toolbox",
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onBackground,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "当前没有启用的插件",
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.onSurfaceVariant,
                )
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Button(
                        onClick = onOpenSettings,
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.primary,
                            contentColor = colors.onPrimary,
                        ),
                    ) {
                        Text("插件管理")
                    }
                    OutlinedButton(
                        onClick = onOpenUpdateCenter,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, ext.borderStrong),
                        colors = ButtonDefaults.outlinedButtonColors(
                            contentColor = colors.onSurface,
                        ),
                    ) {
                        Text("检查更新")
                    }
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "Toolbox",
                            style = MaterialTheme.typography.headlineMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.onBackground,
                            modifier = Modifier.weight(1f),
                        )
                        ToolboxHeaderIconButton(
                            icon = Icons.Rounded.SystemUpdateAlt,
                            contentDescription = "更新中心",
                            showDot = hasAnyUpdate,
                            onClick = onOpenUpdateCenter,
                        )
                        ToolboxHeaderIconButton(
                            icon = Icons.Rounded.Tune,
                            contentDescription = "全局设置",
                            onClick = onOpenSettings,
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    enabledPlugins.forEach { plugin ->
                        val summary = plugin.rememberSummary()
                        val cardShape = RoundedCornerShape(14.dp)
                        Surface(
                            shape = cardShape,
                            color = colors.surface,
                            border = BorderStroke(0.5.dp, ext.border),
                            shadowElevation = 0.dp,
                            tonalElevation = 0.dp,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(cardShape)
                                .clickable { onOpenPlugin(plugin.id) },
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp, vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(40.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(plugin.accentColor.copy(alpha = 0.14f)),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(
                                        imageVector = plugin.icon,
                                        contentDescription = null,
                                        tint = plugin.accentColor,
                                        modifier = Modifier.size(20.dp),
                                    )
                                }
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = plugin.displayName,
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.Medium,
                                        color = colors.onSurface,
                                    )
                                    if (summary.statusText.isNotBlank()) {
                                        Text(
                                            text = summary.statusText,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                                Icon(
                                    imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                                    contentDescription = null,
                                    tint = colors.onSurfaceVariant,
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
internal fun PluginMenu(
    expanded: Boolean,
    enabledPlugins: List<ToolboxPlugin>,
    activePluginId: String,
    hasAnyUpdate: Boolean,
    onDismiss: () -> Unit,
    onSelectPlugin: (String) -> Unit,
    onOpenUpdateCenter: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val ext = ToolboxTheme.colors
    DropdownMenu(
        expanded = expanded,
        onDismissRequest = onDismiss,
        modifier = Modifier.width(224.dp),
        shape = RoundedCornerShape(16.dp),
        containerColor = colors.surface,
        border = BorderStroke(0.5.dp, ext.border),
        tonalElevation = 0.dp,
    ) {
        enabledPlugins.forEach { plugin ->
            key(plugin.id) {
                val active = plugin.id == activePluginId
                val summary = plugin.rememberSummary()
                DropdownMenuItem(
                    modifier = Modifier.semantics { selected = active },
                    leadingIcon = { Icon(plugin.icon, contentDescription = null, modifier = Modifier.size(20.dp)) },
                    text = {
                        Text(
                            plugin.displayName,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    trailingIcon = {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (summary.badgeCount > 0) {
                                Text(
                                    if (summary.badgeCount > 99) "99+" else summary.badgeCount.toString(),
                                    color = colors.onSurfaceVariant,
                                    style = MaterialTheme.typography.labelMedium,
                                )
                            } else if (summary.hasAlertDot) {
                                PluginMenuDot(summary.statusText)
                            }
                            if (active) Icon(
                                Icons.Rounded.Check, contentDescription = null, tint = ext.warm, modifier = Modifier.size(18.dp),
                            )
                        }
                    },
                    onClick = {
                        onDismiss()
                        if (!active) onSelectPlugin(plugin.id)
                    },
                )
            }
        }
        HorizontalDivider(Modifier.padding(horizontal = 14.dp, vertical = 5.dp), thickness = 0.5.dp, color = ext.border)
        DropdownMenuItem(
            leadingIcon = { Icon(Icons.Rounded.SystemUpdateAlt, contentDescription = null, modifier = Modifier.size(20.dp)) },
            text = { Text("更新中心") },
            trailingIcon = { if (hasAnyUpdate) PluginMenuDot("有可用更新") },
            onClick = {
                onDismiss()
                onOpenUpdateCenter()
            },
        )
        DropdownMenuItem(
            leadingIcon = { Icon(Icons.Rounded.Tune, contentDescription = null, modifier = Modifier.size(20.dp)) },
            text = { Text("全局设置") },
            onClick = {
                onDismiss()
                onOpenSettings()
            },
        )
    }
}

@Composable
private fun PluginMenuDot(label: String) {
    Box(
        modifier = Modifier.size(7.dp).background(ToolboxTheme.colors.warm, CircleShape)
            .semantics { contentDescription = label },
    )
}
