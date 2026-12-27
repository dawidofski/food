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

/** Says in the log what it was given, then asks to be allowed and says it again. `diary` is the package to read from. */
class ReaderActivity : Activity() {
    private val diary by lazy { intent.getStringExtra("diary")!! }
    private val uri by lazy { Uri.parse("content://$diary.stats/summary") }
    private val changes = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = read("changed")
    }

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
        super.onDestroy()
    }

    private fun watch() {
        read("allowed")
        contentResolver.registerContentObserver(uri, false, changes)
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
