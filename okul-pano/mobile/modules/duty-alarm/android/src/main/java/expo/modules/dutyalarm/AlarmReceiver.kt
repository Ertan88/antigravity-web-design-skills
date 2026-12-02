package expo.modules.dutyalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Alarm zamanı, "Kapat", "10 dk sonra yeniden" ve 1 dakikalık çalma süresinin sonu */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, intent: Intent) {
    val id = intent.getStringExtra(AlarmScheduler.EXTRA_ID) ?: return
    val a = AlarmStore.find(c, id)
    when (intent.action) {
      AlarmScheduler.ACTION_FIRE -> if (a != null) AlarmNotifier.ring(c, a)
      AlarmScheduler.ACTION_DISMISS -> {
        AlarmNotifier.stop(c, a, id, quiet = false)
        AlarmActivity.close()
      }
      AlarmScheduler.ACTION_SNOOZE -> {
        AlarmNotifier.stop(c, a, id, quiet = false)
        AlarmActivity.close()
        if (a != null && AlarmNotifier.canSnooze(a)) {
          val next = a.copy(id = "${a.id}~${System.currentTimeMillis()}", at = System.currentTimeMillis() + AlarmScheduler.SNOOZE_MS)
          AlarmStore.save(c, AlarmStore.all(c) + next)
          AlarmScheduler.set(c, next)
          AlarmStore.setScheduledIds(c, AlarmStore.scheduledIds(c) + next.id)
        }
      }
      AlarmScheduler.ACTION_TIMEOUT -> {
        AlarmNotifier.stop(c, a, id, quiet = true)
        AlarmActivity.close()
      }
    }
  }
}

/** Telefon yeniden başlayınca (ve uygulama güncellenince) alarmlar yeniden kurulur */
class AlarmBootReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, intent: Intent) {
    AlarmScheduler.scheduleAll(c)
  }
}
