package app.fooddiary

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.DocumentsContract
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import app.fooddiary.widget.Widgets
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import java.io.File
import java.io.IOException

const val TAG = "FoodDiary"

/**
 * An address Google keeps out of use on the internet for exactly this. The page's files are answered from inside the
 * app, so nothing is fetched to show it, and the diary's storage belongs to this address in this app only.
 */
private const val HOST = WebViewAssetLoader.DEFAULT_DOMAIN
private const val HOME = "https://$HOST/food/"

/** When the page was closed by the system, to tell once from again and again. */
private val crashes = mutableListOf<Long>()

/** Opens straight on adding food, or on the barcode camera. */
const val LOG_FOOD = "app.fooddiary.LOG"
const val SCAN = "app.fooddiary.SCAN"

/** The food diary itself: the same pages as on the web, carried inside the app, with the phone's own abilities behind them. */
class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    private lateinit var foot: View
    private lateinit var web: WebView
    private lateinit var bridge: Bridge

    private val permissions = Asking(this, ActivityResultContracts.RequestMultiplePermissions())
    private val takePicture = Asking(this, ActivityResultContracts.TakePicture())
    private val open = Asking(this, ActivityResultContracts.StartActivityForResult())
    val create = Asking(this, ActivityResultContracts.CreateDocument("application/json")) { uri ->
        // Android ended the app behind the file window, so nobody is waiting: the empty file it made is of no use.
        if (uri != null) try { DocumentsContract.deleteDocument(contentResolver, uri) } catch (e: Exception) { Log.w(TAG, "an empty file was left", e) }
    }
    val health = Asking(this, PermissionController.createRequestPermissionResultContract())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        // Pictures of labels are only needed until they have been read. One just taken may still be on its way here.
        photos().listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 3_600_000 }?.forEach { it.delete() }
        window.isNavigationBarContrastEnforced = false
        root = FrameLayout(this)
        foot = View(this)
        root.addView(foot, FrameLayout.LayoutParams(MATCH_PARENT, 0, Gravity.BOTTOM))
        setContentView(root)
        // The page keeps clear of the status bar, the navigation bar, a camera hole and the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, all ->
            val bars = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val keys = all.getInsets(WindowInsetsCompat.Type.ime())
            web.layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT).apply { setMargins(bars.left, bars.top, bars.right, maxOf(bars.bottom, keys.bottom)) }
            foot.layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, bars.bottom, Gravity.BOTTOM)
            WindowInsetsCompat.CONSUMED
        }
        openPage(if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) wanted(intent) else null)
        paint(Look.isDark(this))
        // A sheet over the diary closes first, then an opened page in it (`src/ui/useAppBack.ts`). Then the app steps back without losing its place.
        onBackPressedDispatcher.addCallback(this) {
            web.evaluateJavascript("history.state!==null?(history.back(),1):window.fdBack&&fdBack()?1:0") { if (it != "1") moveTaskToBack(true) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val what = wanted(intent) ?: return
        bridge.say("do", what) { heard -> if (!heard) web.loadUrl("$HOME?do=$what") }
    }

    override fun onStart() {
        super.onStart()
        // The wallpaper may have been changed since the widgets were drawn.
        Widgets.redraw(this)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        paint(Look.isDark(this))
        bridge.say("theme", Look.phoneIsDark(this))
    }

    override fun onDestroy() {
        bridge.close()
        root.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    private fun wanted(intent: Intent?): String? = when (intent?.action) {
        LOG_FOOD -> "log"
        SCAN -> "scan"
        else -> null
    }

    /** The strips behind the phone's own bars take the colours of the page beside them. */
    fun paint(dark: Boolean) {
        root.setBackgroundColor(Color.parseColor(if (dark) "#1B1322" else "#EBF0EB"))
        web.setBackgroundColor(Color.parseColor(if (dark) "#1B1322" else "#EBF0EB"))
        foot.setBackgroundColor(Color.parseColor(if (dark) "#271C30" else "#FFFFFF"))
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun openPage(what: String?) {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web = WebView(this)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // The barcode camera's picture starts by itself.
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            // The size it has in Chrome. The page is laid out for that.
            textZoom = 100
        }
        web.webViewClient = Pages()
        web.webChromeClient = Asks()
        bridge = Bridge(this, web)
        web.addJavascriptInterface(bridge, "FoodDiaryAndroid")
        root.addView(web, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        web.loadUrl(if (what == null) HOME else "$HOME?do=$what")
    }

    private inner class Pages : WebViewClient() {
        private val files = WebViewAssetLoader.Builder().addPathHandler("/food/") { file(it) }.build()

        private fun file(path: String): WebResourceResponse {
            val name = path.ifEmpty { "index.html" }
            return try {
                WebResourceResponse(typeOf(name), if (typeOf(name).startsWith("text/") || name.endsWith(".json")) "utf-8" else null, 200, "OK", mapOf("Cache-Control" to "no-cache"), assets.open("www/$name"))
            } catch (_: IOException) {
                missing()
            }
        }

        private fun missing() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArray(0).inputStream())

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (request.url.host == HOST) files.shouldInterceptRequest(request.url) ?: missing() else null

        /** A link to anywhere else opens in the browser, so no other page ever stands where the app's abilities are. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.host == HOST) return false
            if (request.url.scheme == "https") start(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE))
            return true
        }

        /** Android took the page's memory back, or it crashed. What was stored is safe; the page is opened anew. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(TAG, "the page was closed by the system, crashed=${detail.didCrash()}")
            val now = SystemClock.elapsedRealtime()
            crashes.removeAll { it < now - 60_000 }
            crashes += now
            // A page that cannot stay up would otherwise be opened for ever.
            if (crashes.size > 3) { (view.parent as? FrameLayout)?.removeView(view); finish() } else recreate()
            return true
        }
    }

    private inner class Asks : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            lifecycleScope.launch {
                val camera = PermissionRequest.RESOURCE_VIDEO_CAPTURE
                val yes = try {
                    request.origin.host == HOST && camera in request.resources && allowed(Manifest.permission.CAMERA)
                } catch (e: IllegalStateException) {
                    Log.w(TAG, "the camera was asked for twice at once", e)
                    false
                }
                if (yes) request.grant(arrayOf(camera)) else request.deny()
            }
        }

        override fun onShowFileChooser(view: WebView, answer: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            lifecycleScope.launch {
                // Left unanswered, the page could never open a file again.
                var files: Array<Uri>? = null
                try { files = choose(params) } catch (e: Exception) { Log.w(TAG, "no file was chosen", e) } finally { answer.onReceiveValue(files) }
            }
            return true
        }

        override fun onConsoleMessage(m: ConsoleMessage): Boolean {
            if (BuildConfig.DEBUG) Log.i(TAG, "page: ${m.message()} (${m.sourceId()}:${m.lineNumber()})")
            return true
        }
    }

    fun photos() = File(cacheDir, "photos")

    private suspend fun choose(params: WebChromeClient.FileChooserParams): Array<Uri>? {
        val image = params.acceptTypes.any { it.startsWith("image/") }
        if (image && params.isCaptureEnabled && allowed(Manifest.permission.CAMERA)) {
            photos().deleteRecursively()
            val file = File(photos().apply { mkdirs() }, "label-${System.currentTimeMillis()}.jpg")
            val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
            return if (takePicture.ask(uri)) arrayOf(uri) else null
        }
        // By its kind a backup file is not always known as JSON, so every file can be chosen and the page checks what is in it.
        val pick = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(if (image) "image/*" else "*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
        val got = open.ask(pick).data ?: return null
        val several = got.clipData?.let { c -> (0 until c.itemCount).map { c.getItemAt(it).uri } }
        return (several ?: listOfNotNull(got.data)).toTypedArray().ifEmpty { null }
    }

    /** Whether the app may use this, asking the person if Android still lets it ask. */
    suspend fun allowed(permission: String): Boolean =
        checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED || permissions.ask(arrayOf(permission))[permission] == true

    fun start(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (e: ActivityNotFoundException) {
        false
    } catch (e: SecurityException) {
        false
    }
}

private fun typeOf(name: String): String = when (name.substringAfterLast('.', "")) {
    "html" -> "text/html"
    "js" -> "text/javascript"
    "css" -> "text/css"
    "json", "webmanifest" -> "application/json"
    "wasm" -> "application/wasm"
    "woff2" -> "font/woff2"
    "png" -> "image/png"
    "svg" -> "image/svg+xml"
    else -> "application/octet-stream"
}

/** Opens one of Android's own windows and waits for what the person did there. */
class Asking<I, O>(activity: ComponentActivity, contract: ActivityResultContract<I, O>, nobodyWaits: (O) -> Unit = {}) {
    private var waiting: CompletableDeferred<O>? = null
    private val launcher = activity.registerForActivityResult(contract) { answer ->
        val w = waiting
        waiting = null
        if (w != null) w.complete(answer) else nobodyWaits(answer)
    }

    suspend fun ask(input: I): O {
        waiting?.completeExceptionally(IllegalStateException("asked again before it was answered"))
        val w = CompletableDeferred<O>()
        waiting = w
        try {
            launcher.launch(input)
        } catch (e: ActivityNotFoundException) {
            waiting = null
            throw e
        }
        return w.await()
    }
}

/** Light or dark: what was chosen in the app's settings, or else what the phone is set to. */
object Look {
    fun phoneIsDark(context: Context): Boolean = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private fun kept(context: Context) = context.getSharedPreferences("look", Context.MODE_PRIVATE)
    /** Null when the app follows the phone. */
    fun chosenDark(context: Context): Boolean? = when (kept(context).getString("theme", "system")) { "dark" -> true; "light" -> false; else -> null }
    fun isDark(context: Context): Boolean = chosenDark(context) ?: phoneIsDark(context)
    fun choose(context: Context, theme: String) {
        if (kept(context).getString("theme", "system") == theme) return
        kept(context).edit().putString("theme", theme).apply()
    }
}
