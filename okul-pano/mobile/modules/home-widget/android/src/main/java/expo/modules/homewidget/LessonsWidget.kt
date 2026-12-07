package expo.modules.homewidget

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone

/*
 * Bugünkü derslerim: uygulama önümüzdeki 7 günün derslerini verir, widget sunucuya gitmeden çalışır.
 * Android widget'ı dakikada bir yenilemez; bu yüzden bir sonraki ders başı ya da bitişi için alarm kurulur.
 * Saat içeren metinlerde ek kullanılmaz ("Bitiş 11:00"), böylece "11:00'de / 11:00'da" yanlışı olmaz.
 */
class LessonsWidget : AppWidgetProvider() {
  override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) = render(c, m, ids)

  override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, options: Bundle) = render(c, m, intArrayOf(id))

  override fun onReceive(c: Context, intent: Intent) {
    if (intent.action == ACTION_TICK || intent.action == Intent.ACTION_TIME_CHANGED || intent.action == Intent.ACTION_TIMEZONE_CHANGED || intent.action == Intent.ACTION_DATE_CHANGED) {
      update(c)
      return
    }
    super.onReceive(c, intent)
  }

  override fun onDisabled(c: Context) {
    (c.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(tick(c))
  }

  private class Lesson(val no: Int, val start: Int, val end: Int, val startText: String, val endText: String, val title: String, val cover: Boolean)
  private class Day(val date: String, val holiday: Boolean, val lessons: List<Lesson>, val duty: String?)
  private class Row(val left: String, val right: String, val warn: Boolean)

  companion object {
    const val ACTION_TICK = "expo.modules.homewidget.LESSONS_TICK"
    private val DAYS = arrayOf("Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi")

    fun update(c: Context) {
      val m = AppWidgetManager.getInstance(c)
      val ids = m.getAppWidgetIds(ComponentName(c, LessonsWidget::class.java))
      if (ids.isNotEmpty()) LessonsWidget().render(c, m, ids)
    }

    private fun tick(c: Context): PendingIntent {
      val intent = Intent(c, LessonsWidget::class.java).setAction(ACTION_TICK).setPackage(c.packageName)
      return PendingIntent.getBroadcast(c, 7201, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun minutes(hm: String): Int {
      val p = hm.split(":")
      return (p.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (p.getOrNull(1)?.toIntOrNull() ?: 0)
    }
  }

  fun render(c: Context, m: AppWidgetManager, ids: IntArray) {
    val json = WidgetStore.lessons(c)
    val data = try { if (json == null) null else JSONObject(json) } catch (_: Exception) { null }
    val tz = TimeZone.getTimeZone(data?.optString("tz")?.ifEmpty { null } ?: "Europe/Istanbul")
    val now = Calendar.getInstance(tz)
    val today = date(now)
    val nowMin = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE)
    val days = parse(data?.optJSONArray("days")).filter { it.date >= today }.sortedBy { it.date }

    for (id in ids) {
      val v = RemoteViews(c.packageName, R.layout.wg_lessons)
      v.setOnClickPendingIntent(R.id.root, WidgetStore.open(c, "/programim", 7102))
      val maxRows = rowsFor(m.getAppWidgetOptions(id))
      fill(c, v, days, today, nowMin, now, maxRows)
      m.updateAppWidget(id, v)
    }
    schedule(c, days.firstOrNull { it.date == today }, nowMin, now)
  }

  /** Widget yüksekliğine göre alt satır sayısı (küçük boyutta yalnızca şu anki ders) */
  private fun rowsFor(o: Bundle): Int {
    val h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
    if (h <= 0) return 2
    return ((h - 126) / 22).coerceIn(0, 3)
  }

  private fun fill(c: Context, v: RemoteViews, days: List<Day>, today: String, nowMin: Int, now: Calendar, maxRows: Int) {
    val rows = mutableListOf<Row>()
    v.setViewVisibility(R.id.live, View.GONE)
    v.setTextColor(R.id.kicker, c.getColor(R.color.wg_muted))
    if (days.isEmpty()) {
      v.setTextViewText(R.id.kicker, "Bugünkü derslerim")
      v.setTextViewText(R.id.`when`, "")
      v.setTextViewText(R.id.title, "Uygulamayı bir kez açın")
      v.setTextViewText(R.id.sub, "Ders programınız buraya gelir.")
      showRows(c, v, rows, 0)
      return
    }
    val day = days.firstOrNull { it.date == today }
    val lessons = if (day == null || day.holiday) emptyList() else day.lessons.sortedBy { it.start }
    val current = lessons.firstOrNull { it.start <= nowMin && nowMin < it.end }
    val next = lessons.firstOrNull { it.start > nowMin }
    val duty = day?.duty?.takeIf { !day.holiday && it.isNotBlank() && (lessons.isEmpty() || nowMin < lessons.last().end) }

    when {
      current != null -> {
        v.setViewVisibility(R.id.live, View.VISIBLE)
        v.setTextColor(R.id.kicker, c.getColor(R.color.wg_brand))
        v.setTextViewText(R.id.kicker, "Şu an · ${current.no}. ders")
        v.setTextViewText(R.id.`when`, "${current.startText} – ${current.endText}")
        v.setTextViewText(R.id.title, current.title)
        v.setTextViewText(R.id.sub, if (current.cover) "Ders doldurma · Bitiş ${current.endText}" else "Bitiş ${current.endText}")
        lessons.filter { it.start >= current.end }.forEach { rows.add(lessonRow(it)) }
      }
      next != null -> {
        v.setTextViewText(R.id.kicker, "Sıradaki · ${next.no}. ders")
        v.setTextViewText(R.id.`when`, "${next.startText} – ${next.endText}")
        v.setTextViewText(R.id.title, next.title)
        v.setTextViewText(R.id.sub, if (next.cover) "Ders doldurma · Başlangıç ${next.startText}" else "Başlangıç ${next.startText}")
        lessons.filter { it.start > next.start }.forEach { rows.add(lessonRow(it)) }
      }
      else -> {
        v.setTextViewText(R.id.kicker, "Bugün")
        v.setTextViewText(R.id.`when`, "")
        v.setTextViewText(
          R.id.title,
          when {
            day?.holiday == true -> "Bugün tatil"
            lessons.isNotEmpty() -> "Dersleriniz bitti"
            else -> "Bugün dersiniz yok"
          },
        )
        val later = days.firstOrNull { it.date > today && !it.holiday && it.lessons.isNotEmpty() }
        if (later != null) {
          val first = later.lessons.minByOrNull { it.start }!!
          v.setTextViewText(R.id.sub, "${dayWord(later.date, now)} ilk ders: ${first.no}. ders, ${first.startText}")
          rows.add(Row(first.title, first.startText, false))
        } else {
          v.setTextViewText(R.id.sub, "Önümüzdeki günlerde dersiniz görünmüyor.")
        }
      }
    }
    if (duty != null) rows.add(0, Row("Nöbet: $duty", "Bugün", true))
    showRows(c, v, rows, maxRows)
  }

  private fun lessonRow(l: Lesson) = Row("${l.no}. ders · ${l.title}", l.startText, false)

  private fun showRows(c: Context, v: RemoteViews, rows: List<Row>, maxRows: Int) {
    val ids = arrayOf(Triple(R.id.row1, R.id.row1_l, R.id.row1_r), Triple(R.id.row2, R.id.row2_l, R.id.row2_r), Triple(R.id.row3, R.id.row3_l, R.id.row3_r))
    ids.forEachIndexed { i, (row, l, r) ->
      val item = rows.getOrNull(i)
      if (item == null || i >= maxRows) {
        v.setViewVisibility(row, View.GONE)
      } else {
        v.setViewVisibility(row, View.VISIBLE)
        v.setTextViewText(l, item.left)
        v.setTextViewText(r, item.right)
        v.setTextColor(l, c.getColor(if (item.warn) R.color.wg_warn else R.color.wg_ink))
      }
    }
  }

  /** Bir sonraki ders başı ya da bitişinde (yoksa gece yarısı) yeniden çizilir */
  private fun schedule(c: Context, day: Day?, nowMin: Int, now: Calendar) {
    val boundaries = day?.takeIf { !it.holiday }?.lessons?.flatMap { listOf(it.start, it.end) }?.filter { it > nowMin }?.sorted()
    val at = (now.clone() as Calendar).apply {
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      val b = boundaries?.firstOrNull()
      if (b != null) {
        set(Calendar.HOUR_OF_DAY, b / 60)
        set(Calendar.MINUTE, b % 60)
      } else {
        add(Calendar.DAY_OF_MONTH, 1)
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 1)
      }
    }.timeInMillis
    val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pi = tick(c)
    try {
      val exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
      // Telefon uyanık değilken çizmeye gerek yok (RTC): ekran açılınca bekleyen yenileme hemen çalışır
      if (exact) am.setExact(AlarmManager.RTC, at, pi) else am.setWindow(AlarmManager.RTC, at, 60_000L, pi)
    } catch (_: SecurityException) {
      am.setWindow(AlarmManager.RTC, at, 60_000L, pi)
    }
  }

  private fun parse(arr: JSONArray?): List<Day> {
    if (arr == null) return emptyList()
    return (0 until arr.length()).mapNotNull { i ->
      val d = arr.optJSONObject(i) ?: return@mapNotNull null
      val ls = d.optJSONArray("lessons") ?: JSONArray()
      Day(
        d.optString("date"),
        d.optBoolean("holiday"),
        (0 until ls.length()).mapNotNull { j ->
          val l = ls.optJSONObject(j) ?: return@mapNotNull null
          val s = l.optString("start")
          val e = l.optString("end")
          if (s.isEmpty() || e.isEmpty()) null else Lesson(l.optInt("no"), minutes(s), minutes(e), s, e, l.optString("title"), l.optBoolean("cover"))
        },
        if (d.isNull("duty")) null else d.optString("duty"),
      )
    }
  }

  private fun date(cal: Calendar) = String.format(java.util.Locale.ROOT, "%04d-%02d-%02d", cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH))

  private fun dayWord(d: String, now: Calendar): String {
    val tomorrow = (now.clone() as Calendar).apply { add(Calendar.DAY_OF_MONTH, 1) }
    if (d == date(tomorrow)) return "Yarın"
    val p = d.split("-").map { it.toIntOrNull() ?: 1 }
    val cal = Calendar.getInstance(now.timeZone).apply { set(p[0], p[1] - 1, p[2]) }
    return DAYS[cal.get(Calendar.DAY_OF_WEEK) - 1]
  }
}
