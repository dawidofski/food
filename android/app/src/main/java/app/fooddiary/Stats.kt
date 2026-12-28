package app.fooddiary

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.util.Log
import org.json.JSONObject
import java.time.Instant

/**
 * The figures the page last worked out for other apps (`src/state/shareStats.ts`), kept as they came. Nothing is worked
 * out here, so what is handed out is as old as `updatedAt` says.
 */
object Stats {
    private fun kept(context: Context) = context.getSharedPreferences("stats", Context.MODE_PRIVATE)
    fun uri(context: Context): Uri = Uri.parse("content://${context.packageName}.stats/summary")

    @Synchronized
    fun keep(context: Context, stats: JSONObject) {
        val text = stats.toString()
        val same = kept(context).getString("stats", null) == text
        kept(context).edit().putString("stats", text).putString("at", Instant.now().toString()).commit()
        if (same) return
        Log.i(TAG, "the figures for other apps are about ${stats.optString("date")}")
        context.contentResolver.notifyChange(uri(context), null)
    }

    /** Null before the page has said anything. */
    @Synchronized
    fun read(context: Context): String? {
        val text = kept(context).getString("stats", null) ?: return null
        return JSONObject(text).put("updatedAt", kept(context).getString("at", null)).toString()
    }
}

/**
 * `/summary` is one row with one column, `json`, and no row before the app was first opened; the others are in [History]. Android itself lets nobody in without the
 * permission named in the manifest, which the person gives. Nothing can be written.
 */
class StatsProvider : ContentProvider() {
    override fun onCreate() = true

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor {
        val context = context!!
        uri.path?.removePrefix("/")?.takeIf { it in History.KINDS }?.let { return History.read(context, it, uri) }
        require(uri.path == "/summary") { "there is only /summary, /entries, /days and /supplements" }
        val rows = MatrixCursor(arrayOf("json"))
        Stats.read(context)?.let { rows.addRow(arrayOf(it)) }
        rows.setNotificationUri(context.contentResolver, Stats.uri(context))
        return rows
    }

    override fun getType(uri: Uri) = "vnd.android.cursor.${if (uri.path == "/summary") "item" else "dir"}/vnd.app.fooddiary.stats"
    override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException("read only")
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = throw UnsupportedOperationException("read only")
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = throw UnsupportedOperationException("read only")
}
