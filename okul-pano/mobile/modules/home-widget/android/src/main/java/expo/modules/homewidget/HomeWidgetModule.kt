package expo.modules.homewidget

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.net.Uri
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class ShortcutItem : Record {
  @Field var id: String = ""
  @Field var label: String = ""
  @Field var path: String = ""
  @Field var icon: String = ""
}

/** Ana ekran widget'ları ve uygulama simgesine basılı tutunca açılan kısayollar (yalnızca Android) */
class HomeWidgetModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React bağlamı yok" }

  override fun definition() = ModuleDefinition {
    Name("HomeWidget")

    /** Bugünkü derslerim: önümüzdeki günlerin dersleri (JSON) */
    Function("setLessons") { json: String? ->
      WidgetStore.setLessons(context, json)
      LessonsWidget.update(context)
      true
    }

    /** Derslerim: widget'ın kendisi yenilemesi için sunucu adresi ve anahtar (null: yalnızca uygulamanın verdiği çizelge) */
    Function("setLessonsAccess") { apiBase: String?, token: String? ->
      WidgetStore.setLessonsAccess(context, apiBase, token)
      true
    }

    Function("lessonsToken") { WidgetStore.lessonsToken(context) }

    Function("hasLessonsWidget") { LessonsWidget.hasWidgets(context) }

    /** Okul durumu: sunucu adresi ve widget anahtarı (null: anahtar yok, widget giriş ister) */
    Function("setStatusAccess") { apiBase: String?, token: String? ->
      WidgetStore.setAccess(context, apiBase, token)
      StatusWidget.update(context)
      true
    }

    Function("statusToken") { WidgetStore.token(context) }

    Function("hasStatusWidget") { StatusWidget.hasWidgets(context) }

    Function("refresh") {
      LessonsWidget.update(context)
      StatusWidget.update(context)
      true
    }

    /** Çıkışta her şey silinir: widget'lar giriş ister */
    Function("clear") {
      WidgetStore.clearAll(context)
      LessonsWidget.update(context)
      StatusWidget.update(context)
      true
    }

    Function("setShortcuts") { items: List<ShortcutItem> ->
      val c = context
      val sm: ShortcutManager? = c.getSystemService(ShortcutManager::class.java)
      if (sm == null) false else setShortcuts(c, sm, items)
    }
  }

  private fun setShortcuts(c: Context, sm: ShortcutManager, items: List<ShortcutItem>): Boolean {
      val list = items.take(sm.maxShortcutCountPerActivity).map { s ->
        val icon = c.resources.getIdentifier(s.icon, "drawable", c.packageName)
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("okulpano://${s.path}")).setPackage(c.packageName)
        ShortcutInfo.Builder(c, s.id)
          .setShortLabel(s.label)
          .setLongLabel(s.label)
          .setIntent(intent)
          .apply { if (icon != 0) setIcon(Icon.createWithResource(c, icon)) }
          .build()
      }
      return try {
        sm.setDynamicShortcuts(list)
      } catch (_: Exception) {
        false
      }
  }
}
