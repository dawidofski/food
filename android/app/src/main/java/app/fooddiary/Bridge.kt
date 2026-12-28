package app.fooddiary

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.health.connect.client.HealthConnectClient
import androidx.lifecycle.lifecycleScope
import app.fooddiary.widget.Widgets
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.FileNotFoundException

private const val PROVIDER = "com.google.android.apps.healthdata"

/** Something that did not work, under a name the page knows and in words it may show. */
private class Trouble(val kind: String, message: String) : Exception(message)

/**
 * What the page may ask of the phone (`src/state/native.ts`). Each request names one thing below and gets one answer. Only
 * the app's own pages are ever shown in the web view, so only they can ask.
 */
class Bridge(private val app: MainActivity, private val web: WebView) {
    private val speech = Speech(app) { say("speech", it) }
    private val updates = Updates(app) { say("update", it) }

    @JavascriptInterface
    fun post(message: String) {
        val m = JSONObject(message)
        val id = m.getInt("id")
        app.lifecycleScope.launch(Dispatchers.Main) {
            val reply = JSONObject().put("id", id)
            try {
                reply.put("value", answer(m.getString("what"), m.optJSONObject("data") ?: JSONObject()) ?: JSONObject.NULL)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val what = m.optString("what")
                Log.w(TAG, "$what did not work", e)
                reply.put("error", JSONObject().put("name", (e as? Trouble)?.kind ?: "OperationError").put("message", (e as? Trouble)?.message ?: (e as? NoUpdate)?.message ?: "the phone did not allow it"))
            }
            web.evaluateJavascript("window.fdNative&&fdNative($reply)", null)
        }
    }

    @JavascriptInterface
    fun dark(): Boolean = Look.phoneIsDark(app)

    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun updates(): String = BuildConfig.UPDATES_URL

    /**
     * The page's settings, held a second time (`src/state/keep.ts`): the web view writes its own copy only seconds later.
     * `commit` returns when it is on the disk, so what the page has saved can no longer be lost.
     */
    private val settings = app.getSharedPreferences("page", Context.MODE_PRIVATE)

    /** An empty answer means the page never handed any over. The entry without a name marks that it did. */
    @JavascriptInterface
    fun kept(): String = if (settings.contains("")) JSONObject(settings.all - "").toString() else ""

    @JavascriptInterface
    fun keepAll(all: String) {
        val given = JSONObject(all)
        val edit = settings.edit().clear().putString("", "")
        for (key in given.keys()) edit.putString(key, given.getString(key))
        edit.commit()
    }

    @JavascriptInterface
    fun keep(key: String, value: String) {
        settings.edit().putString(key, value).commit()
    }

    @JavascriptInterface
    fun forget(key: String) {
        settings.edit().remove(key).commit()
    }

    /** Tells the page something it did not ask for. `heard` is false when no page was there to hear it. */
    fun say(event: String, value: Any, heard: (Boolean) -> Unit = {}) {
        val message = JSONObject().put("event", event).put("value", value)
        web.evaluateJavascript("window.fdNative?(fdNative($message),1):0") { heard(it == "1") }
    }

    fun close() = speech.abort()

    private suspend fun answer(what: String, data: JSONObject): Any? = when (what) {
        "health.read" -> readFromHealth(data.optLong("hardFrom"))
        "health.allow" -> allowHealth()
        "health.settings" -> openHealthSettings()
        "file.pick" -> pickFile(data.getString("name"))
        "file.write" -> withContext(Dispatchers.IO) { writeFile(Uri.parse(data.getString("uri")), data.getString("text")) }
        "file.may" -> withContext(Dispatchers.IO) { mayWrite(Uri.parse(data.getString("uri"))) }
        "speech.start" -> listen(data.getString("lang"))
        "speech.stop" -> speech.stop()
        "speech.abort" -> speech.abort()
        "theme.set" -> {
            Look.choose(app, data.getString("pref"))
            app.paint(data.getBoolean("dark"))
        }
        "photos.forget" -> withContext(Dispatchers.IO) { app.photos().deleteRecursively() }.let { }
        "widget.set" -> withContext(Dispatchers.Default) { Widgets.keep(app, data) }
        "stats.set" -> withContext(Dispatchers.Default) { Stats.keep(app, data) }
        "history.have" -> withContext(Dispatchers.IO) { History.have(app, data.getString("kind")) }
        "history.set" -> withContext(Dispatchers.IO) { History.take(app, data) }
        "update.check" -> updates.newest()
        "update.install" -> updates.install()
        "widget.pin" -> Widgets.pin(app, data.getString("kind"))
        else -> throw Trouble("NotSupportedError", "this version of the app cannot do that")
    }.let { if (it == Unit) null else it }

    // Health Connect

    /** Null when it can be read, otherwise what the page calls the reason. */
    private fun healthMissing(): String? = when (HealthConnectClient.getSdkStatus(app, PROVIDER)) {
        HealthConnectClient.SDK_AVAILABLE -> null
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
        else -> "missing"
    }

    private suspend fun readFromHealth(hardFrom: Long): JSONObject {
        healthMissing()?.let { return JSONObject().put("state", it) }
        val client = HealthConnectClient.getOrCreate(app)
        val granted = client.permissionController.getGrantedPermissions()
        if (granted.none { it in PERMISSIONS }) return JSONObject().put("state", "refused")
        val readings = withContext(Dispatchers.IO) { readHealth(client, granted, hardFrom) }
        // How much, never the figures themselves.
        Log.i(TAG, "read ${readings.getJSONArray("days").length()} days, ${readings.getJSONArray("weights").length()} weights and ${readings.getJSONArray("activities").length()} activities")
        return JSONObject().put("state", "read").put("readings", readings)
    }

    private suspend fun allowHealth(): String {
        healthMissing()?.let { return it }
        val permissions = HealthConnectClient.getOrCreate(app).permissionController
        if (permissions.getGrantedPermissions().containsAll(PERMISSIONS)) return "allowed"
        app.health.ask(PERMISSIONS)
        return if (permissions.getGrantedPermissions().any { it in PERMISSIONS }) "allowed" else "refused"
    }

    private fun openHealthSettings() {
        val mine = Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS").putExtra(Intent.EXTRA_PACKAGE_NAME, app.packageName)
        if (!app.start(mine) && !app.start(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))) throw Trouble("NotFoundError", "Health Connect was not found on this phone")
    }

    // Files the person picked

    private suspend fun pickFile(name: String): JSONObject? {
        val uri = try {
            app.create.ask(name)
        } catch (_: ActivityNotFoundException) {
            throw Trouble("NotSupportedError", "this phone has no window to choose a file in")
        } ?: return null
        val keep = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        // Without this the leave to write would end when the app is closed. A place that does not offer it is found out by `mayWrite`.
        try { app.contentResolver.takePersistableUriPermission(uri, keep) } catch (e: SecurityException) { Log.w(TAG, "the place does not keep its leave", e) }
        return JSONObject().put("uri", uri.toString()).put("name", withContext(Dispatchers.IO) { nameOf(uri) } ?: name)
    }

    private fun nameOf(uri: Uri): String? = try {
        app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    } catch (_: Exception) {
        null
    }

    private fun mayWrite(uri: Uri): Boolean = app.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission } && nameOf(uri) != null

    private fun writeFile(uri: Uri, text: String) {
        val bytes = text.toByteArray()
        // Opening it to write empties it, so what is in it now is held until the new text is whole.
        val before = try { app.contentResolver.openInputStream(uri)?.use { it.readBytes() } } catch (_: Exception) { null }
        try {
            put(uri, bytes)
        } catch (e: Exception) {
            if (before != null && before.isNotEmpty()) try { put(uri, before) } catch (_: Exception) { Log.w(TAG, "the file as it was could not be put back") }
            throw e
        }
    }

    private fun put(uri: Uri, bytes: ByteArray) {
        try {
            val out = app.contentResolver.openOutputStream(uri, "wt") ?: throw FileNotFoundException()
            out.use { it.write(bytes) }
        } catch (_: FileNotFoundException) {
            throw Trouble("NotFoundError", "that file is not there any more")
        } catch (_: SecurityException) {
            throw Trouble("NotAllowedError", "the phone did not allow the write")
        }
        val size = try { app.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: -1 } catch (_: Exception) { -1 }
        if (size >= 0 && size != bytes.size.toLong()) throw Trouble("OperationError", "the write did not finish")
    }

    private suspend fun listen(lang: String) {
        if (!speech.isThere()) throw Trouble("NotSupportedError", "this phone has no speech service")
        if (!app.allowed(Manifest.permission.RECORD_AUDIO)) throw Trouble("NotAllowedError", "the microphone is not allowed")
        speech.start(lang)
    }
}
