package expo.modules.dutyalarm

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Tam ekran alarm (tasarım C, arka plan A · akan renkler): başlık, büyük saat, tarih, sarı kutuda nöbet yeri; ortada "10 dk ertele", altta kaydırarak kapat */
class AlarmActivity : Activity() {
  private val handler = Handler(Looper.getMainLooper())
  private var alarmId: String? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    current = WeakReference(this)
    if (Build.VERSION.SDK_INT >= 27) {
      // Kilit ekranının üstünde açılır; kilit açılması istenmez (eskiden şifre tuş takımı alarmın önüne geliyordu)
      setShowWhenLocked(true)
      setTurnScreenOn(true)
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

  private fun send(action: String, id: String) {
    sendBroadcast(Intent(this, AlarmReceiver::class.java).setAction(action).putExtra(AlarmScheduler.EXTRA_ID, id).setPackage(packageName))
    finish()
  }

  private fun show(intent: Intent?) {
    val id = intent?.getStringExtra(AlarmScheduler.EXTRA_ID) ?: return finish()
    alarmId = id
    val a = AlarmStore.find(this, id)
    val tr = Locale("tr", "TR")
    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(24), dp(64), dp(24), dp(28))
    }
    fun label(text: String, size: Float, color: Int, bold: Boolean = false, top: Int = 0) = TextView(this).apply {
      this.text = text
      textSize = size
      setTextColor(color)
      gravity = Gravity.CENTER
      if (bold) typeface = Typeface.DEFAULT_BOLD
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top) }
    }
    root.addView(label(a?.headline?.takeIf { it.isNotBlank() } ?: "Alarm", 19f, Color.parseColor("#DCEBEB"), bold = true))
    root.addView(label(SimpleDateFormat("HH:mm", tr).format(Date()), 84f, Color.WHITE, top = 2).apply { typeface = Typeface.create("sans-serif-light", Typeface.NORMAL) })
    root.addView(label(SimpleDateFormat("EEEE, d MMMM", tr).format(Date()), 17f, Color.parseColor("#B4BEC8")))
    // Nöbet yeri sarı kutuda; kişisel alarmda bu alan alarmın saatidir, büyük saatle tekrar olmasın diye gösterilmez
    val place = a?.place?.trim().orEmpty()
    if (place.isNotEmpty() && !Regex("^\\d{1,2}[.:]\\d{2}$").matches(place)) {
      root.addView(TextView(this).apply {
        text = place
        textSize = 22f
        typeface = Typeface.DEFAULT_BOLD
        setTextColor(Color.parseColor("#101820"))
        gravity = Gravity.CENTER
        setPadding(dp(18), dp(10), dp(18), dp(10))
        background = GradientDrawable().apply { setColor(Color.parseColor("#FDE047")); cornerRadius = dp(16).toFloat() }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(28) }
      })
    }
    if (!a?.note.isNullOrBlank()) root.addView(label(a!!.note, 15f, Color.parseColor("#CFE3E3"), top = 12))
    root.addView(LinearLayout(this).apply { layoutParams = LinearLayout.LayoutParams(1, 0, 1f) })
    // Ertele: ortada büyük yuvarlak düğme
    if (a != null && AlarmNotifier.canSnooze(a)) {
      root.addView(LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(Color.parseColor("#1FFFFFFF"))
          setStroke(dp(2), Color.parseColor("#40FFFFFF"))
        }
        layoutParams = LinearLayout.LayoutParams(dp(128), dp(128))
        isClickable = true
        isFocusable = true
        contentDescription = "10 dakika sonra yeniden çal"
        addView(label("10", 32f, Color.WHITE, bold = true))
        addView(label("dk ertele", 15f, Color.WHITE, bold = true))
        setOnClickListener { send(AlarmScheduler.ACTION_SNOOZE, id) }
      })
    }
    // Kapat: kaydırarak (cepte ya da uykuda yanlışlıkla kapanmasın)
    root.addView(SlideToDismiss(this) { send(AlarmScheduler.ACTION_DISMISS, id) }.apply {
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(64)).apply { topMargin = dp(24) }
    })
    root.addView(label(a?.footer?.takeIf { it.isNotBlank() } ?: "Okul Yayın", 13f, Color.parseColor("#8A949E"), top = 14))
    // Arka planda akan renkler (tasarım A); yazılar ve düğmeler üstte
    setContentView(FrameLayout(this).apply {
      addView(AuroraView(this@AlarmActivity), FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(root, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    })
  }

  /** Geri tuşu ve geri hareketi hiçbir şey yapmaz: alarm yalnızca kaydırarak kapanır ya da düğmeyle ertelenir.
   *  (Eskiden geri erteliyordu; ekranı kapatmak için geri hareketi yapan kişinin alarmı 10 dk sonra yeniden çalıyordu.) */
  @Deprecated("Geri alarmı kapatmaz")
  override fun onBackPressed() {
  }

  companion object {
    private var current: WeakReference<AlarmActivity>? = null

    fun close() {
      current?.get()?.let { it.runOnUiThread { it.finish() } }
    }
  }
}

/** "Kapatmak için kaydırın": yuvarlak düğme sağa sürüklenince alarm kapanır; bırakılınca geri döner.
 *  Ekran okuyucuda (TalkBack) çift dokunma kapatır. */
class SlideToDismiss(private val activity: Activity, private val onDone: () -> Unit) : FrameLayout(activity) {
  private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()
  private val gap = dp(6)
  private val knob = TextView(activity).apply {
    text = "›"
    textSize = 26f
    typeface = Typeface.DEFAULT_BOLD
    setTextColor(Color.parseColor("#101820"))
    gravity = Gravity.CENTER
    includeFontPadding = false
    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE) }
    layoutParams = LayoutParams(dp(52), dp(52), Gravity.START or Gravity.CENTER_VERTICAL).apply { marginStart = gap }
  }
  private val hint = TextView(activity).apply {
    text = "Kapatmak için kaydırın"
    textSize = 16f
    setTextColor(Color.parseColor("#E5E7EB"))
    gravity = Gravity.CENTER
    setPadding(dp(56), 0, dp(8), 0)
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
  }
  private var dragging = false
  private var downX = 0f
  private var done = false

  init {
    background = GradientDrawable().apply {
      cornerRadius = dp(32).toFloat()
      setColor(Color.parseColor("#1AFFFFFF"))
      setStroke(dp(1), Color.parseColor("#33FFFFFF"))
    }
    addView(hint)
    addView(knob)
    contentDescription = "Alarmı kapat"
    isClickable = true
    isFocusable = true
  }

  private fun maxShift(): Float = (width - knob.width - gap * 2).toFloat().coerceAtLeast(1f)

  override fun onTouchEvent(e: MotionEvent): Boolean {
    if (done) return true
    when (e.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        // Yalnızca düğmeden tutunca sürüklenir
        dragging = e.x <= knob.x + knob.width + dp(12)
        downX = e.x
        return dragging
      }
      MotionEvent.ACTION_MOVE -> if (dragging) {
        val t = (e.x - downX).coerceIn(0f, maxShift())
        knob.translationX = t
        hint.alpha = 1f - t / maxShift()
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (dragging) {
        dragging = false
        if (e.actionMasked == MotionEvent.ACTION_UP && knob.translationX >= maxShift() * 0.85f) {
          done = true
          knob.animate().translationX(maxShift()).setDuration(80).withEndAction { onDone() }.start()
        } else {
          knob.animate().translationX(0f).setDuration(180).start()
          hint.animate().alpha(1f).setDuration(180).start()
        }
      }
    }
    return true
  }

  override fun performClick(): Boolean {
    super.performClick()
    if (!done) {
      done = true
      onDone()
    }
    return true
  }
}
