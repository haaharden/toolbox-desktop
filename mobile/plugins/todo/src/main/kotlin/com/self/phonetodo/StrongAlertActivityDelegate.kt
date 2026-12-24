package com.self.phonetodo

import com.self.phonetodo.reminder.*

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.PowerManager
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Alarm
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Snooze
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.PhoneTodoRuntimeHost
import com.self.phonetodo.model.ThemeMode
import com.self.phonetodo.ui.theme.HairlineStrongDark
import com.self.phonetodo.ui.theme.OnPrimaryDark
import com.self.phonetodo.ui.theme.PhoneToDoTheme
import com.self.phonetodo.ui.theme.PrimaryIvoryDark
import com.self.phonetodo.ui.theme.StudioWarningDark
import com.self.phonetodo.ui.theme.WarmGroundDark
import com.self.phonetodo.ui.theme.WarmInkDark
import com.self.phonetodo.ui.theme.WarmMutedDark
import com.self.phonetodo.ui.theme.WarmSurfaceDark
import com.self.toolbox.pluginapi.HostStrongAlertState
import com.self.toolbox.pluginapi.PluginActivityDelegate
import com.self.toolbox.pluginapi.findToolboxService

class StrongAlertActivityDelegate : PluginActivityDelegate {

    private var todoIdState by mutableStateOf("")
    private var todoTextState by mutableStateOf("")
    private var notifIdState by mutableIntStateOf(-1)
    private var isRecurringState by mutableStateOf(false)

    override fun onCreate(activity: ComponentActivity, savedInstanceState: Bundle?) {
        if (Interruptions.inCall(activity)) {
            activity.finish()
            return
        }
        activity.setShowWhenLocked(true)
        activity.setTurnScreenOn(true)
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        applyAlertIntent(activity, activity.intent)

        activity.setContent {
            val ringing by StrongAlertAudioController.ringing.collectAsState()
            LaunchedEffect(ringing, todoIdState) {
                if (ringing == null) activity.finish()
            }
            PhoneToDoTheme(themeMode = ThemeMode.DARK) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(WarmGroundDark)
                        .padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Surface(
                        shape = RoundedCornerShape(24.dp),
                        color = WarmSurfaceDark,
                        border = BorderStroke(0.5.dp, HairlineStrongDark),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(18.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(68.dp)
                                    .clip(CircleShape)
                                    .background(StudioWarningDark.copy(alpha = 0.16f)),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Alarm,
                                    contentDescription = null,
                                    tint = StudioWarningDark,
                                    modifier = Modifier.size(34.dp),
                                )
                            }

                            Text(
                                text = "闹钟强提醒",
                                style = MaterialTheme.typography.labelLarge,
                                color = StudioWarningDark,
                            )

                            Text(
                                text = todoTextState.ifBlank { "待办事项已到提醒时间" },
                                style = MaterialTheme.typography.headlineSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = WarmInkDark,
                                textAlign = TextAlign.Center,
                                maxLines = 5,
                                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                            )

                            Spacer(modifier = Modifier.height(6.dp))

                            if (!todoIdState.startsWith("test_reminder_")) Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                OutlinedButton(
                                    onClick = {
                                        val currentId = todoIdState
                                        val currentNotifId = notifIdState
                                        StrongAlertAudioController.stop(currentId)
                                        StrongAlertOverlayController.dismiss(currentId)
                                        val host = activity.findToolboxService<PhoneTodoRuntimeHost>()
                                        if (currentId.isNotBlank() && !currentId.startsWith("test_reminder_")) {
                                            host?.snoozeReminder(currentId, 10L)
                                        }
                                        if (currentNotifId > 0) {
                                            NotificationHelper.cancelReminderNotification(activity, currentNotifId)
                                        }
                                        activity.finish()
                                    },
                                    modifier = Modifier.weight(1f).heightIn(min = 50.dp),
                                    shape = RoundedCornerShape(14.dp),
                                ) {
                                    Icon(Icons.Rounded.Snooze, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Text(" 推迟 10 分钟")
                                }

                                Button(
                                    onClick = {
                                        val currentId = todoIdState
                                        val currentNotifId = notifIdState
                                        StrongAlertAudioController.stop(currentId)
                                        StrongAlertOverlayController.dismiss(currentId)
                                        val host = activity.findToolboxService<PhoneTodoRuntimeHost>()
                                        if (currentId.isNotBlank() && !currentId.startsWith("test_reminder_")) {
                                            val existing = host?.findActiveTodo(currentId)
                                            if (existing != null && !existing.done) {
                                                host.toggleTodoDone(currentId)
                                            }
                                        }
                                        if (currentNotifId > 0) {
                                            NotificationHelper.cancelReminderNotification(activity, currentNotifId)
                                        }
                                        activity.finish()
                                    },
                                    modifier = Modifier.weight(1f).heightIn(min = 50.dp),
                                    shape = RoundedCornerShape(14.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = PrimaryIvoryDark,
                                        contentColor = OnPrimaryDark,
                                    ),
                                ) {
                                    Icon(Icons.Rounded.Check, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Text(if (isRecurringState) " 完成本次" else " 已完成", fontWeight = FontWeight.SemiBold)
                                }
                            }

                            TextButton(
                                onClick = {
                                    val currentId = todoIdState
                                    val currentNotifId = notifIdState
                                    StrongAlertAudioController.stop(currentId)
                                    StrongAlertOverlayController.dismiss(currentId)
                                    if (currentNotifId > 0) {
                                        NotificationHelper.cancelReminderNotification(activity, currentNotifId)
                                    }
                                    activity.finish()
                                },
                            ) {
                                Text("关闭响铃", color = WarmMutedDark)
                            }
                        }
                    }
                }
            }
        }
    }

    override fun onNewIntent(activity: ComponentActivity, intent: Intent) {
        applyAlertIntent(activity, intent)
    }

    private fun applyAlertIntent(activity: ComponentActivity, intent: Intent) {
        todoIdState = intent.getStringExtra(ReminderIntentConstants.EXTRA_TODO_ID).orEmpty()
        todoTextState = intent.getStringExtra(ReminderIntentConstants.EXTRA_TODO_TEXT).orEmpty()
        notifIdState = intent.getIntExtra(ReminderIntentConstants.EXTRA_NOTIF_ID, -1)
        isRecurringState = intent.getBooleanExtra(ReminderIntentConstants.EXTRA_IS_RECURRING, false)
        // Only the delivery path starts audio. Rotation or a late intent must not restart a dismissed alarm.
        if (todoIdState.isBlank()) activity.finish() else StrongAlertOverlayController.dismiss(todoIdState)
    }

    override fun onResume(activity: ComponentActivity) {
        HostStrongAlertState.markVisible(todoIdState)
        if (todoIdState.isNotBlank()) {
            StrongAlertOverlayController.dismiss(todoIdState)
        }
    }

    override fun onPause(activity: ComponentActivity) {
        HostStrongAlertState.clearIfMatching(todoIdState)
    }

    override fun onKeyDown(activity: ComponentActivity, keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            StrongAlertAudioController.stop(todoIdState.takeIf { it.isNotBlank() })
            return true
        }
        return false
    }

    override fun onStop(activity: ComponentActivity) {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!activity.isChangingConfigurations && (activity.isFinishing || pm.isInteractive)) {
            StrongAlertAudioController.stop(todoIdState.takeIf { it.isNotBlank() })
        }
    }

    override fun onDestroy(activity: ComponentActivity) {
        HostStrongAlertState.clearIfMatching(todoIdState)
        if (!activity.isChangingConfigurations) {
            StrongAlertAudioController.stop(todoIdState.takeIf { it.isNotBlank() })
        }
    }
}
