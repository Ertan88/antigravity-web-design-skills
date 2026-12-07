package expo.modules.homewidget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Calendar

/*
 * Okul durumu (müdür ve müdür yardımcısı): yalnızca sayılar. Sistem en sık 30 dakikada bir yeniler; uygulama
 * açıldığında da yenilenir. Oturum anahtarı değil, yalnızca bu özeti okuyabilen ayrı bir anahtar kullanılır.
 */
class StatusWidget : AppWidgetProvider() {
  override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
    val pending = goAsync()
    refresh(c, m, ids) { pending.finish() }
  }

  override fun onDisabled(c: Context) {
    // Widget kaldırıldı: anahtar sunucuda kalır ama kullanılmaz; uygulama açıldığında bırakılır
  }

  companion object {
    fun update(c: Context) {
      val m = AppWidgetManager.getInstance(c)
      val ids = m.getAppWidgetIds(ComponentName(c, StatusWidget::class.java))
      if (ids.isNotEmpty()) StatusWidget().refresh(c, m, ids) {}
    }

    fun hasWidgets(c: Context) = AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, StatusWidget::class.java)).isNotEmpty()

    private fun fetch(c: Context, base: String, token: String) {
      var conn: HttpURLConnection? = null
      try {
        conn = (URL("${base.trimEnd('/')}/api/widget/summary").openConnection() as HttpURLConnection).apply {
          connectTimeout = 8000
          readTimeout = 8000
          setRequestProperty("x-widget-token", token)
          setRequestProperty("Accept", "application/json")
        }
        when (conn.responseCode) {
          200 -> WidgetStore.setStatus(c, conn.inputStream.bufferedReader().use { it.readText() }, System.currentTimeMillis())
          401, 403 -> WidgetStore.setAccess(c, base, null)
        }
      } catch (_: Exception) {
        // Bağlantı yok: son okunan sayılar "Son güncelleme" saatiyle gösterilmeye devam eder
      } finally {
        conn?.disconnect()
      }
    }
  }

  /** Önce son okunan sayılar çizilir, sonra arka planda sunucudan okunup yeniden çizilir */
  fun refresh(c: Context, m: AppWidgetManager, ids: IntArray, done: () -> Unit) {
    draw(c, m, ids)
    val base = WidgetStore.apiBase(c)
    val token = WidgetStore.token(c)
    if (base == null || token == null) return done()
    Thread {
      try {
        fetch(c, base, token)
        draw(c, m, ids)
      } finally {
        done()
      }
    }.start()
  }

  private fun draw(c: Context, m: AppWidgetManager, ids: IntArray) {
    for (id in ids) {
      val v = RemoteViews(c.packageName, R.layout.wg_status)
      v.setOnClickPendingIntent(R.id.root, WidgetStore.open(c, "/", 7103))
      fill(c, v)
      m.updateAppWidget(id, v)
    }
  }

  private fun fill(c: Context, v: RemoteViews) {
    val token = WidgetStore.token(c)
    val raw = WidgetStore.status(c)
    val s = try { if (raw == null) null else JSONObject(raw) } catch (_: Exception) { null }
    if (token == null || s == null) {
      v.setTextViewText(R.id.`when`, "Okul durumu")
      v.setViewVisibility(R.id.alert, View.GONE)
      v.setViewVisibility(R.id.cells, View.GONE)
      v.setViewVisibility(R.id.message, View.VISIBLE)
      v.setTextViewText(R.id.message, if (token == null) "Okul müdürü ya da müdür yardımcısı hesabıyla uygulamayı açın." else "Okul durumu yükleniyor…")
      v.setTextViewText(R.id.updated, "")
      return
    }
    v.setTextViewText(R.id.`when`, s.optString("dayWord").let { if (it.isEmpty()) "Okul durumu" else "Okul durumu · $it" })
    v.setViewVisibility(R.id.alert, if (s.optBoolean("emergency")) View.VISIBLE else View.GONE)
    v.setTextViewText(R.id.alert, "Acil durum ilan edildi")
    if (s.optBoolean("holiday")) {
      v.setViewVisibility(R.id.cells, View.GONE)
      v.setViewVisibility(R.id.message, View.VISIBLE)
      v.setTextViewText(R.id.message, "${s.optString("dayWord")} tatil.")
    } else {
      v.setViewVisibility(R.id.message, View.GONE)
      v.setViewVisibility(R.id.cells, View.VISIBLE)
      cell(c, v, R.id.n_absent, s.optInt("absent"))
      cell(c, v, R.id.n_lessons, s.optInt("openLessons"))
      cell(c, v, R.id.n_duties, s.optInt("openDuties"))
      cell(c, v, R.id.n_screens, s.optInt("screensOffline"))
    }
    val at = Calendar.getInstance().apply { timeInMillis = WidgetStore.statusAt(c) }
    val hm = String.format(java.util.Locale.ROOT, "%02d:%02d", at.get(Calendar.HOUR_OF_DAY), at.get(Calendar.MINUTE))
    val old = System.currentTimeMillis() - WidgetStore.statusAt(c) > 45 * 60_000L
    v.setTextViewText(R.id.updated, if (old) "Son güncelleme: $hm (bağlantı bekleniyor)" else "Güncelleme: $hm")
  }

  private fun cell(c: Context, v: RemoteViews, id: Int, n: Int) {
    v.setTextViewText(id, n.toString())
    v.setTextColor(id, c.getColor(if (n > 0) R.color.wg_warn else R.color.wg_ink))
  }
}
