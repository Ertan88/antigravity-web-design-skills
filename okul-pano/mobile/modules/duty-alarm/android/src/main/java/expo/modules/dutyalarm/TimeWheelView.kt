package expo.modules.dutyalarm

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.NumberPicker
import android.widget.TextView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * Alarm saatinin döner sayacı (Android): telefonun kendi çark bileşeni (NumberPicker). Kaydırma ve savrulma
 * tamamen yerelde çalışır; JavaScript'e yalnızca değer değişince haber verilir. Görünüş JS sürümüyle aynıdır:
 * iki sütun, ortada seçili satır, üst ve alttaki sayılar soluk.
 */
class TimeWheelView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  // İç görünümler (çarklar) Android düzeniyle ölçülür; React Native yalnızca dış kutuyu yerleştirir
  override val shouldUseAndroidLayout = true
  private val onTimeChange by EventDispatcher<Map<String, Int>>()
  private var hour = 0
  private var minute = 0
  private val scrolling = HashMap<NumberPicker, Boolean>()

  private fun two(n: Int) = n.toString().padStart(2, '0')

  private fun dp(v: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics)

  private fun picker(count: Int, label: String) = NumberPicker(context).apply {
    minValue = 0
    maxValue = count - 1
    displayedValues = Array(count) { two(it) }
    wrapSelectorWheel = true
    descendantFocusability = NumberPicker.FOCUS_BLOCK_DESCENDANTS
    contentDescription = label
    if (Build.VERSION.SDK_INT >= 29) {
      textSize = dp(46f)
      selectionDividerHeight = 0
    }
    layoutParams = LinearLayout.LayoutParams(dp(96f).toInt(), LinearLayout.LayoutParams.MATCH_PARENT)
  }

  private val hours = picker(24, "Saat")
  private val minutes = picker(60, "Dakika")
  private val colon = TextView(context).apply {
    text = ":"
    textSize = 40f
    typeface = Typeface.DEFAULT_BOLD
    gravity = Gravity.CENTER
    layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.MATCH_PARENT).apply {
      marginStart = dp(18f).toInt()
      marginEnd = dp(18f).toInt()
    }
  }

  init {
    val row = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      addView(hours)
      addView(colon)
      addView(minutes)
    }
    addView(row, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    // Değer savrulma durunca bildirilir (kaydırırken her sayıda değil). Kaydırma olmadan değişirse (erişilebilirlik)
    // hemen bildirilir.
    val idle = NumberPicker.OnScrollListener { p, state ->
      scrolling[p] = state != NumberPicker.OnScrollListener.SCROLL_STATE_IDLE
      if (state == NumberPicker.OnScrollListener.SCROLL_STATE_IDLE) emit()
    }
    val changed = NumberPicker.OnValueChangeListener { p, _, _ -> if (scrolling[p] != true) emit() }
    for (p in listOf(hours, minutes)) {
      p.setOnScrollListener(idle)
      p.setOnValueChangedListener(changed)
    }
  }

  private fun emit() {
    if (hours.value == hour && minutes.value == minute) return
    hour = hours.value
    minute = minutes.value
    onTimeChange(mapOf("hour" to hour, "minute" to minute))
  }

  fun currentHour() = hour

  fun currentMinute() = minute

  fun setTime(h: Int, m: Int) {
    hour = h.coerceIn(0, 23)
    minute = m.coerceIn(0, 59)
    if (hours.value != hour) hours.value = hour
    if (minutes.value != minute) minutes.value = minute
  }

  fun setColor(c: String?) {
    val color = try {
      Color.parseColor(c ?: "#000000")
    } catch (_: Exception) {
      Color.BLACK
    }
    if (Build.VERSION.SDK_INT >= 29) {
      hours.textColor = color
      minutes.textColor = color
    }
    colon.setTextColor(color)
  }
}
