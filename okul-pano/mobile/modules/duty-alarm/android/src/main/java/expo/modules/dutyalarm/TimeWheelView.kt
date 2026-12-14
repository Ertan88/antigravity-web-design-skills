package expo.modules.dutyalarm

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.util.TypedValue
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Alarm saatinin döner sayacı (Android): iki yerel sütun (WheelColumn). Kaydırma ve savrulma tamamen yerelde,
 * ekranın kendi kare hızında çizilir; JavaScript'e yalnızca çark durunca haber verilir. Görünüş JS sürümüyle aynıdır.
 */
class TimeWheelView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // İç görünümler (çarklar) Android düzeniyle ölçülür; React Native yalnızca dış kutuyu yerleştirir
  override val shouldUseAndroidLayout = true
  private val onTimeChange by EventDispatcher<Map<String, Int>>()

  private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics)

  private val hours = WheelColumn(context, 24, "Saat")
  private val minutes = WheelColumn(context, 60, "Dakika")
  private val colon = TextView(context).apply {
    text = ":"
    textSize = 44f
    typeface = Typeface.DEFAULT_BOLD
    gravity = Gravity.CENTER
  }

  init {
    val row = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      addView(hours, LinearLayout.LayoutParams(dp(96f).toInt(), LinearLayout.LayoutParams.MATCH_PARENT))
      addView(colon, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.MATCH_PARENT).apply {
        marginStart = dp(18f).toInt()
        marginEnd = dp(18f).toInt()
      })
      addView(minutes, LinearLayout.LayoutParams(dp(96f).toInt(), LinearLayout.LayoutParams.MATCH_PARENT))
    }
    addView(row, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    hours.onSettle = { emit() }
    minutes.onSettle = { emit() }
  }

  private var hour = 0
  private var minute = 0

  private fun emit() {
    hour = hours.value
    minute = minutes.value
    onTimeChange(mapOf("hour" to hour, "minute" to minute))
  }

  fun currentHour() = hour

  fun currentMinute() = minute

  fun setTime(h: Int, m: Int) {
    hour = h.coerceIn(0, 23)
    minute = m.coerceIn(0, 59)
    hours.setValue(hour)
    minutes.setValue(minute)
  }

  fun setColor(c: String?) {
    val color = try {
      Color.parseColor(c ?: "#000000")
    } catch (_: Exception) {
      Color.BLACK
    }
    hours.color = color
    minutes.color = color
    colon.setTextColor(color)
  }
}
