package com.self.phonetodo.permission

import android.Manifest
import android.app.AlarmManager
import android.app.AppOpsManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import androidx.core.content.ContextCompat

data class PermissionCheckItem(
    val id: String,
    val title: String,
    val subtitle: String,
    val granted: Boolean?, // null = cannot programmatically verify (Xiaomi manual setting)
    val requiredFor: String,
    val isXiaomiSpecific: Boolean = false,
)

enum class ReminderAccess(val message: String, val settingsId: String? = null) {
    PERMISSION("未获通知权限", "notification"),
    APP("应用通知已关闭", "notification"),
    CHANNEL("普通提醒已关闭", XiaomiPermissionHelper.CHANNEL_REMINDER),
    QUIET("普通提醒为静默通知", XiaomiPermissionHelper.CHANNEL_REMINDER),
    READY("普通通知"),
    ;

    val allowed get() = this == READY || this == QUIET
}

object XiaomiPermissionHelper {
    const val CHANNEL_REMINDER = "phone_todo_reminder_v2"
    const val CHANNEL_STRONG_ALERT = "phone_todo_strong_alert_v3"

    fun isXiaomiDevice(): Boolean {
        val brand = Build.BRAND.lowercase()
        val manufacturer = Build.MANUFACTURER.lowercase()
        return brand.contains("xiaomi") ||
            brand.contains("redmi") ||
            brand.contains("poco") ||
            manufacturer.contains("xiaomi")
    }

    fun reminderAccess(context: Context): ReminderAccess {
        if (!hasPostPermission(context)) return ReminderAccess.PERMISSION
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (!manager.areNotificationsEnabled()) return ReminderAccess.APP
        val channel = manager.getNotificationChannel(CHANNEL_REMINDER)
        return when {
            channel == null || channel.importance == NotificationManager.IMPORTANCE_NONE -> ReminderAccess.CHANNEL
            channel.importance < NotificationManager.IMPORTANCE_DEFAULT -> ReminderAccess.QUIET
            else -> ReminderAccess.READY
        }
    }

    private fun hasPostPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return false
        }
        return true
    }

    fun hasNotificationPermission(context: Context): Boolean {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return hasPostPermission(context) && nm.areNotificationsEnabled()
    }

    fun hasExactAlarmPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return runCatching { am.canScheduleExactAlarms() }.getOrDefault(false)
    }

    fun hasOverlayPermission(context: Context): Boolean = Settings.canDrawOverlays(context)

    @Suppress("DEPRECATION")
    fun hasUsageStatsPermission(context: Context): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = appOps.unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS,
            Process.myUid(),
            context.packageName,
        )
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun isIgnoringBatteryOptimizations(context: Context): Boolean {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    fun hasFullScreenIntentPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return true
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        return runCatching { nm.canUseFullScreenIntent() }.getOrDefault(false)
    }

    private fun channelCheck(context: Context, strong: Boolean): PermissionCheckItem {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = if (strong) CHANNEL_STRONG_ALERT else CHANNEL_REMINDER
        val importance = manager.getNotificationChannel(channel)?.importance
        val label = if (strong) "闹钟强提醒" else "普通提醒"
        val blocked = importance == null || importance == NotificationManager.IMPORTANCE_NONE
        val reduced = strong && importance != null && importance < NotificationManager.IMPORTANCE_HIGH
        return PermissionCheckItem(
            id = channel,
            title = "$label 通知类别",
            subtitle = when {
                blocked -> "请开启「$label」通知类别，否则无法送达"
                reduced -> "请允许强提醒横幅通知，否则可能无法在锁屏时弹出"
                strong -> "按闹钟音量响铃并振动，最长 60 秒"
                else -> "到点发一次通知，声音和振动由系统通知设置决定"
            },
            granted = !blocked && !reduced,
            requiredFor = label,
        )
    }

    fun reminderIssue(context: Context, strong: Boolean): PermissionCheckItem? {
        if (!hasNotificationPermission(context)) return PermissionCheckItem(
            "notification", "通知", "通知已关闭，提醒无法送达", false, "提醒",
        )
        channelCheck(context, strong).takeIf { it.granted == false }?.let { return it }
        if (!hasExactAlarmPermission(context)) return PermissionCheckItem(
            "exact_alarm", "精确闹钟", "未允许精确闹钟，到点提醒可能延迟", false, "提醒",
        )
        if (strong && !hasFullScreenIntentPermission(context)) return PermissionCheckItem(
            "fullscreen", "锁屏提醒", "未允许全屏通知，锁屏时可能仅响铃并显示通知", false, "强提醒",
        )
        return null
    }

    fun getCheckList(context: Context): List<PermissionCheckItem> {
        val list = mutableListOf(
            PermissionCheckItem(
                id = "notification",
                title = "通知权限",
                subtitle = "普通提醒和闹钟强提醒都需要通知权限",
                granted = hasNotificationPermission(context),
                requiredFor = "核心提醒",
            ),
            channelCheck(context, false),
            channelCheck(context, true),
            PermissionCheckItem(
                id = "exact_alarm",
                title = "精确闹钟权限",
                subtitle = "未开启时改用非精确定时，两种提醒都可能延迟",
                granted = hasExactAlarmPermission(context),
                requiredFor = "准点提醒",
            ),
            PermissionCheckItem(
                id = "overlay",
                title = "显示悬浮窗",
                subtitle = "每次解锁手机时在顶部弹出极简用机统计胶囊",
                granted = hasOverlayPermission(context),
                requiredFor = "解锁顶部胶囊",
            ),
            PermissionCheckItem(
                id = "usage_stats",
                title = "使用情况访问权限",
                subtitle = "统计各 App 今日使用时长排行",
                granted = hasUsageStatsPermission(context),
                requiredFor = "用机时长统计",
            ),
            PermissionCheckItem(
                id = "battery",
                title = "省电策略：无限制",
                subtitle = if (isXiaomiDevice()) "防止系统在后台冻结服务，建议同时在多任务下拉加锁" else "防止系统在后台冻结服务与计时",
                granted = isIgnoringBatteryOptimizations(context),
                requiredFor = "全天后台运行",
            ),
            PermissionCheckItem(
                id = "fullscreen",
                title = "锁屏强提醒（全屏通知）",
                subtitle = "允许闹钟强提醒在锁屏时弹出。普通提醒不打开全屏。",
                granted = hasFullScreenIntentPermission(context),
                requiredFor = "重要待办强提醒",
            ),
        )
        if (isXiaomiDevice()) {
            list += PermissionCheckItem(
                id = "xiaomi_autostart",
                title = "小米自启动",
                subtitle = "系统私有项无法自动检测；已开启即生效，允许开机与后台拉起",
                granted = null,
                requiredFor = "小米设备专项保活",
                isXiaomiSpecific = true,
            )
            list += PermissionCheckItem(
                id = "xiaomi_bg_popup",
                title = "小米后台弹出界面 & 锁屏显示",
                subtitle = "系统私有项无法自动检测；在「其他权限」中勾选即可",
                granted = null,
                requiredFor = "小米设备弹窗必备",
                isXiaomiSpecific = true,
            )
        }
        return list
    }

    fun openPermissionPage(context: Context, id: String) {
        val launched = when (id) {
            CHANNEL_REMINDER, CHANNEL_STRONG_ALERT -> startSafe(
                context,
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    putExtra(Settings.EXTRA_CHANNEL_ID, id)
                },
            )
            "notification" -> startSafe(
                context,
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                },
            )
            "exact_alarm" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                startSafe(
                    context,
                    Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                        data = Uri.parse("package:${context.packageName}")
                    },
                )
            } else {
                true
            }
            "overlay" -> startSafe(
                context,
                Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${context.packageName}"),
                ),
            )
            "usage_stats" -> startSafe(
                context,
                Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
                    data = Uri.parse("package:${context.packageName}")
                },
            ) || startSafe(context, Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
            "battery" -> if (isXiaomiDevice()) {
                openXiaomiBatterySaver(context) || startSafe(
                    context,
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:${context.packageName}")
                    },
                )
            } else {
                startSafe(
                    context,
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:${context.packageName}")
                    },
                )
            }
            "fullscreen" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startSafe(
                    context,
                    Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
                        data = Uri.parse("package:${context.packageName}")
                    },
                )
            } else {
                openAppDetails(context)
            }
            "xiaomi_autostart" -> openXiaomiAutoStart(context)
            "xiaomi_bg_popup" -> openXiaomiPermEditor(context)
            "xiaomi_battery_policy" -> openXiaomiBatterySaver(context)
            else -> false
        }
        if (!launched) {
            openAppDetails(context)
        }
    }

    private fun openXiaomiAutoStart(context: Context): Boolean {
        val candidates = listOf(
            Intent().setComponent(
                ComponentName(
                    "com.miui.securitycenter",
                    "com.miui.permcenter.autostart.AutoStartManagementActivity",
                ),
            ),
            Intent("miui.intent.action.OP_AUTO_START").addCategory(Intent.CATEGORY_DEFAULT),
        )
        return candidates.any { startSafe(context, it) }
    }

    private fun openXiaomiPermEditor(context: Context): Boolean {
        val candidates = listOf(
            Intent("miui.intent.action.APP_PERM_EDITOR").apply {
                setClassName(
                    "com.miui.securitycenter",
                    "com.miui.permcenter.permissions.PermissionsEditorActivity",
                )
                putExtra("extra_pkgname", context.packageName)
            },
            Intent("miui.intent.action.APP_PERM_EDITOR").apply {
                putExtra("extra_pkgname", context.packageName)
            },
        )
        return candidates.any { startSafe(context, it) }
    }

    private fun openXiaomiBatterySaver(context: Context): Boolean {
        val intent = Intent().apply {
            setComponent(
                ComponentName(
                    "com.miui.powerkeeper",
                    "com.miui.powerkeeper.ui.HiddenAppsConfigActivity",
                ),
            )
            putExtra("package_name", context.packageName)
            putExtra("package_label", "Phone ToDo")
        }
        return startSafe(context, intent)
    }

    private fun openAppDetails(context: Context): Boolean = startSafe(
        context,
        Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:${context.packageName}"),
        ),
    )

    private fun startSafe(context: Context, intent: Intent): Boolean {
        return runCatching {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        }.getOrDefault(false)
    }
}
