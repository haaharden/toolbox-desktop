package com.self.zai.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.self.toolbox.pluginapi.HostComponentBridge
import com.self.toolbox.pluginapi.HostResourceIds
import com.self.toolbox.pluginapi.ZaiAgentServiceDelegate
import com.self.toolbox.pluginapi.findToolboxService
import com.self.zai.model.AgentStopHandler
import com.self.zai.model.ZaiComponentNames

/**
 * Plugin-side delegate for the host-owned `ZaiAgentService` foreground service stub.
 */
class ZaiAgentServiceController : ZaiAgentServiceDelegate {

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onCreate(service: Service) {
        ensureChannel(service)
    }

    override fun onStartCommand(service: Service, intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_TASK -> {
                service.findToolboxService<AgentStopHandler>()?.stopActiveRun()
                service.stopSelf()
                return Service.START_NOT_STICKY
            }

            ACTION_STOP_SERVICE -> {
                releaseWakeLock()
                service.stopForeground(Service.STOP_FOREGROUND_REMOVE)
                service.stopSelf()
                return Service.START_NOT_STICKY
            }
        }

        val statusText = intent?.getStringExtra(EXTRA_STATUS).orEmpty().ifBlank { "正在操作手机" }
        acquireWakeLock(service)
        val notif = buildNotification(service, statusText)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            service.startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            service.startForeground(NOTIF_ID, notif)
        }
        return Service.START_NOT_STICKY
    }

    override fun onDestroy(service: Service) {
        releaseWakeLock()
    }

    private fun acquireWakeLock(context: Context) {
        if (wakeLock?.isHeld == true) return
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Zai::AgentRunLock").apply {
            setReferenceCounted(false)
            acquire(15 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        wakeLock = null
    }

    private fun ensureChannel(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Zai 任务运行状态",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "执行手机操控任务时的运行状态与一键停止按钮"
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    private fun buildNotification(context: Context, statusText: String): Notification {
        val openPending = PendingIntent.getActivity(
            context,
            0,
            Intent().apply {
                setClassName(context.packageName, ZaiComponentNames.MAIN_ACTIVITY)
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val stopIntent = HostComponentBridge.require().zaiAgentServiceIntent(context, ACTION_STOP_TASK)
        val stopPending = PendingIntent.getService(
            context,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val title = if (statusText.contains("操作") || statusText.contains("操控")) {
            "Zai 正在操控手机"
        } else {
            "Zai 正在后台运行"
        }

        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(smallIconRes())
            .setContentTitle(title)
            .setContentText(statusText)
            .setOngoing(true)
            .setContentIntent(openPending)
            .addAction(0, "立即停止", stopPending)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "zai_agent_running"
        private const val NOTIF_ID = 4102
        private const val DONE_CHANNEL_ID = "zai_task_finished"
        private const val DONE_NOTIF_ID = 4103

        const val ACTION_UPDATE = "com.self.zai.action.UPDATE"
        const val ACTION_STOP_TASK = "com.self.zai.action.STOP_TASK"
        const val ACTION_STOP_SERVICE = "com.self.zai.action.STOP_SERVICE"
        const val EXTRA_STATUS = "extra_status"

        private fun smallIconRes(): Int =
            HostResourceIds.zaiNotificationIconRes.takeIf { it != 0 }
                ?: android.R.drawable.ic_dialog_info

        fun startOrUpdate(context: Context, status: String) {
            HostComponentBridge.getOrNull()?.startOrUpdateZaiAgentService(context, status)
        }

        fun stop(context: Context) {
            val intent = HostComponentBridge.getOrNull()?.zaiAgentServiceIntent(context, ACTION_STOP_SERVICE) ?: return
            context.stopService(intent)
        }

        fun postTaskFinishedFallback(context: Context, summary: String) {
            runCatching {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                val doneChannel = NotificationChannel(
                    DONE_CHANNEL_ID,
                    "Zai 任务完成提醒",
                    NotificationManager.IMPORTANCE_HIGH,
                )
                nm.createNotificationChannel(doneChannel)
                val openPending = PendingIntent.getActivity(
                    context,
                    2,
                    Intent().apply {
                        setClassName(context.packageName, ZaiComponentNames.MAIN_ACTIVITY)
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP or
                            Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                val notif = NotificationCompat.Builder(context, DONE_CHANNEL_ID)
                    .setSmallIcon(smallIconRes())
                    .setContentTitle("Zai 已完成手机操控")
                    .setContentText(summary.ifBlank { "点击返回查看结果" })
                    .setAutoCancel(true)
                    .setContentIntent(openPending)
                    .build()
                nm.notify(DONE_NOTIF_ID, notif)
            }
        }
    }
}
