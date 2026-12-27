package app.fooddiary.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.WallpaperColors
import android.app.WallpaperManager
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import app.fooddiary.LOG_FOOD
import app.fooddiary.MainActivity
import app.fooddiary.R
import app.fooddiary.TAG
import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId
import kotlin.concurrent.thread
import kotlin.math.min
import kotlin.math.sqrt

/** The 4 by 2 one: the dial, protein, carbs, fat, the score and a button to add food. */
class DayWidget : FaceWidget()

/** The 4 by 1 one: what is left, the day by meal, and the score. */
class StripWidget : FaceWidget()

abstract class FaceWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = away(context)
    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = away(context)

    private fun away(context: Context) {
        val more = goAsync()
        thread { try { Widgets.draw(context) } finally { more?.finish() } }
    }
}

/** At midnight, and when the clock or the time zone is changed, another day may have begun. */
class NewDay : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val more = goAsync()
        thread { try { Widgets.draw(context) } finally { more?.finish() } }
    }
}

/**
 * The widgets repeat what the diary last told them (`src/ui/widgetDay.ts`); they work nothing out. On a later day than
 * that they show the day as nothing eaten yet, since food can only be added in the app, which tells them at once.
 */
object Widgets {
    private fun kept(context: Context) = context.getSharedPreferences("widgets", Context.MODE_PRIVATE)
    private val kinds = mapOf("day" to DayWidget::class.java, "strip" to StripWidget::class.java)

    @Synchronized
    fun keep(context: Context, day: JSONObject) {
        val text = day.toString()
        if (kept(context).getString("day", null) == text) return
        kept(context).edit().putString("day", text).commit()
        Log.i(TAG, "the widgets were told about ${day.optString("date")}")
        draw(context)
    }

    /** What to show now, or null before the app has said anything. */
    fun face(context: Context, today: LocalDate = LocalDate.now()): JSONObject? = try {
        kept(context).getString("day", null)?.let(::JSONObject)?.let { it.getJSONObject(if (it.getString("date") >= today.toString()) "now" else "fresh") }
    } catch (e: Exception) {
        Log.w(TAG, "what the widgets were told could not be read", e)
        null
    }

    fun redraw(context: Context) { thread { draw(context.applicationContext) } }

    @Synchronized
    fun draw(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        var any = false
        for ((kind, provider) in kinds) for (id in manager.getAppWidgetIds(ComponentName(context, provider))) {
            any = true
            try {
                manager.updateAppWidget(id, views(context, kind, manager.getAppWidgetOptions(id)))
            } catch (e: Throwable) {
                // Also when there is no memory for the picture: the last one stays, and the app goes on.
                Log.w(TAG, "a widget could not be drawn", e)
            }
        }
        if (any) wakeAtMidnight(context)
    }

    /** Offers a widget to the home screen, which asks the person itself. False when that home screen does not take offers. */
    fun pin(context: Context, kind: String): Boolean {
        val manager = AppWidgetManager.getInstance(context) ?: return false
        return manager.isRequestPinAppWidgetSupported && manager.requestPinAppWidget(ComponentName(context, kinds.getValue(kind)), null, null)
    }

    private fun wakeAtMidnight(context: Context) {
        val next = LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).plusSeconds(1).toInstant().toEpochMilli()
        val call = PendingIntent.getBroadcast(context, 0, Intent(context, NewDay::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        // Within ten minutes, or when the phone next wakes. Closer than that needs a permission meant for alarm clocks.
        context.getSystemService(AlarmManager::class.java).setWindow(AlarmManager.RTC, next, 10 * 60_000L, call)
    }

    private fun views(context: Context, kind: String, options: Bundle): RemoteViews {
        val strip = kind == "strip"
        // Upright, a widget is as narrow and as tall as its options say it can be.
        val upright = SizeF(
            options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH).takeIf { it > 0 }?.toFloat() ?: 352f,
            options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT).takeIf { it > 0 }?.toFloat() ?: if (strip) 84f else 188f,
        )
        if (Build.VERSION.SDK_INT < 31) return one(context, strip, upright, 1)
        @Suppress("DEPRECATION")
        val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)?.distinct()?.take(4).orEmpty().ifEmpty { listOf(upright) }
        return RemoteViews(sizes.associateWith { one(context, strip, it, sizes.size) })
    }

    private fun one(context: Context, strip: Boolean, size: SizeF, of: Int): RemoteViews {
        val face = face(context)
        val views = RemoteViews(context.packageName, R.layout.widget)
        // A home screen refuses pictures that together hold more than six bytes for each point of the screen.
        val screen = context.resources.displayMetrics
        val room = 4f * screen.widthPixels * screen.heightPixels / of / 4
        val density = min(min(screen.density, 3f), sqrt(room / (size.width * size.height)))
        views.setImageViewBitmap(R.id.face, Picture(context, !paleWallpaper(context)).draw(strip, size.width, size.height, density, face))
        views.setContentDescription(R.id.face, words(context, face))
        views.setOnClickPendingIntent(R.id.face, opens(context, null))
        views.setViewVisibility(R.id.add, if (strip || face == null) View.GONE else View.VISIBLE)
        if (Build.VERSION.SDK_INT >= 31) {
            val scale = Picture.scale(strip, size.width, size.height)
            views.setViewLayoutWidth(R.id.add, 80 * scale, TypedValue.COMPLEX_UNIT_DIP)
            views.setViewLayoutHeight(R.id.add, 72 * scale, TypedValue.COMPLEX_UNIT_DIP)
        }
        views.setOnClickPendingIntent(R.id.add, opens(context, LOG_FOOD))
        return views
    }

    /**
     * Whether the phone finds its wallpaper light enough for dark lettering. White, as under most home-screen icons, when
     * it does not say. Nothing tells an app that is not running of a new wallpaper; the next drawing follows it.
     */
    private fun paleWallpaper(context: Context): Boolean = try {
        val colours = WallpaperManager.getInstance(context).getWallpaperColors(WallpaperManager.FLAG_SYSTEM)
        when {
            colours == null -> false
            Build.VERSION.SDK_INT >= 31 -> colours.colorHints and WallpaperColors.HINT_SUPPORTS_DARK_TEXT != 0
            else -> colours.primaryColor.luminance() > 0.6f
        }
    } catch (e: Exception) {
        Log.w(TAG, "the wallpaper's colours could not be read", e)
        false
    }

    private fun opens(context: Context, action: String?): PendingIntent = PendingIntent.getActivity(
        context, if (action == null) 1 else 2,
        Intent(context, MainActivity::class.java).setAction(action ?: Intent.ACTION_MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** The same figures for a screen reader, which cannot see a picture. */
    private fun words(context: Context, f: JSONObject?): String =
        if (f == null) context.getString(R.string.widget_empty)
        else "${f.getString("main")} ${f.getString("word")}, ${f.getString("of")} kcal. ${f.getString("protein")} of ${f.getString("proteinOf")} g protein, ${f.getString("carbs")} g carbs, ${f.getString("fat")} g fat." +
            if (f.has("score")) " Score so far ${f.getInt("score")}." else ""
}
