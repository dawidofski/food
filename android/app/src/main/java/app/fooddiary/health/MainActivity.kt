package app.fooddiary.health

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.util.UUID

private const val PROVIDER = "com.google.android.apps.healthdata"

/** Opened, it reads Health Connect and opens the food diary with what it found. It shows a screen only when it cannot. */
class MainActivity : ComponentActivity() {
    private var working: Job? = null

    private val ask = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) { granted ->
        if (granted.any { it in PERMISSIONS }) sync() else say(R.string.refused, R.string.settings) { openHealthConnect() }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        start()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        start()
    }

    private fun start() {
        when (HealthConnectClient.getSdkStatus(this, PROVIDER)) {
            HealthConnectClient.SDK_UNAVAILABLE -> say(R.string.unavailable)
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
                say(R.string.needs_update, R.string.settings) { open(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$PROVIDER"))) }
            else -> sync()
        }
    }

    private fun sync() {
        if (working?.isActive == true) return
        say(R.string.reading)
        working = lifecycleScope.launch {
            try {
                val client = HealthConnectClient.getOrCreate(this@MainActivity)
                val granted = client.permissionController.getGrantedPermissions()
                if (granted.none { it in PERMISSIONS }) {
                    say(R.string.why, R.string.allow) { ask.launch(PERMISSIONS) }
                    return@launch
                }
                val readings = readHealth(client, granted)
                if (BuildConfig.DEBUG) Log.i("FoodDiaryHealth", "readings $readings")
                // How much, never the figures themselves.
                Log.i("FoodDiaryHealth", "found ${readings.getJSONArray("days").length()} days, ${readings.getJSONArray("weights").length()} weights and ${readings.getJSONArray("activities").length()} activities")
                openDiary(diaryAddress(token(), readings))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w("FoodDiaryHealth", "could not read", e)
                say(R.string.failed, R.string.allow) { start() }
            }
        }
    }

    /**
     * The installed food diary first, then Chrome, then whatever opens web pages. The diary's data lives in Chrome, so
     * another browser would show an empty one.
     */
    private fun openDiary(address: String) {
        val view = Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val installed = packageManager.queryIntentActivities(view, PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }.firstOrNull { it.startsWith("org.chromium.webapk") }
        for (target in listOfNotNull(installed, "com.android.chrome")) {
            if (open(Intent(view).setPackage(target))) return finishAndRemoveTask()
        }
        if (open(view)) finishAndRemoveTask() else say(R.string.no_browser)
    }

    private fun open(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

    private fun openHealthConnect() {
        open(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))
    }

    /** Made once per install. The food diary asks about it one time, so a web page cannot pass itself off as this app. */
    private fun token(): String {
        val kept = getSharedPreferences("pair", Context.MODE_PRIVATE)
        return kept.getString("token", null) ?: UUID.randomUUID().toString().also { kept.edit().putString("token", it).apply() }
    }

    private fun say(text: Int, button: Int? = null, onTap: () -> Unit = {}) {
        val pad = (24 * resources.displayMetrics.density).toInt()
        setContentView(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(pad, pad, pad, pad)
                addView(TextView(context).apply { setText(text); textSize = 18f }, LinearLayout.LayoutParams(MATCH_PARENT, -2))
                if (button != null) {
                    addView(
                        Button(context).apply { setText(button); setOnClickListener { onTap() } },
                        LinearLayout.LayoutParams(MATCH_PARENT, -2).apply { topMargin = pad },
                    )
                }
            },
        )
    }
}
