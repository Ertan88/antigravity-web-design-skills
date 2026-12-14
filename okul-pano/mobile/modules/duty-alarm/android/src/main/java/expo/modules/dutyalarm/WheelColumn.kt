package expo.modules.dutyalarm

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import android.view.animation.DecelerateInterpolator
import android.widget.Scroller
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * Tek sütunluk döner sayaç (saat ya da dakika). Kendi çizer, kendi kaydırır: parmağı izler, savrulunca yavaşlar ve
 * en yakın sayıya oturur. Her kare ekranın kendi hızında (60/90/120 Hz) çizilir; JavaScript'e yalnızca çark
 * durunca haber verilir. Görünüş JS sürümüyle aynıdır: ortadaki sayı büyük ve tam, uzaklaştıkça küçülür ve solar.
 */
class WheelColumn(context: Context, private val count: Int, private val label: String) : View(context) {
  var onSettle: ((Int) -> Unit)? = null

  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    textAlign = Paint.Align.CENTER
    typeface = if (Build.VERSION.SDK_INT >= 28) Typeface.create(Typeface.DEFAULT, 800, false) else Typeface.DEFAULT_BOLD
  }
  private val scroller = Scroller(context, DecelerateInterpolator(1.6f))
  private val config = ViewConfiguration.get(context)
  private var tracker: VelocityTracker? = null

  /** Kaydırma konumu (piksel); 0 = ilk sayı ortada. Sonsuz döner, sayı mod alınarak bulunur. */
  private var offset = 0f
  private var lastY = 0f
  private var dragging = false
  private var settling = false
  private var settled = 0

  private val rowH get() = height / 3f

  var color: Int = 0xFF1C1917.toInt()
    set(v) {
      field = v
      invalidate()
    }

  val value get() = mod((offset / rowH.coerceAtLeast(1f)).roundToInt())

  private fun mod(i: Int) = ((i % count) + count) % count

  private fun two(n: Int) = n.toString().padStart(2, '0')

  init {
    isFocusable = true
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
  }

  /** Dışarıdan (JS) gelen değer: kaydırma sürmüyorsa en kısa yoldan o sayıya geçer (animasyonsuz). */
  fun setValue(v: Int) {
    if (dragging || !scroller.isFinished) return
    settled = mod(v)
    if (rowH <= 1f) {
      pending = settled
      return
    }
    offset = settled * rowH
    updateDescription()
    invalidate()
  }

  private var pending = -1

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    val v = if (pending >= 0) pending else settled
    pending = -1
    offset = v * rowH
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val h = rowH
    if (h <= 1f) return
    if (scroller.computeScrollOffset()) {
      offset = scroller.currY.toFloat()
      postInvalidateOnAnimation()
    } else if (settling) {
      settling = false
      finish()
    }
    val base = h * 0.86f
    val cy = height / 2f
    val first = floor(offset / h).toInt() - 2
    for (i in first..first + 4) {
      val y = cy + (i * h - offset)
      val d = abs(y - cy) / h // 0 ortada, 1 bir satır uzakta
      if (d > 2f) continue
      val scale = if (d <= 1f) 1f - 0.32f * d else 0.68f - 0.13f * (d - 1f)
      val alpha = if (d <= 1f) 1f - 0.6f * d else (0.4f * (2f - d)).coerceAtLeast(0f)
      paint.textSize = base * scale
      paint.color = color
      paint.alpha = (alpha * 255).roundToInt()
      val fm = paint.fontMetrics
      canvas.drawText(two(mod(i)), width / 2f, y - (fm.ascent + fm.descent) / 2f, paint)
    }
  }

  override fun onTouchEvent(e: MotionEvent): Boolean {
    if (tracker == null) tracker = VelocityTracker.obtain()
    tracker?.addMovement(e)
    when (e.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        parent?.requestDisallowInterceptTouchEvent(true)
        if (!scroller.isFinished) scroller.forceFinished(true)
        settling = false
        dragging = true
        lastY = e.y
      }
      MotionEvent.ACTION_MOVE -> {
        offset += lastY - e.y
        lastY = e.y
        invalidate()
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        dragging = false
        val t = tracker
        t?.computeCurrentVelocity(1000, config.scaledMaximumFlingVelocity.toFloat())
        val v = t?.yVelocity ?: 0f
        t?.recycle()
        tracker = null
        if (abs(v) > config.scaledMinimumFlingVelocity * 2) fling(-v) else snap(260)
        parent?.requestDisallowInterceptTouchEvent(false)
      }
    }
    return true
  }

  private fun fling(velocity: Float) {
    val start = offset.roundToInt()
    scroller.fling(0, start, 0, velocity.roundToInt(), 0, 0, Int.MIN_VALUE / 4, Int.MAX_VALUE / 4)
    // Savrulma tam bir sayının üstünde bitsin
    scroller.finalY = ((scroller.finalY / rowH).roundToInt() * rowH).roundToInt()
    settling = true
    postInvalidateOnAnimation()
  }

  private fun snap(ms: Int) {
    val target = ((offset / rowH).roundToInt() * rowH).roundToInt()
    val start = offset.roundToInt()
    if (start == target) {
      offset = target.toFloat()
      finish()
      invalidate()
      return
    }
    scroller.startScroll(0, start, 0, target - start, ms)
    settling = true
    postInvalidateOnAnimation()
  }

  private fun finish() {
    // Sayıyı küçük tutmak için konumu ilk tura indir
    val v = value
    offset = v * rowH
    updateDescription()
    if (v != settled) {
      settled = v
      onSettle?.invoke(v)
    }
  }

  private fun updateDescription() {
    contentDescription = "$label ${two(settled)}"
  }

  private fun step(dir: Int) {
    if (!scroller.isFinished) scroller.forceFinished(true)
    val start = offset.roundToInt()
    scroller.startScroll(0, start, 0, (dir * rowH).roundToInt(), 220)
    settling = true
    postInvalidateOnAnimation()
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.isScrollable = true
    info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
    info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
  }

  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
    when (action) {
      AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> step(1)
      AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> step(-1)
      else -> return super.performAccessibilityAction(action, arguments)
    }
    return true
  }
}
