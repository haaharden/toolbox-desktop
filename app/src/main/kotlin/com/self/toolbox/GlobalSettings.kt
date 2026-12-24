package com.self.toolbox

import androidx.compose.ui.graphics.Color
import com.self.toolbox.coreui.isToolboxDarkTheme
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.self.toolbox.coreui.ToolboxTheme
import com.self.toolbox.coreui.toolboxSwitchColors
import com.self.toolbox.pluginapi.ToolboxPlugin
import com.self.toolbox.pluginapi.ToolboxStartDestination
import com.self.toolbox.pluginapi.ToolboxThemeMode

private enum class SettingsPage(val title: String) {
    HOME("全局设置"), DRIVE("云同步")
}

@Composable
internal fun ToolboxSettingsScreen(
    activity: androidx.activity.ComponentActivity,
    cloud: GoogleCloud,
    settings: ToolboxSettings,
    allPlugins: List<ToolboxPlugin>,
    hasAnyUpdate: Boolean,
    onTogglePlugin: (String, Boolean) -> Unit,
    onUpdateSettings: ((ToolboxSettings) -> ToolboxSettings) -> Unit,
    onOpenUpdateCenter: () -> Unit,
    onBack: () -> Unit,
) {
    var page by rememberSaveable { mutableStateOf(SettingsPage.HOME) }
    val state by cloud.state.collectAsState()
    var gate by remember { mutableStateOf<Boolean?>(null) }
    gate?.let { resume -> RecoveryGate(activity, resume) { gate = null } }
    val scroll = rememberScrollState()
    val back: () -> Unit = {
        if (page == SettingsPage.HOME) onBack() else {
            if (page == SettingsPage.DRIVE && state.busy == "正在登录") cloud.cancel()
            page = SettingsPage.HOME
        }
    }
    BackHandler(onBack = back)
    LaunchedEffect(cloud, state.connected, page) {
        if (state.connected) cloud.refreshIdentity()
    }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize().safeDrawingPadding()) {
            Row(
                Modifier.fillMaxWidth().padding(start = 6.dp, top = 4.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = back) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "返回") }
                Text(page.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
            }
            key(page) {
                val pageScroll = if (page == SettingsPage.HOME) scroll else rememberScrollState()
                Column(
                    Modifier.weight(1f).fillMaxWidth().verticalScroll(pageScroll)
                        .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    when (page) {
                        SettingsPage.DRIVE -> if (!cloud.recoveryPaused) CloudSettings(cloud) else Text("本机恢复后云同步已暂停")
                        SettingsPage.HOME -> {
                            SettingsBlock {
                                if (cloud.recoveryPaused) {
                                    SettingsLink(Icons.Rounded.Cloud, "恢复后已暂停同步", "继续…") { gate = true }
                                } else DriveAccountRow(state, onClick = { page = SettingsPage.DRIVE })
                            }
                            SettingsBlock {
                                val modes = listOf(
                                    ToolboxThemeMode.SYSTEM to "跟随系统", ToolboxThemeMode.LIGHT to "浅色",
                                    ToolboxThemeMode.DARK to "深色", ToolboxThemeMode.AMOLED to "纯黑",
                                )
                                OptionRow(
                                    icon = { AppearanceGlyph(isToolboxDarkTheme(settings.themeMode), it) },
                                    label = "外观", choices = modes, current = settings.themeMode,
                                ) { mode ->
                                    onUpdateSettings { it.copy(themeMode = mode) }
                                }
                                SettingsDivider()
                                val enabled = allPlugins.filter { settings.isPluginEnabled(it.id) }
                                val current = if (settings.startDestination == ToolboxStartDestination.LAST_PLUGIN) null
                                    else ToolboxRouter.resolveInitialRoute(settings, enabled.map { it.id })
                                val choices: List<Pair<ResolvedRoute?, String>> = listOf(null to "上次使用", ResolvedRoute.Hub to "插件首页") +
                                    enabled.map { ResolvedRoute.Plugin(it.id) to it.shortLabel }
                                OptionRow({ Icon(Icons.Rounded.Launch, null, Modifier.size(21.dp), it) }, "启动时打开", choices, current) { route ->
                                    onUpdateSettings {
                                        when (route) {
                                            null -> it.copy(startDestination = ToolboxStartDestination.LAST_PLUGIN)
                                            ResolvedRoute.Hub -> it.copy(startDestination = ToolboxStartDestination.HUB)
                                            is ResolvedRoute.Plugin -> it.copy(startDestination = ToolboxStartDestination.FIXED_PLUGIN, fixedStartPluginId = route.pluginId)
                                        }
                                    }
                                }
                            }
                            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                                Text("插件", Modifier.padding(start = 8.dp), style = MaterialTheme.typography.labelLarge,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                                SettingsBlock {
                                    allPlugins.forEachIndexed { index, plugin ->
                                        if (index != 0) SettingsDivider()
                                        val enabled = settings.isPluginEnabled(plugin.id)
                                        Row(
                                            Modifier.fillMaxWidth().toggleable(value = enabled, role = Role.Switch) {
                                                onTogglePlugin(plugin.id, it)
                                            }.heightIn(min = 58.dp).padding(horizontal = 16.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(13.dp),
                                        ) {
                                            Icon(plugin.icon, null, Modifier.size(21.dp),
                                                tint = if (enabled) plugin.accentColor else MaterialTheme.colorScheme.onSurfaceVariant)
                                            Text(plugin.displayName, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                                            Switch(checked = enabled, onCheckedChange = null, colors = toolboxSwitchColors())
                                        }
                                    }
                                }
                            }
                            SettingsBlock {
                                SettingsLink(Icons.Rounded.Restore, "本机备份与恢复", "安全模式") { gate = false }
                                SettingsDivider()
                                SettingsLink(Icons.Rounded.SystemUpdateAlt, "更新中心",
                                    if (hasAnyUpdate) "发现新版本" else BuildConfig.VERSION_NAME, onOpenUpdateCenter)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun SettingsBlock(content: @Composable ColumnScope.() -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(0.5.dp, ToolboxTheme.colors.border),
        color = MaterialTheme.colorScheme.surface,
    ) {
        Column(content = content)
    }
}

@Composable
internal fun SettingsDivider(start: Int = 50) {
    HorizontalDivider(Modifier.padding(start = start.dp, end = 16.dp), thickness = 0.5.dp, color = ToolboxTheme.colors.border)
}

@Composable
internal fun SettingsLink(icon: ImageVector, label: String, value: String? = null, onClick: () -> Unit) {
    SettingsLink({ Icon(icon, null, Modifier.size(21.dp), it) }, label, value, onClick)
}

@Composable
private fun SettingsLink(icon: @Composable (Color) -> Unit, label: String, value: String?, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val muted = MaterialTheme.colorScheme.onSurfaceVariant
        icon(muted)
        Spacer(Modifier.width(13.dp))
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        if (value != null) Text(value, style = MaterialTheme.typography.bodyMedium, color = muted)
        Spacer(Modifier.width(6.dp))
        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(19.dp), tint = muted)
    }
}

@Composable
private fun <T> OptionRow(icon: @Composable (Color) -> Unit, label: String, choices: List<Pair<T, String>>, current: T, onSelect: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    SettingsLink(icon, label, choices.firstOrNull { it.first == current }?.second) { open = true }
    if (open) AlertDialog(
        onDismissRequest = { open = false },
        title = { Text(label) },
        text = {
            Column(Modifier.selectableGroup().verticalScroll(rememberScrollState())) {
                choices.forEach { (option, name) ->
                    Row(
                        Modifier.fillMaxWidth().selectable(option == current, role = Role.RadioButton) {
                            open = false
                            onSelect(option)
                        }.heightIn(min = 50.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                        if (option == current) Icon(Icons.Rounded.Check, null, tint = ToolboxTheme.colors.warm)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { open = false }) { Text("取消") } },
    )
}
