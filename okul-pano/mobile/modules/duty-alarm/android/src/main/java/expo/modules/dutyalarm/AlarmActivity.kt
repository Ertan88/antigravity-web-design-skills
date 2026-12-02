package expo.modules.dutyalarm

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Tam ekran alarm (tasarım B): saat, tarih, nöbet yeri; "10 dk sonra yeniden" ve "Kapat" */
class AlarmActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private var alarmId: String? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    current = WeakReference(this)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
      (getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).requestDismissKeyguard(this, null)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    show(intent)
    // 1 dakika sonra ekran kapanır (bildirim sessiz kalır)
    handler.postDelayed({ finish() }, AlarmScheduler.RING_MS)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    show(intent)
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    if (current?.get() === this) current = null
    super.onDestroy()
  }

  private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

  private fun show(intent: Intent?) {
    val id = intent?.getStringExtra(AlarmScheduler.EXTRA_ID) ?: return finish()
    alarmId = id
    val a = AlarmStore.find(this, id)
    val tr = Locale("tr", "TR")
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setBackgroundColor(Color.parseColor("#101820"))
      setPadding(dp(28), dp(72), dp(28), dp(32))
    }
    fun label(text: String, size: Float, color: Int, bold: Boolean = false, top: Int = 0) = TextView(this).apply {
      this.text = text
      textSize = size
      setTextColor(color)
      gravity = Gravity.CENTER
      if (bold) typeface = Typeface.DEFAULT_BOLD
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top) }
    }
    root.addView(label(SimpleDateFormat("HH:mm", tr).format(Date()), 64f, Color.WHITE, bold = true))
    root.addView(label(SimpleDateFormat("EEEE, d MMMM", tr).format(Date()), 18f, Color.parseColor("#B4BEC8"), top = 6))
    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(20), dp(22), dp(20), dp(22))
      background = GradientDrawable().apply { setColor(Color.parseColor("#0E5E66")); cornerRadius = dp(24).toFloat() }
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(40) }
    }
    card.addView(label(a?.headline ?: "Nöbet", 22f, Color.WHITE, bold = true))
    if (!a?.place.isNullOrBlank()) card.addView(label(a!!.place, 30f, Color.parseColor("#FDE047"), bold = true, top = 6))
    if (!a?.note.isNullOrBlank()) card.addView(label(a!!.note, 16f, Color.parseColor("#DCEBEB"), top = 6))
    root.addView(card)
    root.addView(LinearLayout(this).apply { layoutParams = LinearLayout.LayoutParams(1, 0, 1f) })
    fun button(text: String, filled: Boolean, action: String) = Button(this).apply {
      this.text = text
      isAllCaps = false
      textSize = if (filled) 20f else 17f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(if (filled) Color.parseColor("#101820") else Color.WHITE)
      background = GradientDrawable().apply {
        cornerRadius = dp(32).toFloat()
        if (filled) setColor(Color.WHITE) else { setColor(Color.TRANSPARENT); setStroke(dp(2), Color.parseColor("#78828C")) }
      }
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(if (filled) 64 else 56)).apply { topMargin = dp(12) }
      setOnClickListener {
        sendBroadcast(Intent(this@AlarmActivity, AlarmReceiver::class.java).setAction(action).putExtra(AlarmScheduler.EXTRA_ID, id).setPackage(packageName))
        finish()
      }
    }
    if (a != null && AlarmNotifier.canSnooze(a)) root.addView(button("10 dk sonra yeniden", false, AlarmScheduler.ACTION_SNOOZE))
    root.addView(button("Kapat", true, AlarmScheduler.ACTION_DISMISS))
    root.addView(label(a?.footer?.takeIf { it.isNotBlank() } ?: "Okul Yayın", 13f, Color.parseColor("#78828C"), top = 16))
    setContentView(root)
  }

  @Deprecated("Geri tuşu alarmı kapatır")
  override fun onBackPressed() {
    alarmId?.let { sendBroadcast(Intent(this, AlarmReceiver::class.java).setAction(AlarmScheduler.ACTION_DISMISS).putExtra(AlarmScheduler.EXTRA_ID, it).setPackage(packageName)) }
    finish()
  }

  companion object {
    private var current: WeakReference<AlarmActivity>? = null

    fun close() {
      current?.get()?.let { it.runOnUiThread { it.finish() } }
    }
  }
}
