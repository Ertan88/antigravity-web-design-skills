package expo.modules.dutyalarm

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.RadialGradient
import android.graphics.Shader
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import kotlin.math.cos
import kotlin.math.sin

/**
 * Alarm ekranının arka planı (tasarım A · akan renkler): koyu lacivert zeminde turkuaz, mor ve mavi büyük yumuşak
 * lekeler yavaşça yer değiştirir. Saniyede en çok 30 kare çizilir; ekrandan kalkınca durur. Telefonda animasyonlar
 * kapalıysa (erişilebilirlik) hareketsiz çizilir.
 */
class AuroraView(context: Context) : View(context) {
  /** Renk, yatay ve dikey merkez (ekranın oranı), yarıçap (genişliğin oranı), hareketin evresi */
  private class Blob(val color: Int, val cx: Float, val cy: Float, val r: Float, val phase: Float)

  private val blobs = listOf(
    Blob(Color.rgb(14, 94, 102), 0.35f, 0.30f, 0.90f, 0f),
    Blob(Color.rgb(91, 33, 182), 0.70f, 0.55f, 0.80f, 2f),
    Blob(Color.rgb(2, 132, 199), 0.40f, 0.80f, 0.70f, 4f),
    Blob(Color.rgb(14, 94, 102), 0.80f, 0.15f, 0.60f, 1f),
  )
  private val base = Color.rgb(16, 24, 40)
  private val shade = Color.argb(46, 0, 0, 0)
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.SCREEN) }
  private val start = SystemClock.uptimeMillis()
  private val still = try {
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
  } catch (_: Exception) {
    false
  }
  private val tick = Runnable { invalidate() }

  override fun onDraw(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    if (w <= 0f || h <= 0f) return
    val t = if (still) 2f else (SystemClock.uptimeMillis() - start) / 1000f
    canvas.drawColor(base)
    for (b in blobs) {
      val x = w * (b.cx + 0.18f * sin(t * 0.25f + b.phase))
      val y = h * (b.cy + 0.12f * cos(t * 0.20f + b.phase * 1.3f))
      val r = w * b.r
      val center = Color.argb(140, Color.red(b.color), Color.green(b.color), Color.blue(b.color))
      val edge = Color.argb(0, Color.red(b.color), Color.green(b.color), Color.blue(b.color))
      paint.shader = RadialGradient(x, y, r, center, edge, Shader.TileMode.CLAMP)
      canvas.drawCircle(x, y, r, paint)
    }
    paint.shader = null
    canvas.drawColor(shade)
    if (!still && isAttachedToWindow) postDelayed(tick, 33)
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(tick)
    super.onDetachedFromWindow()
  }
}
