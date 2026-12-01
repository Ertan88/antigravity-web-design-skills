package expo.modules.screenmirror

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Ekran yakalama hizmeti: ekran küçültülür (uzun kenar en çok 1280), saniyede 4 kareye kadar JPEG olarak sunucuya
 * gönderilir. Sunucu "yansıtma bitti" derse (tahta durdurdu, tahta kilitlendi) hizmet kendini kapatır. Bildirimden
 * görünür (Android kuralı).
 */
class ScreenMirrorService : Service() {
  companion object {
    const val ACTION_START = "expo.modules.screenmirror.START"
    const val ACTION_STOP = "expo.modules.screenmirror.STOP"
    const val EXTRA_CODE = "code"
    const val EXTRA_DATA = "data"
    const val EXTRA_URL = "url"
    const val EXTRA_KEY = "key"
    private const val CHANNEL = "okulpano-mirror"
    private const val NOTIFICATION_ID = 4711
    private const val FRAME_MS = 250L
    private const val MAX_SIDE = 1280

    @Volatile var running = false
    @Volatile var status = "stopped"
  }

  private var projection: MediaProjection? = null
  private var display: VirtualDisplay? = null
  private var reader: ImageReader? = null
  private var thread: HandlerThread? = null
  private var handler: Handler? = null
  private var url = ""
  private var key = ""
  private var width = 0
  private var height = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      finish("stopped", notifyServer = true)
      return START_NOT_STICKY
    }
    if (intent?.action != ACTION_START || running) return START_NOT_STICKY
    url = intent.getStringExtra(EXTRA_URL) ?: return START_NOT_STICKY
    key = intent.getStringExtra(EXTRA_KEY) ?: return START_NOT_STICKY
    val code = intent.getIntExtra(EXTRA_CODE, 0)
    @Suppress("DEPRECATION")
    val data: Intent = (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(EXTRA_DATA, Intent::class.java) else intent.getParcelableExtra(EXTRA_DATA)) ?: return START_NOT_STICKY
    // Android 14: ön plan hizmeti ekran yakalamadan önce başlamalı
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
    } else {
      startForeground(NOTIFICATION_ID, notification())
    }
    try {
      begin(code, data)
    } catch (e: Exception) {
      finish("error", notifyServer = false)
    }
    return START_NOT_STICKY
  }

  private fun notification(): Notification {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Tahtaya yansıtma", NotificationManager.IMPORTANCE_LOW))
    }
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
    return builder
      .setContentTitle("Ekranınız tahtaya yansıtılıyor")
      .setContentText("Durdurmak için uygulamaya dönün")
      .setSmallIcon(android.R.drawable.ic_menu_slideshow)
      .setOngoing(true)
      .build()
  }

  private fun begin(code: Int, data: Intent) {
    val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    val p = mpm.getMediaProjection(code, data) ?: throw IllegalStateException("izin yok")
    projection = p
    val t = HandlerThread("mirror").also { it.start() }
    thread = t
    val h = Handler(t.looper)
    handler = h
    // Android 14: yakalama başlamadan önce geri çağırım kaydı zorunlu
    p.registerCallback(object : MediaProjection.Callback() {
      override fun onStop() {
        finish("stopped", notifyServer = true)
      }
    }, h)
    val metrics = resources.displayMetrics
    val scale = MAX_SIDE.toFloat() / max(metrics.widthPixels, metrics.heightPixels).toFloat()
    val s = if (scale < 1f) scale else 1f
    width = ((metrics.widthPixels * s).roundToInt() / 2) * 2
    height = ((metrics.heightPixels * s).roundToInt() / 2) * 2
    val r = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
    reader = r
    display = p.createVirtualDisplay("okulpano-mirror", width, height, metrics.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, h)
    running = true
    status = "running"
    h.post(object : Runnable {
      override fun run() {
        if (!running) return
        val started = System.currentTimeMillis()
        sendFrame()
        val wait = FRAME_MS - (System.currentTimeMillis() - started)
        handler?.postDelayed(this, if (wait > 20) wait else 20)
      }
    })
  }

  private fun sendFrame() {
    val image = reader?.acquireLatestImage() ?: return
    val jpeg: ByteArray
    try {
      val plane = image.planes[0]
      val pixelStride = plane.pixelStride
      val rowPadding = plane.rowStride - pixelStride * width
      val padded = Bitmap.createBitmap(width + rowPadding / pixelStride, height, Bitmap.Config.ARGB_8888)
      padded.copyPixelsFromBuffer(plane.buffer)
      val bitmap = Bitmap.createBitmap(padded, 0, 0, width, height)
      val out = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.JPEG, 55, out)
      jpeg = out.toByteArray()
      padded.recycle()
      bitmap.recycle()
    } finally {
      image.close()
    }
    try {
      val conn = URL(url).openConnection() as HttpURLConnection
      conn.requestMethod = "POST"
      conn.connectTimeout = 5000
      conn.readTimeout = 5000
      conn.doOutput = true
      conn.setRequestProperty("Content-Type", "image/jpeg")
      conn.setRequestProperty("X-Mirror-Key", key)
      conn.outputStream.use { it.write(jpeg) }
      val code = conn.responseCode
      conn.disconnect()
      // Sunucu yansıtmayı bitirdi (tahta durdurdu ya da kilitlendi)
      if (code == 410 || code == 404) finish("ended", notifyServer = false)
    } catch (_: Exception) {
      // Ağ kesintisi: sonraki karede yeniden denenir
    }
  }

  private fun finish(state: String, notifyServer: Boolean) {
    val wasRunning = running
    running = false
    status = state
    if (notifyServer && wasRunning && url.isNotEmpty()) {
      Thread {
        try {
          val conn = URL(url).openConnection() as HttpURLConnection
          conn.requestMethod = "DELETE"
          conn.setRequestProperty("X-Mirror-Key", key)
          conn.connectTimeout = 5000
          conn.responseCode
          conn.disconnect()
        } catch (_: Exception) {
        }
      }.start()
    }
    try {
      display?.release()
      reader?.close()
      projection?.stop()
    } catch (_: Exception) {
    }
    display = null
    reader = null
    projection = null
    thread?.quitSafely()
    thread = null
    handler = null
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) stopForeground(STOP_FOREGROUND_REMOVE) else @Suppress("DEPRECATION") stopForeground(true)
    stopSelf()
  }

  override fun onDestroy() {
    if (running) finish("stopped", notifyServer = true)
    super.onDestroy()
  }
}
