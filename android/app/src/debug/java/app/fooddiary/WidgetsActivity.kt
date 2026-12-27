package app.fooddiary

import android.app.Activity
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.widget.ImageView
import android.widget.LinearLayout
import app.fooddiary.widget.DayWidget
import app.fooddiary.widget.Picture
import app.fooddiary.widget.StripWidget
import app.fooddiary.widget.Widgets

/**
 * Test builds only: a stand-in home screen that shows both widgets at the size they were drawn for, and at a smaller one,
 * on a pale page or, when the phone is dark, a middling one. Below them the whole day with dark lettering, on a pale one.
 */
class WidgetsActivity : Activity() {
    private lateinit var host: AppWidgetHost

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A host of its own each time: the last page may still be letting go of its widgets.
        host = AppWidgetHost(this, (System.currentTimeMillis() / 1000).toInt())
        val d = resources.displayMetrics.density
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, if (Look.phoneIsDark(this@WidgetsActivity)) intArrayOf(0xFF5D7C8D.toInt(), 0xFFA89A86.toInt()) else intArrayOf(0xFFE8ECF4.toInt(), 0xFFD6DEEC.toInt()))
            setPadding((24 * d).toInt(), (60 * d).toInt(), 0, 0)
        }
        for ((provider, w, h) in listOf(Triple(DayWidget::class.java, 352, 188), Triple(StripWidget::class.java, 352, 84), Triple(DayWidget::class.java, 300, 150), Triple(StripWidget::class.java, 300, 64))) {
            val manager = AppWidgetManager.getInstance(this)
            val id = host.allocateAppWidgetId()
            if (!manager.bindAppWidgetIdIfAllowed(id, ComponentName(this, provider))) { Log.e(TAG, "the widget may not be shown"); continue }
            val view = host.createView(applicationContext, id, manager.getAppWidgetInfo(id))
            view.setPadding(0, 0, 0, 0)
            if (Build.VERSION.SDK_INT >= 31) view.updateAppWidgetSize(Bundle(), listOf(SizeF(w.toFloat(), h.toFloat())))
            page.addView(view, LinearLayout.LayoutParams((w * d).toInt(), (h * d).toInt()).apply { bottomMargin = (12 * d).toInt() })
        }
        val dark = Picture(this, whiteLetters = false).draw(false, 352f, 188f, d, Widgets.face(this))
        val edge = listOf(dark.getPixel(1, 1), dark.getPixel(1, dark.height / 2), dark.getPixel(dark.width / 2, 1))
        Log.i(TAG, "the widget's edge is ${if (edge.all { Color.alpha(it) == 0 }) "see-through" else "painted"}")
        page.addView(ImageView(this).apply { setImageBitmap(dark); setBackgroundColor(0xFFF2F4F8.toInt()) }, LinearLayout.LayoutParams((352 * d).toInt(), (188 * d).toInt()))
        setContentView(page)
    }

    override fun onStart() { super.onStart(); host.startListening() }
    override fun onStop() { host.stopListening(); super.onStop() }
}
