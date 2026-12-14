package expo.modules.dutyalarm

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/**
 * Alarm sesi ve titreşimi uygulamanın kendisi çalar (bildirim kanalının sesi değil). Bildirim sesi telefon sessiz ya da
 * titreşim modundayken birçok telefonda (Samsung, Xiaomi) susturulur; ayrıca kanal bir kez kurulunca ayarları
 * değişmez. Alarm akışı (USAGE_ALARM) zil modundan bağımsızdır: telefon sessizde de çalar.
 */
object AlarmSound {
  private var player: MediaPlayer? = null
  private var vibrator: Vibrator? = null

  private val attrs: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()

  @Synchronized
  fun start(c: Context) {
    stop()
    val app = c.applicationContext
    // Alarm sesi tamamen kısılmışsa (0) hiç duyulmaz: yarı sese açılır. 0 değilse kullanıcının düzeyine dokunulmaz.
    try {
      val am = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
      if (am.getStreamVolume(AudioManager.STREAM_ALARM) == 0) am.setStreamVolume(AudioManager.STREAM_ALARM, (am.getStreamMaxVolume(AudioManager.STREAM_ALARM) + 1) / 2, 0)
    } catch (_: Exception) {
    }
    val uri = RingtoneManager.getActualDefaultRingtoneUri(app, RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    try {
      player = MediaPlayer().apply {
        setAudioAttributes(attrs)
        setDataSource(app, uri)
        isLooping = true
        prepare()
        start()
      }
    } catch (_: Exception) {
      player?.release()
      player = null
    }
    try {
      val v = vibratorOf(app)
      val pattern = longArrayOf(0, 600, 400, 600, 400)
      vibrate(v, pattern)
      vibrator = v
    } catch (_: Exception) {
    }
  }

  @Suppress("DEPRECATION")
  private fun vibratorOf(c: Context): Vibrator =
    if (Build.VERSION.SDK_INT >= 31) (c.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator else c.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator

  @Suppress("DEPRECATION")
  private fun vibrate(v: Vibrator, pattern: LongArray) {
    if (Build.VERSION.SDK_INT >= 33) {
      v.vibrate(VibrationEffect.createWaveform(pattern, 1), VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
    } else if (Build.VERSION.SDK_INT >= 26) {
      v.vibrate(VibrationEffect.createWaveform(pattern, 1), attrs)
    } else {
      v.vibrate(pattern, 1)
    }
  }

  @Synchronized
  fun stop() {
    try {
      player?.stop()
    } catch (_: Exception) {
    }
    player?.release()
    player = null
    try {
      vibrator?.cancel()
    } catch (_: Exception) {
    }
    vibrator = null
  }
}

/**
 * Çalarken uygulama arka planda kapatılmasın diye ön plan hizmeti; bildirimi alarm bildiriminin kendisidir. Alarm
 * uygulamaları için olan "systemExempted" türü kullanılır (uygulamanın tam saatli alarm izni var). Hizmet
 * başlatılamazsa alarm yine bildirimle ve sesle çalar.
 */
class AlarmService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val id = intent?.getStringExtra(AlarmScheduler.EXTRA_ID)
    val a = id?.let { AlarmStore.find(this, it) }
    if (a == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    val n: Notification = AlarmNotifier.build(this, a)
    try {
      if (Build.VERSION.SDK_INT >= 34) startForeground(AlarmNotifier.notificationId(a.id), n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
      else startForeground(AlarmNotifier.notificationId(a.id), n)
    } catch (_: Exception) {
      AlarmNotifier.post(this, a.id, n)
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    AlarmSound.stop()
    super.onDestroy()
  }

  companion object {
    fun start(c: Context, id: String): Boolean = try {
      val i = Intent(c, AlarmService::class.java).putExtra(AlarmScheduler.EXTRA_ID, id)
      if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
      true
    } catch (_: Exception) {
      false
    }

    fun stop(c: Context) {
      try {
        c.stopService(Intent(c, AlarmService::class.java))
      } catch (_: Exception) {
      }
    }
  }
}
