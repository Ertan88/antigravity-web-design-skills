package expo.modules.dutyalarm

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Kurulan alarm (telefon yeniden başlayınca yeniden kurulsun diye saklanır) */
data class Alarm(val id: String, val at: Long, val headline: String, val place: String, val note: String, val until: Long, val footer: String = "") {
  fun toJson(): JSONObject = JSONObject().put("id", id).put("at", at).put("headline", headline).put("place", place).put("note", note).put("until", until).put("footer", footer)

  companion object {
    fun fromJson(o: JSONObject) = Alarm(o.getString("id"), o.getLong("at"), o.optString("headline"), o.optString("place"), o.optString("note"), o.optLong("until"), o.optString("footer"))
  }
}

object AlarmStore {
  private fun sp(c: Context) = c.getSharedPreferences("okulpano_nobet_alarm", Context.MODE_PRIVATE)

  fun all(c: Context): List<Alarm> = try {
    val a = JSONArray(sp(c).getString("items", "[]"))
    (0 until a.length()).map { Alarm.fromJson(a.getJSONObject(it)) }
  } catch (_: Exception) {
    emptyList()
  }

  fun save(c: Context, items: List<Alarm>) {
    val a = JSONArray()
    items.forEach { a.put(it.toJson()) }
    sp(c).edit().putString("items", a.toString()).apply()
  }

  fun find(c: Context, id: String): Alarm? = all(c).firstOrNull { it.id == id }

  /** Son kurulan kimlikler: yeni liste gelince eskiler iptal edilir */
  fun scheduledIds(c: Context): Set<String> = sp(c).getStringSet("ids", emptySet()) ?: emptySet()

  fun setScheduledIds(c: Context, ids: Set<String>) = sp(c).edit().putStringSet("ids", ids).apply()

  /** Şu an çalan alarmlar (süre dolunca yalnızca bunlar için sessiz bildirim kalır) */
  fun isRinging(c: Context, id: String): Boolean = (sp(c).getStringSet("ringing", emptySet()) ?: emptySet()).contains(id)

  fun setRinging(c: Context, id: String, on: Boolean) {
    val cur = (sp(c).getStringSet("ringing", emptySet()) ?: emptySet()).toMutableSet()
    if (on) cur.add(id) else cur.remove(id)
    sp(c).edit().putStringSet("ringing", cur).apply()
  }
}
