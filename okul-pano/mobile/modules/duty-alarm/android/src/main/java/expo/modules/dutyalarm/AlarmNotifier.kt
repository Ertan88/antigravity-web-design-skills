package expo.modules.dutyalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

/** Alarm bildirimi: tam ekran açılır, alarm sesiyle (sessiz modda da, AlarmSound) 1 dakika çalar; sonra sessiz bildirim kalır */
object AlarmNotifier {
  // Sesi uygulama çalar (AlarmSound): kanal sessizdir. Eski sesli kanal silinir (kanalın ayarı sonradan değişmez).
  private const val RING_CHANNEL = "okul-yayin-alarm-2"
  private const val OLD_RING_CHANNEL = "okul-yayin-alarm"
  private const val QUIET_CHANNEL = "okul-yayin-alarm-sessiz"

  fun notificationId(id: String) = ("alarm$id").hashCode()

  private fun nm(c: Context) = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  /**
   * Bildirim türü (tasarım A2 · 1B): nöbet sabahı "Nöbet ve ders", kurulan alarmlar "Alarm" türündedir. Simge logonun
   * içinde türün işaretidir (res/drawable/bildirim_*.xml), renk ve ad @okulpano/shared pushCategories ile aynıdır.
   */
  private class Kind(val icon: String, val color: Int, val name: String)

  private fun kind(id: String) =
    if (id.startsWith("nobet-")) Kind("bildirim_nobet", 0xFF0E5E66.toInt(), "Nöbet ve ders") else Kind("bildirim_alarm", 0xFF7C3AED.toInt(), "Alarm")

  private fun icon(c: Context, k: Kind): Int {
    val res = c.resources.getIdentifier(k.icon, "drawable", c.packageName)
    if (res != 0) return res
    val fallback = c.resources.getIdentifier("notification_icon", "drawable", c.packageName)
    return if (fallback != 0) fallback else c.applicationInfo.icon
  }

  private fun channels(c: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val ring = NotificationChannel(RING_CHANNEL, "Alarm", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Nöbet sabahı ve kurduğunuz alarmlar"
      setSound(null, null)
      enableVibration(false)
      setBypassDnd(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    val quiet = NotificationChannel(QUIET_CHANNEL, "Alarm (çaldıktan sonra)", NotificationManager.IMPORTANCE_DEFAULT).apply { setSound(null, null) }
    nm(c).deleteNotificationChannel(OLD_RING_CHANNEL)
    nm(c).createNotificationChannel(ring)
    nm(c).createNotificationChannel(quiet)
  }

  fun canSnooze(a: Alarm): Boolean = a.until <= 0 || System.currentTimeMillis() + AlarmScheduler.SNOOZE_MS < a.until

  /** Çalan alarmın bildirimi (ön plan hizmetinin de bildirimi) */
  fun build(c: Context, a: Alarm): Notification {
    channels(c)
    val title = listOf(a.headline, a.place).filter { it.isNotBlank() }.joinToString(" · ")
    val k = kind(a.id)
    val b = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, RING_CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(c))
      .setSmallIcon(icon(c, k))
      .setColor(k.color)
      .setSubText(k.name)
      .setContentTitle(title)
      .setContentText(a.note)
      .setCategory(Notification.CATEGORY_ALARM)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(AlarmScheduler.activity(c, a.id))
      .setFullScreenIntent(AlarmScheduler.activity(c, a.id), true)
      .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "Kapat", AlarmScheduler.broadcast(c, AlarmScheduler.ACTION_DISMISS, a.id)).build())
    if (canSnooze(a)) b.addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?, "10 dk sonra yeniden", AlarmScheduler.broadcast(c, AlarmScheduler.ACTION_SNOOZE, a.id)).build())
    if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(AlarmScheduler.RING_MS)
    if (Build.VERSION.SDK_INT < 26) {
      @Suppress("DEPRECATION")
      b.setPriority(Notification.PRIORITY_MAX)
    }
    return b.build()
  }

  fun post(c: Context, id: String, n: Notification) = nm(c).notify(notificationId(id), n)

  fun ring(c: Context, a: Alarm) {
    // Önce ses: hizmet başlatılamasa da çalar
    AlarmSound.start(c)
    if (!AlarmService.start(c, a.id)) post(c, a.id, build(c, a))
    AlarmStore.setRinging(c, a.id, true)
    AlarmScheduler.later(c, AlarmScheduler.ACTION_TIMEOUT, a.id, AlarmScheduler.RING_MS)
    // Ekran kapalıysa alarm ekranı ayrıca doğrudan açılmaya çalışılır (bazı telefonlar tam ekran bildirimi yalnızca
    // bildirim olarak gösterir). Sistem izin vermezse sessizce geçer; tam ekran izni asıl yoldur.
    val pm = c.getSystemService(Context.POWER_SERVICE) as android.os.PowerManager
    if (!pm.isInteractive) {
      try {
        AlarmScheduler.activity(c, a.id).send()
      } catch (_: Exception) {
      }
    }
  }

  /** Susturur; quiet: kapatılmadan süre dolduysa sessiz bildirim kalır */
  fun stop(c: Context, a: Alarm?, id: String, quiet: Boolean) {
    AlarmSound.stop()
    AlarmService.stop(c)
    nm(c).cancel(notificationId(id))
    val wasRinging = AlarmStore.isRinging(c, id)
    AlarmStore.setRinging(c, id, false)
    if (!quiet) (c.getSystemService(Context.ALARM_SERVICE) as android.app.AlarmManager).cancel(AlarmScheduler.broadcast(c, AlarmScheduler.ACTION_TIMEOUT, id))
    if (!quiet || a == null || !wasRinging) return
    channels(c)
    val title = listOf(a.headline, a.place).filter { it.isNotBlank() }.joinToString(" · ")
    val k = kind(a.id)
    val b = (if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, QUIET_CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(c))
      .setSmallIcon(icon(c, k))
      .setColor(k.color)
      .setSubText(k.name)
      .setContentTitle(title)
      .setContentText(a.note)
      .setAutoCancel(true)
      .setContentIntent(c.packageManager.getLaunchIntentForPackage(c.packageName)?.let { android.app.PendingIntent.getActivity(c, 7, it, android.app.PendingIntent.FLAG_IMMUTABLE) })
    nm(c).notify(notificationId(id) + 1, b.build())
  }
}
