package expo.modules.dutyalarm

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class AlarmItem : Record {
  @Field var id: String = ""
  @Field var at: Double = 0.0
  @Field var headline: String = ""
  @Field var place: String = ""
  @Field var note: String = ""
  @Field var until: Double = 0.0
  @Field var footer: String = ""
}

/** Tam ekran alarm (yalnızca Android): nöbet sabahı ve kişinin kurduğu alarmlar; uygulama gelecek alarmları verir */
class DutyAlarmModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React bağlamı yok" }

  override fun definition() = ModuleDefinition {
    Name("DutyAlarm")

    Function("schedule") { items: List<AlarmItem> ->
      val c = context
      // Ertelenmiş ve şu an çalan alarmlar korunur; gerisi yeni listeyle değişir
      val keep = AlarmStore.all(c).filter { it.id.contains('~') && it.at > System.currentTimeMillis() }
      AlarmStore.save(c, items.map { Alarm(it.id, it.at.toLong(), it.headline, it.place, it.note, it.until.toLong(), it.footer) } + keep)
      AlarmScheduler.scheduleAll(c)
      true
    }

    Function("canExact") { AlarmScheduler.canExact(context) }

    // JS bu işlev varsa yerel saat çarkını kullanır (eski uygulama sürümünde yok)
    Function("hasTimeWheel") { true }

    View(TimeWheelView::class) {
      Events("onTimeChange")
      Prop("hour") { view: TimeWheelView, h: Int -> view.setTime(h, view.currentMinute()) }
      Prop("minute") { view: TimeWheelView, m: Int -> view.setTime(view.currentHour(), m) }
      Prop("color") { view: TimeWheelView, c: String? -> view.setColor(c) }
    }

    Function("canFullScreen") {
      if (Build.VERSION.SDK_INT >= 34) (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).canUseFullScreenIntent() else true
    }

    Function("openExactSettings") {
      if (Build.VERSION.SDK_INT >= 31) open(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}")))
      Unit
    }

    Function("openFullScreenSettings") {
      if (Build.VERSION.SDK_INT >= 34) open(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${context.packageName}")))
      Unit
    }
  }

  private fun open(intent: Intent) {
    try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
      try {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {
      }
    }
  }
}
