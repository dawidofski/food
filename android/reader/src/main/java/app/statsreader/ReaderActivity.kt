package app.statsreader

import android.app.Activity
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONObject

private const val TAG = "StatsReader"

/**
 * Says in the log what it was given, then asks to be allowed and says it again. `diary` is the package to read from. With
 * `ask`, the end of an address such as `/entries?from=2026-12-01`, it says what that answers instead of the summary.
 */
class ReaderActivity : Activity() {
    private val diary by lazy { intent.getStringExtra("diary")!! }
    private val uri by lazy { Uri.parse("content://$diary.stats/summary") }
    private val changes = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = read("changed")
    }

    private val others = mutableListOf<ContentObserver>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val permission = "$diary.permission.READ_STATS"
        if (checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) return watch()
        read("before")
        requestPermissions(arrayOf(permission), 1)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) watch() else Log.i(TAG, "not allowed")
    }

    override fun onDestroy() {
        contentResolver.unregisterContentObserver(changes)
        others.forEach(contentResolver::unregisterContentObserver)
        super.onDestroy()
    }

    private fun watch() {
        intent.getStringExtra("ask")?.let(::ask)
        for (path in listOf("entries", "days", "supplements")) contentResolver.registerContentObserver(Uri.parse("content://$diary.stats/$path"), false, object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { Log.i(TAG, "heard: $path") }
        }.also { others += it })
        if (intent.hasExtra("ask")) return
        read("allowed")
        contentResolver.registerContentObserver(uri, false, changes)
    }

    /** One line for each row, of which only the first and the last when there are many, and then how many there were. */
    private fun ask(what: String) {
        val said = try {
            contentResolver.query(Uri.parse("content://$diary.stats$what"), null, null, null, null)?.use {
                while (it.moveToNext()) if (it.count <= 12 || it.isFirst || it.isLast) Log.i(TAG, "row: ${it.getString(0)}")
                JSONObject().put("rows", it.count).put("v", it.extras.getInt("v")).put("updatedAt", it.extras.getString("updatedAt"))
            }.toString()
        } catch (e: SecurityException) {
            "refused"
        } catch (e: IllegalArgumentException) {
            "wrong: ${e.message}"
        }
        Log.i(TAG, "answer: $said")
    }

    private fun read(why: String) {
        val said = try {
            contentResolver.query(uri, null, null, null, null)?.use { if (it.moveToFirst()) JSONObject(it.getString(0)) else null }?.let {
                val days = it.getJSONArray("days")
                JSONObject().put("v", it.getInt("v")).put("updatedAt", it.getString("updatedAt")).put("date", it.getString("date")).put("days", days.length())
                    .put("today", days.getJSONObject(days.length() - 1)).put("yesterday", days.getJSONObject(days.length() - 2)).put("targets", it.getJSONObject("targets")).put("size", it.toString().length)
            } ?: "nothing"
        } catch (_: SecurityException) {
            "refused"
        }
        Log.i(TAG, "$why: $said")
    }
}
