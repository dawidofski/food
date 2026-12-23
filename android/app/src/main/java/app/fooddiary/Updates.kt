package app.fooddiary

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** A newer version could not be found out about, fetched or used. The message may be shown. */
class NoUpdate(message: String) : Exception(message)

/** Fetches a newer version of this app from the page it is published on, and hands it to Android to install over this one. */
class Updates(private val app: MainActivity, private val progress: (Double) -> Unit) {
    /** ".../releases/tag/android" is the page; the files on it are under ".../releases/download/android/". */
    private val files = BuildConfig.UPDATES_URL.replace("/releases/tag/", "/releases/download/")
    private val folder get() = File(app.cacheDir, "updates")

    /** The number of the newest version. */
    suspend fun newest(): Int = withContext(Dispatchers.IO) {
        fetch("version.txt") { it.inputStream.bufferedReader().readText() }.trim().toIntOrNull() ?: throw NoUpdate("the download page did not say which version is newest")
    }

    /** "allow" when the person must first let this app install others, "asked" once Android has the new version. */
    suspend fun install(): String {
        if (!app.packageManager.canRequestPackageInstalls()) {
            if (!app.start(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}")))) throw NoUpdate("this phone does not let an app update itself")
            return "allow"
        }
        val apk = File(folder, "food-diary.apk")
        withContext(Dispatchers.IO) {
            folder.deleteRecursively()
            folder.mkdirs()
            fetch(apk.name) { save(it, apk) }
            // Android checks the signature itself. This only finds out early, and in words, that the file is not what was meant.
            val found = app.packageManager.getPackageArchiveInfo(apk.path, 0)
            val version = found?.longVersionCode ?: 0L
            Log.i(TAG, "fetched version $version of ${found?.packageName}")
            if (found?.packageName != app.packageName || version < BuildConfig.VERSION_CODE) throw NoUpdate("the file that came is not a newer version of this app")
        }
        val uri = FileProvider.getUriForFile(app, "${app.packageName}.files", apk)
        if (!app.start(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))) throw NoUpdate("Android did not open the new version")
        return "asked"
    }

    private suspend fun save(from: HttpURLConnection, to: File) {
        val whole = from.contentLengthLong
        var done = 0L
        var told = 0L
        to.outputStream().use { out ->
            from.inputStream.use { input ->
                val part = ByteArray(1 shl 16)
                while (true) {
                    val n = input.read(part)
                    if (n < 0) break
                    out.write(part, 0, n)
                    done += n
                    if (whole > 0 && (done - told) * 50 > whole) {
                        told = done
                        withContext(Dispatchers.Main) { progress(done.toDouble() / whole) }
                    }
                }
            }
        }
        if (whole > 0 && done != whole) throw NoUpdate("the download stopped halfway")
    }

    private suspend fun <T> fetch(name: String, use: suspend (HttpURLConnection) -> T): T {
        if (files.isEmpty()) throw NoUpdate("this version does not know where newer ones are")
        val c = URL("$files/$name").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 15_000
            c.readTimeout = 30_000
            c.useCaches = false
            if (c.responseCode != 200) throw NoUpdate("the download page answered ${c.responseCode}")
            return use(c)
        } catch (e: IOException) {
            Log.w(TAG, "$name could not be fetched", e)
            throw NoUpdate("the download page could not be reached")
        } finally {
            c.disconnect()
        }
    }
}
