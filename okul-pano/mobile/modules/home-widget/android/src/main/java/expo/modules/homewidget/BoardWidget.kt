package expo.modules.homewidget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews

/** Tahtayı aç: dokununca karekod okutma ekranı açılır */
class BoardWidget : AppWidgetProvider() {
  override fun onUpdate(c: Context, m: AppWidgetManager, ids: IntArray) {
    for (id in ids) {
      val v = RemoteViews(c.packageName, R.layout.wg_board)
      v.setOnClickPendingIntent(R.id.root, WidgetStore.open(c, "/tahta/okut", 7101))
      m.updateAppWidget(id, v)
    }
  }
}
