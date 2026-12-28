package app.fooddiary

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.net.Uri
import android.os.Bundle
import android.util.Log
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeParseException

/** How long another app can still learn that an entry was erased altogether. */
private const val ERASED_FOR_MS = 90L * 24 * 3600 * 1000

/**
 * The copy of the diary's history that other apps read, one row for each entry, supplement and day. The page works the rows
 * out and sends those that changed (`src/state/shareHistory.ts`); they are handed out as they came, also while the app is
 * closed.
 */
object History {
    val KINDS = setOf("entries", "supplements", "days")
    fun uri(context: Context, kind: String): Uri = Uri.parse("content://${context.packageName}.stats/$kind")

    private class Store(context: Context) : SQLiteOpenHelper(context, "history.db", null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
            // `changed` is when the row came in. `sum` is null for a row that was erased, of which only the id is left.
            db.execSQL("CREATE TABLE shared (kind TEXT NOT NULL, id TEXT NOT NULL, date TEXT NOT NULL, at INTEGER NOT NULL, sum TEXT, changed INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (kind, id))")
            db.execSQL("CREATE INDEX by_date ON shared (kind, date, at)")
            db.execSQL("CREATE INDEX by_change ON shared (kind, changed)")
            db.execSQL("CREATE TABLE told (kind TEXT PRIMARY KEY, at INTEGER NOT NULL)")
        }

        override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit
    }

    private var store: Store? = null
    private fun db(context: Context): SQLiteDatabase = (store ?: Store(context.applicationContext).also { store = it }).writableDatabase

    private fun number(db: SQLiteDatabase, sql: String, kind: String): Long? =
        db.rawQuery(sql, arrayOf(kind)).use { if (it.moveToFirst() && !it.isNull(0)) it.getLong(0) else null }

    private fun toldAt(db: SQLiteDatabase, kind: String) = number(db, "SELECT at FROM told WHERE kind = ?", kind)

    /** The sum of every row here, by its id. */
    @Synchronized
    fun have(context: Context, kind: String): JSONObject {
        require(kind in KINDS)
        val sums = JSONObject()
        db(context).rawQuery("SELECT id, sum FROM shared WHERE kind = ? AND sum IS NOT NULL", arrayOf(kind)).use { while (it.moveToNext()) sums.put(it.getString(0), it.getString(1)) }
        return sums
    }

    @Synchronized
    fun take(context: Context, data: JSONObject) {
        val kind = data.getString("kind")
        require(kind in KINDS)
        val rows = data.getJSONArray("rows")
        val gone = data.getJSONArray("gone")
        val db = db(context)
        db.beginTransaction()
        try {
            // Never earlier than a moment already given out, even when the clock was set back: a reader asks for what came after the last one.
            val now = maxOf(System.currentTimeMillis(), (toldAt(db, kind) ?: 0) + 1, number(db, "SELECT MAX(changed) FROM shared WHERE kind = ?", kind) ?: 0)
            for (i in 0 until rows.length()) {
                val r = rows.getJSONObject(i)
                put(db, kind, r.getString("id"), r.getString("date"), r.getLong("at"), r.getString("sum"), now, r.getString("json"))
            }
            for (i in 0 until gone.length()) {
                val id = gone.getString(i)
                if (kind == "entries") put(db, kind, id, "", 0, null, now, JSONObject().put("v", 1).put("id", id).put("state", "deleted").toString())
                else db.delete("shared", "kind = ? AND id = ?", arrayOf(kind, id))
            }
            db.delete("shared", "kind = ? AND sum IS NULL AND changed < ?", arrayOf(kind, (now - ERASED_FOR_MS).toString()))
            if (data.getBoolean("done")) db.insertWithOnConflict("told", null, ContentValues().apply { put("kind", kind); put("at", now) }, SQLiteDatabase.CONFLICT_REPLACE)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        if (rows.length() + gone.length() == 0) return
        Log.i(TAG, "history for other apps: $kind, ${rows.length()} new or changed, ${gone.length()} gone")
        context.contentResolver.notifyChange(uri(context, kind), null)
    }

    private fun put(db: SQLiteDatabase, kind: String, id: String, date: String, at: Long, sum: String?, changed: Long, json: String) {
        val row = ContentValues().apply {
            put("kind", kind); put("id", id); put("date", date); put("at", at); put("sum", sum); put("changed", changed); put("json", json)
        }
        db.insertWithOnConflict("shared", null, row, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun moment(at: Long): String = Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toOffsetDateTime().toString()

    /**
     * What `/entries`, `/supplements` and `/days` answer. A wrong date or moment is refused, so that a mistake does not read as
     * an empty diary. `updatedAt` is also in the extras, for an answer with no rows; it is missing until the page has sent all.
     */
    @Synchronized
    fun read(context: Context, kind: String, uri: Uri): Cursor {
        val from = day(uri, "from")
        val to = day(uri, "to")
        // A plus sign that was not encoded arrives as a space.
        val since = asked(uri, "changedSince") { OffsetDateTime.parse(it.replace(' ', '+')).toInstant().toEpochMilli() }
        require(since == null || kind == "entries") { "changedSince is only for /entries" }
        val where = StringBuilder("kind = ?")
        val with = mutableListOf(kind)
        // An erased row has no day left, so it is told to whoever asks for changes, whatever the days.
        val or = if (since != null) " OR sum IS NULL" else ""
        if (since == null) where.append(" AND sum IS NOT NULL")
        if (from != null) { where.append(" AND (date >= ?$or)"); with += from }
        if (to != null) { where.append(" AND (date <= ?$or)"); with += to }
        if (since != null) where.append(" AND changed > $since")
        val db = db(context)
        val updatedAt = toldAt(db, kind)?.let(::moment)
        val rows = MatrixCursor(arrayOf("json", "changedAt", "updatedAt"))
        db.rawQuery("SELECT json, changed FROM shared WHERE $where ORDER BY date, at, id", with.toTypedArray()).use {
            while (it.moveToNext()) rows.addRow(arrayOf(it.getString(0), moment(it.getLong(1)), updatedAt))
        }
        rows.extras = Bundle().apply { putInt("v", 1); updatedAt?.let { putString("updatedAt", it) } }
        rows.setNotificationUri(context.contentResolver, uri(context, kind))
        return rows
    }

    private fun day(uri: Uri, name: String): String? = asked(uri, name) { LocalDate.parse(it).toString() }

    /** Only some kinds of error reach the app that asked; this is one of them. */
    private fun <T> asked(uri: Uri, name: String, parse: (String) -> T): T? = uri.getQueryParameter(name)?.let {
        try {
            parse(it)
        } catch (_: DateTimeParseException) {
            throw IllegalArgumentException("$name is not a ${if (name == "changedSince") "moment like 2026-12-28T13:05:00+01:00" else "day like 2026-12-28"}: $it")
        }
    }
}
