package com.self.toolbox

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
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
import com.self.toolbox.coreui.ToolboxSegmentedBar
import com.self.toolbox.coreui.ToolboxSettingsGroup
import com.self.toolbox.coreui.ToolboxTheme
import com.self.toolbox.coreui.toolboxSwitchColors
import com.self.toolbox.pluginapi.ToolboxPlugin
import com.self.toolbox.pluginapi.ToolboxStartDestination
import com.self.toolbox.pluginapi.ToolboxThemeMode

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

/**
 * Pure global Toolbox settings:
 * - Plugin enable/disable manager (built-in + dynamic)
 * - Startup behavior
 * - Unified Appearance (single source of truth for all plugins)
 * - Shortcut link to Update Center
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ToolboxSettingsScreen(
    settings: ToolboxSettings,
    allPlugins: List<ToolboxPlugin>,
    hasAnyUpdate: Boolean,
    onTogglePlugin: (String, Boolean) -> Unit,
    onUpdateSettings: ((ToolboxSettings) -> ToolboxSettings) -> Unit,
    onOpenUpdateCenter: () -> Unit,
    onBack: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val ext = ToolboxTheme.colors
    BackHandler(onBack = onBack)

    val enabledPlugins = remember(allPlugins, settings.disabledPluginIds) {
        allPlugins.filter { settings.isPluginEnabled(it.id) }
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = colors.background,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ToolboxHeaderIconButton(
                    icon = Icons.AutoMirrored.Rounded.ArrowBack,
                    contentDescription = "返回",
                    onClick = onBack,
                )
                Text(
                    text = "全局设置",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onBackground,
                )
            }

            HorizontalDivider(thickness = 0.5.dp, color = ext.border)

            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                ToolboxSettingsGroup(title = "本机迁移") {
                    LocalExport { LocalImport() }
                }
                ToolboxSettingsGroup(title = "云同步") {
                    CloudSettings((androidx.compose.ui.platform.LocalContext.current.applicationContext as ToolboxApplication).drive)
                }
                // ── 1. Plugin Manager ────────────────────────────────────
                ToolboxSettingsGroup(title = "插件管理") {
                    allPlugins.forEachIndexed { idx, plugin ->
                        if (idx > 0) {
                            HorizontalDivider(
                                thickness = 0.5.dp,
                                color = ext.border,
                                modifier = Modifier.padding(horizontal = 14.dp),
                            )
                        }
                        val enabled = settings.isPluginEnabled(plugin.id)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(
                                        if (enabled) plugin.accentColor.copy(alpha = 0.14f)
                                        else ext.surfaceSubtle,
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    imageVector = plugin.icon,
                                    contentDescription = null,
                                    tint = if (enabled) plugin.accentColor else colors.onSurfaceVariant,
                                    modifier = Modifier.size(19.dp),
                                )
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text(
                                        text = plugin.displayName,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.Medium,
                                        color = colors.onSurface,
                                    )
                                    if (plugin.versionName.isNotBlank()) {
                                        Text(
                                            text = "v${plugin.versionName}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.onSurfaceVariant,
                                        )
                                    }
                                }
                                Text(
                                    text = plugin.subtitle,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Switch(
                                checked = enabled,
                                onCheckedChange = { onTogglePlugin(plugin.id, it) },
                                colors = toolboxSwitchColors(),
                            )
                        }
                    }
                }

                // ── 2. Launch Preference ─────────────────────────────────
                ToolboxSettingsGroup(title = "启动方式") {
                    val launchOptions = listOf(
                        ToolboxStartDestination.LAST_PLUGIN to "上次使用的插件",
                        ToolboxStartDestination.FIXED_PLUGIN to "固定启动插件",
                    )
                    launchOptions.forEachIndexed { idx, (dest, label) ->
                        if (idx > 0) {
                            HorizontalDivider(
                                thickness = 0.5.dp,
                                color = ext.border,
                                modifier = Modifier.padding(horizontal = 14.dp),
                            )
                        }
                        val selected = settings.startDestination == dest ||
                            (settings.startDestination == ToolboxStartDestination.HUB && dest == ToolboxStartDestination.LAST_PLUGIN)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onUpdateSettings { it.copy(startDestination = dest) } }
                                .padding(horizontal = 14.dp, vertical = 13.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = label,
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                                color = colors.onSurface,
                                modifier = Modifier.weight(1f),
                            )
                            if (selected) {
                                Icon(
                                    imageVector = Icons.Rounded.Check,
                                    contentDescription = null,
                                    tint = colors.primary,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }

                    if (settings.startDestination == ToolboxStartDestination.FIXED_PLUGIN && enabledPlugins.isNotEmpty()) {
                        HorizontalDivider(
                            thickness = 0.5.dp,
                            color = ext.border,
                            modifier = Modifier.padding(horizontal = 14.dp),
                        )
                        FlowRow(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            enabledPlugins.forEach { plugin ->
                                val isFixed = settings.fixedStartPluginId == plugin.id
                                val pillShape = RoundedCornerShape(999.dp)
                                Surface(
                                    shape = pillShape,
                                    color = if (isFixed) colors.primary else ext.surfaceSubtle,
                                    border = if (isFixed) null else BorderStroke(0.5.dp, ext.border),
                                    shadowElevation = 0.dp,
                                    tonalElevation = 0.dp,
                                    modifier = Modifier
                                        .clip(pillShape)
                                        .clickable {
                                            onUpdateSettings { it.copy(fixedStartPluginId = plugin.id) }
                                        },
                                ) {
                                    Text(
                                        text = plugin.shortLabel,
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = if (isFixed) FontWeight.SemiBold else FontWeight.Medium,
                                        color = if (isFixed) colors.onPrimary else colors.onSurfaceVariant,
                                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp),
                                    )
                                }
                            }
                        }
                    }
                }

                // ── 3. Unified Appearance ────────────────────────────────
                ToolboxSettingsGroup(title = "统一外观") {
                    val modes = remember {
                        listOf(
                            ToolboxThemeMode.SYSTEM to "系统",
                            ToolboxThemeMode.LIGHT to "浅色",
                            ToolboxThemeMode.DARK to "深色",
                            ToolboxThemeMode.AMOLED to "纯黑",
                        )
                    }
                    val selectedIndex = modes.indexOfFirst { it.first == settings.themeMode }.coerceAtLeast(0)
                    ToolboxSegmentedBar(
                        items = modes.map { it.second },
                        selectedIndex = selectedIndex,
                        onSelect = { idx ->
                            onUpdateSettings { it.copy(themeMode = modes[idx].first) }
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp),
                    )
                }

                // ── 4. Quick link to Update Center ───────────────────────
                ToolboxSettingsGroup(title = "版本与更新") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(onClick = onOpenUpdateCenter)
                            .padding(horizontal = 14.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "更新中心",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                                color = colors.onSurface,
                            )
                            Text(
                                text = "${androidx.compose.ui.res.stringResource(R.string.app_name)} v${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) · 含全部内置插件",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                            )
                        }
                        if (hasAnyUpdate) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(ext.warm),
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.KeyboardArrowRight,
                            contentDescription = null,
                            tint = colors.onSurfaceVariant,
                        )
                    }
                }

                Spacer(Modifier.height(16.dp))
            }
        }
    }
}
