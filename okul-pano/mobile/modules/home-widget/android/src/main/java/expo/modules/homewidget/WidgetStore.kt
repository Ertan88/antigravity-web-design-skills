package expo.modules.homewidget

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri

/** Widget verisi: uygulamanın verdiği ders çizelgesi, okul durumu anahtarı ve son okunan okul durumu */
object WidgetStore {
  private const val PREFS = "okulpano_widget"
  private fun p(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun lessons(c: Context): String? = p(c).getString("lessons", null)
  fun setLessons(c: Context, json: String?) = p(c).edit().putString("lessons", json).apply()

  fun apiBase(c: Context): String? = p(c).getString("apiBase", null)
  fun token(c: Context): String? = p(c).getString("token", null)
  fun setAccess(c: Context, apiBase: String?, token: String?) {
    val e = p(c).edit().putString("apiBase", apiBase).putString("token", token)
    if (token == null) e.remove("status").remove("statusAt")
    e.apply()
  }

  fun status(c: Context): String? = p(c).getString("status", null)
  fun statusAt(c: Context): Long = p(c).getLong("statusAt", 0L)
  fun setStatus(c: Context, json: String?, at: Long) = p(c).edit().putString("status", json).putLong("statusAt", at).apply()

  fun clearAll(c: Context) = p(c).edit().clear().apply()

  /** Uygulamanın bir ekranını açan dokunma (okulpano:///yol) */
  fun open(c: Context, path: String, code: Int): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("okulpano://$path"))
      .setPackage(c.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    return PendingIntent.getActivity(c, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }
}
