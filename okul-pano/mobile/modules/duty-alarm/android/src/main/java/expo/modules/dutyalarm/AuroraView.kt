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
import android.view.Choreographer
import android.view.View
import kotlin.math.cos
import kotlin.math.sin

/**
 * Alarm ekranının arka planı (tasarım A · akan renkler): koyu lacivert zeminde turkuaz, mor ve mavi büyük yumuşak
 * lekeler sürekli yer değiştirir. Ekranın kare saatine (Choreographer) bağlıdır, saniyede en çok 30 kare çizilir;
 * ekrandan kalkınca durur. Telefonun animasyon ölçeği ayarından etkilenmez (pil tasarrufunda da akar).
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
  private var running = false
  private var lastFrame = 0L
  private val frame = object : Choreographer.FrameCallback {
    override fun doFrame(nanos: Long) {
      if (!running) return
      if (nanos - lastFrame >= 32_000_000L) {
        lastFrame = nanos
        invalidate()
      }
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  override fun onDraw(canvas: Canvas) {
    val w = width.toFloat()
    val h = height.toFloat()
    if (w <= 0f || h <= 0f) return
    val t = (SystemClock.uptimeMillis() - start) / 1000f
    canvas.drawColor(base)
    for (b in blobs) {
      val x = w * (b.cx + 0.26f * sin(t * 0.55f + b.phase))
      val y = h * (b.cy + 0.18f * cos(t * 0.45f + b.phase * 1.3f))
      val r = w * b.r
      val center = Color.argb(140, Color.red(b.color), Color.green(b.color), Color.blue(b.color))
      val edge = Color.argb(0, Color.red(b.color), Color.green(b.color), Color.blue(b.color))
      paint.shader = RadialGradient(x, y, r, center, edge, Shader.TileMode.CLAMP)
      canvas.drawCircle(x, y, r, paint)
    }
    paint.shader = null
    canvas.drawColor(shade)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!running) {
      running = true
      Choreographer.getInstance().postFrameCallback(frame)
    }
  }

  override fun onDetachedFromWindow() {
    running = false
    Choreographer.getInstance().removeFrameCallback(frame)
    super.onDetachedFromWindow()
  }
}
