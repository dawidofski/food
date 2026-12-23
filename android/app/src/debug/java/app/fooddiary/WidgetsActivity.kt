package app.fooddiary

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.widget.LinearLayout
import app.fooddiary.widget.DayWidget
import app.fooddiary.widget.StripWidget

/** Test builds only: a stand-in home screen that shows both widgets at the size they were drawn for, and at a smaller one. */
class WidgetsActivity : Activity() {
    private lateinit var host: AppWidgetHost

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A host of its own each time: the last page may still be letting go of its widgets.
        host = AppWidgetHost(this, (System.currentTimeMillis() / 1000).toInt())
        val d = resources.displayMetrics.density
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xFF5D7C8D.toInt(), 0xFFA89A86.toInt()))
            setPadding((24 * d).toInt(), (60 * d).toInt(), 0, 0)
        }
        for ((provider, w, h) in listOf(Triple(DayWidget::class.java, 352, 188), Triple(StripWidget::class.java, 352, 84), Triple(DayWidget::class.java, 300, 150), Triple(StripWidget::class.java, 300, 64), Triple(DayWidget::class.java, 352, 250))) {
            val manager = AppWidgetManager.getInstance(this)
            val id = host.allocateAppWidgetId()
            if (!manager.bindAppWidgetIdIfAllowed(id, ComponentName(this, provider))) { Log.e(TAG, "the widget may not be shown"); continue }
            val view = host.createView(applicationContext, id, manager.getAppWidgetInfo(id))
            view.setPadding(0, 0, 0, 0)
            if (Build.VERSION.SDK_INT >= 31) view.updateAppWidgetSize(Bundle(), listOf(SizeF(w.toFloat(), h.toFloat())))
            page.addView(view, LinearLayout.LayoutParams((w * d).toInt(), (h * d).toInt()).apply { bottomMargin = (12 * d).toInt() })
        }
        setContentView(page)
    }

    override fun onStart() { super.onStart(); host.startListening() }
    override fun onStop() { host.stopListening(); super.onStop() }
}
