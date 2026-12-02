package expo.modules.dutyalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object AlarmScheduler {
  const val ACTION_FIRE = "expo.modules.dutyalarm.FIRE"
  const val ACTION_DISMISS = "expo.modules.dutyalarm.DISMISS"
  const val ACTION_SNOOZE = "expo.modules.dutyalarm.SNOOZE"
  const val ACTION_TIMEOUT = "expo.modules.dutyalarm.TIMEOUT"
  const val EXTRA_ID = "id"
  const val SNOOZE_MS = 10 * 60_000L
  const val RING_MS = 60_000L

  private fun am(c: Context) = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager

  fun canExact(c: Context): Boolean = if (Build.VERSION.SDK_INT >= 31) am(c).canScheduleExactAlarms() else true

  fun broadcast(c: Context, action: String, id: String): PendingIntent {
    val intent = Intent(c, AlarmReceiver::class.java).setAction(action).putExtra(EXTRA_ID, id).setPackage(c.packageName)
    return PendingIntent.getBroadcast(c, (action + id).hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun activity(c: Context, id: String): PendingIntent {
    val intent = Intent(c, AlarmActivity::class.java).putExtra(EXTRA_ID, id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    return PendingIntent.getActivity(c, ("ekran$id").hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  /** Saatinde çalması için sistem alarmı (izin yoksa birkaç dakika gecikebilen alarm) */
  fun set(c: Context, a: Alarm) {
    val pi = broadcast(c, ACTION_FIRE, a.id)
    try {
      if (canExact(c)) am(c).setAlarmClock(AlarmManager.AlarmClockInfo(a.at, activity(c, a.id)), pi)
      else am(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, a.at, pi)
    } catch (_: SecurityException) {
      am(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, a.at, pi)
    }
  }

  fun later(c: Context, action: String, id: String, inMs: Long) {
    val at = System.currentTimeMillis() + inMs
    val pi = broadcast(c, action, id)
    try {
      if (canExact(c)) am(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) else am(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    } catch (_: SecurityException) {
      am(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
    }
  }

  /** Saklanan bütün gelecek alarmları kurar; listede olmayan eski alarmları iptal eder */
  fun scheduleAll(c: Context) {
    val now = System.currentTimeMillis()
    val items = AlarmStore.all(c).filter { it.at > now }
    val ids = items.map { it.id }.toSet()
    AlarmStore.scheduledIds(c).filter { it !in ids }.forEach { am(c).cancel(broadcast(c, ACTION_FIRE, it)) }
    items.forEach { set(c, it) }
    AlarmStore.save(c, items)
    AlarmStore.setScheduledIds(c, ids)
  }
}
