package com.self.phonetodo.reminder

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.telecom.TelecomManager
import com.self.phonetodo.domain.MealRequest
import com.self.phonetodo.model.PhoneTodoComponentNames
import java.util.UUID

/** Only content taps carry a private, single-use receipt. Broadcast actions never enter this path. */
internal object ReminderEntry {
    private const val RECEIPT = "toolbox.reminder.receipt"
    const val SLOT = "toolbox.meal.slot"
    const val PREVIEWED = "toolbox.meal.previewed"
    private fun receipts(context: Context) = context.getSharedPreferences("reminder-entries", Context.MODE_PRIVATE)

    @Synchronized
    fun issue(context: Context, intent: Intent, id: Int): Intent {
        val prefs = receipts(context)
        val editor = prefs.edit()
        val cutoff = System.currentTimeMillis() - 30L * 86_400_000
        prefs.all.forEach { (key, value) ->
            if (key.startsWith("$id/") || (value as? Long ?: 0L) < cutoff) editor.remove(key)
        }
        val key = "$id/" + UUID.randomUUID()
        editor.putLong(key, System.currentTimeMillis()).apply()
        return intent.putExtra(RECEIPT, key)
    }

    @Synchronized
    fun consume(context: Context, intent: Intent): Boolean {
        val key = intent.getStringExtra(RECEIPT) ?: return false
        intent.removeExtra(RECEIPT)
        val prefs = receipts(context)
        return prefs.contains(key) && prefs.edit().remove(key).commit()
    }

    fun capture(context: Context, request: MealRequest, previewed: Boolean) = Intent().apply {
        setClassName(context.packageName, PhoneTodoComponentNames.MAIN_ACTIVITY)
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        putExtra("toolbox_plugin", "todo")
        putExtra(PhoneTodoComponentNames.EXTRA_OPEN_TAB, "meals")
        putExtra(PhoneTodoComponentNames.EXTRA_MEAL_CAPTURE_TYPE, request.slot.type.key)
        putExtra(SLOT, request.slot.key)
        putExtra(PREVIEWED, previewed)
    }
}

internal object Interruptions {
    @Volatile var callWindow = false
    fun inCall(context: Context): Boolean {
        if (callWindow) return true
        if (runCatching { context.getSystemService(AudioManager::class.java).mode != AudioManager.MODE_NORMAL }
                .getOrDefault(true)) return true
        if (context.checkSelfPermission(android.Manifest.permission.READ_PHONE_STATE) !=
            android.content.pm.PackageManager.PERMISSION_GRANTED) return false
        return runCatching { context.getSystemService(TelecomManager::class.java).isInCall }.getOrDefault(true)
    }
}
