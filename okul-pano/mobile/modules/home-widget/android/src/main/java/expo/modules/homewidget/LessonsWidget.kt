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
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/*
 * Bugünkü derslerim (tasarım A · Günün çizelgesi). Veri iki yoldan gelir: uygulama açıkken hemen verir; widget da
 * yarım saatte bir (ve gün değişince) kendi anahtarıyla sunucudan okur. Böylece program ya da zil değişince uygulama
 * açılmasa da widget güncellenir.
 * Kalan süre telefonun saatiyle akar (Chronometer); ders başı ve bitişinde, ders sürerken birkaç dakikada bir yeniden
 * çizilir. Saat içeren metinlerde ek kullanılmaz ("Bitişe 12:30"), böylece "11:00'de / 11:00'da" yanlışı olmaz.
 */
class LessonsWidget : AppWidgetProvider() {
  override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
    val pending = goAsync()
    refresh(c, m, ids, force = true) { pending.finish() }
  }

  override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, options: Bundle) = render(c, m, intArrayOf(id))

  override fun onReceive(c: Context, intent: Intent) {
    if (intent.action == ACTION_TICK || intent.action == Intent.ACTION_TIME_CHANGED || intent.action == Intent.ACTION_TIMEZONE_CHANGED || intent.action == Intent.ACTION_DATE_CHANGED) {
      val m = AppWidgetManager.getInstance(c)
      val ids = m.getAppWidgetIds(ComponentName(c, LessonsWidget::class.java))
      if (ids.isEmpty()) return
      val pending = goAsync()
      refresh(c, m, ids, force = intent.action == Intent.ACTION_DATE_CHANGED) { pending.finish() }
      return
    }
    super.onReceive(c, intent)
  }

  override fun onDisabled(c: Context) {
    (c.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(tick(c))
  }

  private class Lesson(val no: Int, val noEnd: Int, val start: Int, val end: Int, val startText: String, val endText: String, val title: String, val cover: Boolean) {
    val label get() = if (noEnd > no) "$no–$noEnd. ders" else "$no. ders"
  }
  private class Day(val date: String, val holiday: Boolean, val lessons: List<Lesson>, val duty: String?)
  private class Row(val time: String, val title: String, val no: String, val state: Int)

  companion object {
    const val ACTION_TICK = "expo.modules.homewidget.LESSONS_TICK"
    private val DAYS = arrayOf("Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi")
    private val MONTHS = arrayOf("Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık")
    private const val PAST = 0
    private const val NOW = 1
    private const val LATER = 2
    /** Ders sürerken ilerleme çubuğu bu aralıkla yeniden çizilir */
    private const val STEP_MIN = 5
    /** Bu süreden eski veri, saat başı yenilemede sunucudan yeniden okunur */
    private const val FRESH_MS = 25 * 60_000L
    private val ROWS = arrayOf(
      intArrayOf(R.id.line1, R.id.row1, R.id.row1_h, R.id.row1_t, R.id.row1_n),
      intArrayOf(R.id.line2, R.id.row2, R.id.row2_h, R.id.row2_t, R.id.row2_n),
      intArrayOf(R.id.line3, R.id.row3, R.id.row3_h, R.id.row3_t, R.id.row3_n),
      intArrayOf(R.id.line4, R.id.row4, R.id.row4_h, R.id.row4_t, R.id.row4_n),
      intArrayOf(R.id.line5, R.id.row5, R.id.row5_h, R.id.row5_t, R.id.row5_n),
      intArrayOf(R.id.line6, R.id.row6, R.id.row6_h, R.id.row6_t, R.id.row6_n),
      intArrayOf(R.id.line7, R.id.row7, R.id.row7_h, R.id.row7_t, R.id.row7_n),
      intArrayOf(R.id.line8, R.id.row8, R.id.row8_h, R.id.row8_t, R.id.row8_n),
    )

    fun update(c: Context) {
      val m = AppWidgetManager.getInstance(c)
      val ids = m.getAppWidgetIds(ComponentName(c, LessonsWidget::class.java))
      if (ids.isNotEmpty()) LessonsWidget().render(c, m, ids)
    }

    fun hasWidgets(c: Context) = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, LessonsWidget::class.java)).isNotEmpty()

    private fun tick(c: Context): PendingIntent {
      val intent = Intent(c, LessonsWidget::class.java).setAction(ACTION_TICK).setPackage(c.packageName)
      return PendingIntent.getBroadcast(c, 7201, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun minutes(hm: String): Int {
      val p = hm.split(":")
      return (p.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (p.getOrNull(1)?.toIntOrNull() ?: 0)
    }

    /** Sunucudan dersleri okur; anahtar geçersizse (okuldan çıkarıldı, oturum kapandı) bırakılır */
    private fun fetch(c: Context, base: String, token: String) {
      var conn: HttpURLConnection? = null
      try {
        conn = (URL("${base.trimEnd('/')}/api/widget/lessons").openConnection() as HttpURLConnection).apply {
          connectTimeout = 8000
          readTimeout = 8000
          setRequestProperty("x-widget-token", token)
          setRequestProperty("Accept", "application/json")
        }
        when (conn.responseCode) {
          200 -> {
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            if (JSONObject(body).has("days")) WidgetStore.setLessons(c, body)
          }
          401, 403 -> WidgetStore.setLessonsAccess(c, base, null)
        }
      } catch (_: Exception) {
        // Bağlantı yok: son okunan çizelge gösterilmeye devam eder
      } finally {
        conn?.disconnect()
      }
    }
  }

  /** Önce eldeki çizelge çizilir; anahtar varsa ve veri eskiyse arka planda sunucudan okunup yeniden çizilir */
  fun refresh(c: Context, m: AppWidgetManager, ids: IntArray, force: Boolean, done: () -> Unit) {
    render(c, m, ids)
    val base = WidgetStore.lessonsBase(c)
    val token = WidgetStore.lessonsToken(c)
    val old = System.currentTimeMillis() - WidgetStore.lessonsAt(c) > FRESH_MS
    if (base == null || token == null || !(force || old)) return done()
    Thread {
      try {
        fetch(c, base, token)
        render(c, m, ids)
      } finally {
        done()
      }
    }.start()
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
      fill(c, v, days, today, nowMin, now, m.getAppWidgetOptions(id))
      m.updateAppWidget(id, v)
    }
    schedule(c, days.firstOrNull { it.date == today }, nowMin, now)
  }

  private fun fill(c: Context, v: RemoteViews, days: List<Day>, today: String, nowMin: Int, now: Calendar, o: Bundle) {
    v.setTextViewText(R.id.date, "${DAYS[now.get(Calendar.DAY_OF_WEEK) - 1]}, ${now.get(Calendar.DAY_OF_MONTH)} ${MONTHS[now.get(Calendar.MONTH)]}")
    v.setViewVisibility(R.id.live, View.GONE)
    v.setViewVisibility(R.id.bar, View.GONE)
    v.setViewVisibility(R.id.count, View.GONE)
    v.setViewVisibility(R.id.duty, View.GONE)
    v.setTextViewText(R.id.`when`, "")
    v.setTextViewText(R.id.sub, "")
    val height = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
    // Küçük boyutta yalnızca ders kartı (üst satır da kalkar)
    val compact = height in 1..169
    v.setViewVisibility(R.id.head, if (compact) View.GONE else View.VISIBLE)

    if (days.isEmpty()) {
      v.setTextViewText(R.id.kicker, "Bugünkü derslerim")
      v.setTextViewText(R.id.title, "Uygulamayı bir kez açın")
      v.setTextViewText(R.id.sub, "Ders programınız buraya gelir.")
      showRows(c, v, emptyList(), 0)
      return
    }
    val day = days.firstOrNull { it.date == today }
    val lessons = if (day == null || day.holiday) emptyList() else day.lessons.sortedBy { it.start }
    val current = lessons.firstOrNull { it.start <= nowMin && nowMin < it.end }
    val next = lessons.firstOrNull { it.start > nowMin }
    var list: List<Lesson> = lessons
    var listDay = true

    when {
      current != null -> {
        v.setViewVisibility(R.id.live, View.VISIBLE)
        v.setTextViewText(R.id.kicker, "Şu an · ${current.label}")
        v.setTextViewText(R.id.`when`, "${current.startText} – ${current.endText}")
        v.setTextViewText(R.id.title, if (current.cover) "${current.title} (görev)" else current.title)
        v.setViewVisibility(R.id.bar, View.VISIBLE)
        val total = (current.end - current.start).coerceAtLeast(1)
        v.setProgressBar(R.id.bar, 1000, ((nowMin - current.start) * 1000 / total).coerceIn(0, 1000), false)
        countdown(v, now, current.end, "Bitişe %s")
        v.setTextViewText(R.id.sub, after(current, next))
      }
      next != null -> {
        v.setTextViewText(R.id.kicker, "Sıradaki · ${next.label}")
        v.setTextViewText(R.id.`when`, "${next.startText} – ${next.endText}")
        v.setTextViewText(R.id.title, if (next.cover) "${next.title} (görev)" else next.title)
        countdown(v, now, next.start, "Başlamasına %s")
        val after = lessons.firstOrNull { it.start >= next.end }
        v.setTextViewText(R.id.sub, if (after == null) "Günün son dersi" else "Sonra: ${after.startText}")
      }
      else -> {
        v.setTextViewText(R.id.kicker, "Bugün")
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
          v.setTextViewText(R.id.sub, "${dayWord(later.date, now)} ilk ders: ${first.startText}")
          list = later.lessons.sortedBy { it.start }
          listDay = false
        } else {
          v.setTextViewText(R.id.sub, "Önümüzdeki günlerde dersiniz görünmüyor.")
          list = emptyList()
        }
      }
    }

    val duty = day?.duty?.takeIf { !day.holiday && it.isNotBlank() && (lessons.isEmpty() || nowMin < lessons.last().end) }
    if (duty != null && !compact) {
      v.setViewVisibility(R.id.duty, View.VISIBLE)
      v.setTextViewText(R.id.duty_t, "Nöbet: $duty")
      v.setTextViewText(R.id.duty_r, "Bugün")
    }

    // Satır sayısı yüksekliğe göre: üst satır ve ders kartı ~150dp, her satır ~29dp, nöbet ~42dp
    val maxRows = when {
      compact -> 0
      height <= 0 -> 3
      else -> ((height - 158 - (if (duty != null) 42 else 0)) / 29).coerceIn(0, ROWS.size)
    }
    val rows = list.map { l ->
      val state = if (!listDay) LATER else if (l.end <= nowMin) PAST else if (l === current) NOW else LATER
      Row(l.startText, if (l.cover) "${l.title} (görev)" else l.title, l.label, state)
    }
    // Yer yetmezse önce geçen dersler düşer
    val shown = if (rows.size <= maxRows) rows else rows.drop((rows.size - maxRows).coerceAtMost(rows.count { it.state == PAST })).take(maxRows)
    showRows(c, v, shown, maxRows)
  }

  /** Şu anki dersten sonra: aradaki boş ders ya da sıradaki dersin saati */
  private fun after(current: Lesson, next: Lesson?): String = when {
    next == null -> "Günün son dersi"
    next.no > current.noEnd + 1 -> "Sonra: ${current.noEnd + 1}. ders boş"
    else -> "Sonra: ${next.startText}"
  }

  /** Kalan süre telefonun saatiyle akar; hedef dakika bölgenin saatine göre */
  private fun countdown(v: RemoteViews, now: Calendar, targetMin: Int, format: String) {
    if (Build.VERSION.SDK_INT < 24) return
    val target = (now.clone() as Calendar).apply {
      set(Calendar.HOUR_OF_DAY, targetMin / 60)
      set(Calendar.MINUTE, targetMin % 60)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
    }.timeInMillis
    val base = SystemClock.elapsedRealtime() + (target - System.currentTimeMillis())
    v.setViewVisibility(R.id.count, View.VISIBLE)
    v.setChronometer(R.id.count, base, format, true)
    v.setChronometerCountDown(R.id.count, true)
  }

  private fun showRows(c: Context, v: RemoteViews, rows: List<Row>, maxRows: Int) {
    v.setViewVisibility(R.id.list, if (rows.isEmpty() || maxRows == 0) View.GONE else View.VISIBLE)
    ROWS.forEachIndexed { i, ids ->
      val (line, row, h, t, n) = ids
      val item = rows.getOrNull(i)
      if (item == null || i >= maxRows) {
        v.setViewVisibility(line, View.GONE)
        v.setViewVisibility(row, View.GONE)
        return@forEachIndexed
      }
      v.setViewVisibility(line, if (i == 0) View.GONE else View.VISIBLE)
      v.setViewVisibility(row, View.VISIBLE)
      v.setTextViewText(h, item.time)
      v.setTextViewText(t, item.title)
      v.setTextViewText(n, item.no)
      // Geçen dersler soluk (yazı rengi saydamlaştırılır), şu anki yeşil
      val fade = { col: Int -> if (item.state == PAST) (col and 0x00FFFFFF) or (0x73 shl 24) else col }
      val color = fade(c.getColor(if (item.state == NOW) R.color.wg_live else R.color.wg_ink))
      v.setTextColor(h, color)
      v.setTextColor(t, color)
      v.setTextColor(n, fade(c.getColor(R.color.wg_muted)))
    }
  }

  /** Bir sonraki ders başı ya da bitişinde, ders sürerken birkaç dakikada bir (yoksa gece yarısı) yeniden çizilir */
  private fun schedule(c: Context, day: Day?, nowMin: Int, now: Calendar) {
    val lessons = day?.takeIf { !it.holiday }?.lessons.orEmpty()
    val boundary = lessons.flatMap { listOf(it.start, it.end) }.filter { it > nowMin }.minOrNull()
    val inLesson = lessons.any { it.start <= nowMin && nowMin < it.end }
    val nextMin = when {
      boundary == null -> null
      inLesson -> minOf(boundary, nowMin + STEP_MIN)
      else -> boundary
    }
    val at = (now.clone() as Calendar).apply {
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
      if (nextMin != null) {
        set(Calendar.HOUR_OF_DAY, nextMin / 60)
        set(Calendar.MINUTE, nextMin % 60)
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
          val no = l.optInt("no")
          if (s.isEmpty() || e.isEmpty()) null else Lesson(no, l.optInt("noEnd", no), minutes(s), minutes(e), s, e, l.optString("title"), l.optBoolean("cover"))
        },
        if (d.isNull("duty")) null else d.optString("duty"),
      )
    }
  }

  private fun date(cal: Calendar) = String.format(Locale.ROOT, "%04d-%02d-%02d", cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH))

  private fun dayWord(d: String, now: Calendar): String {
    val tomorrow = (now.clone() as Calendar).apply { add(Calendar.DAY_OF_MONTH, 1) }
    if (d == date(tomorrow)) return "Yarın"
    val p = d.split("-").map { it.toIntOrNull() ?: 1 }
    val cal = Calendar.getInstance(now.timeZone).apply { set(p[0], p[1] - 1, p[2]) }
    return DAYS[cal.get(Calendar.DAY_OF_WEEK) - 1]
  }
}
