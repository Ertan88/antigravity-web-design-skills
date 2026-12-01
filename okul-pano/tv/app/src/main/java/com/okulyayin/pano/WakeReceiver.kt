package com.okulyayin.pano

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager

/**
 * Uyanma saati: Pano TV'yi beklemeden çıkarmayı dener (ekranı açan kısa uyanık kalma kilidi) ve panoyu öne getirir.
 * Her TV'de çalışmaz: TV beklemede Android'i tamamen uyutuyorsa alarm hiç gelmez. Sonuç MainActivity'de denetlenir.
 */
class WakeReceiver : BroadcastReceiver() {
    @SuppressLint("WakelockTimeout")
    override fun onReceive(context: Context, intent: Intent) {
        Prefs.setWokeAt(context, System.currentTimeMillis())
        try {
            val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            val lock = pm.newWakeLock(PowerManager.FULL_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.ON_AFTER_RELEASE, "okulyayin:uyan")
            lock.acquire(60_000L)
        } catch (_: Exception) {
        }
        try {
            context.startActivity(
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                    .putExtra(MainActivity.EXTRA_WAKE, true),
            )
        } catch (_: Exception) {
        }
    }
}
