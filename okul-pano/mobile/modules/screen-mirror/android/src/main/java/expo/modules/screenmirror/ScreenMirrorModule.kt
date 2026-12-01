package expo.modules.screenmirror

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.Serializable

/** Yansıtma isteği: görüntülerin gönderileceği adres ve oturum anahtarı */
data class MirrorRequest(val url: String, val key: String) : Serializable

/** Kullanıcının ekran yakalama izni (Android'in kendi penceresi) */
class MirrorPermission(val resultCode: Int, val data: Intent?)

private class ProjectionContract : AppContextActivityResultContract<MirrorRequest, MirrorPermission> {
  override fun createIntent(context: Context, input: MirrorRequest): Intent =
    (context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager).createScreenCaptureIntent()

  override fun parseResult(input: MirrorRequest, resultCode: Int, intent: Intent?): MirrorPermission = MirrorPermission(resultCode, intent)
}

/**
 * Telefon ekranını tahtaya yansıtma (yalnızca Android): Android'in ekran yakalama izni alınır, ön plan hizmeti
 * ekranı saniyede birkaç kare JPEG olarak sunucuya gönderir; sunucu tahtaya iletir.
 */
class ScreenMirrorModule : Module() {
  private lateinit var launcher: AppContextActivityResultLauncher<MirrorRequest, MirrorPermission>

  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React bağlamı yok" }

  override fun definition() = ModuleDefinition {
    Name("ScreenMirror")

    RegisterActivityContracts {
      launcher = registerForActivityResult(ProjectionContract())
    }

    AsyncFunction("start") Coroutine { url: String, key: String ->
      val permission = launcher.launch(MirrorRequest(url, key))
      if (permission.resultCode != Activity.RESULT_OK || permission.data == null) return@Coroutine false
      val intent = Intent(context, ScreenMirrorService::class.java)
        .setAction(ScreenMirrorService.ACTION_START)
        .putExtra(ScreenMirrorService.EXTRA_CODE, permission.resultCode)
        .putExtra(ScreenMirrorService.EXTRA_DATA, permission.data)
        .putExtra(ScreenMirrorService.EXTRA_URL, url)
        .putExtra(ScreenMirrorService.EXTRA_KEY, key)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
      true
    }

    Function("stop") {
      context.startService(Intent(context, ScreenMirrorService::class.java).setAction(ScreenMirrorService.ACTION_STOP))
      Unit
    }

    Function("isRunning") { ScreenMirrorService.running }

    /** Son durum: "running" | "stopped" | "ended" (tahta yansıtmayı durdurdu) | "error" */
    Function("status") { ScreenMirrorService.status }
  }
}
