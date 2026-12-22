package app.fooddiary.health

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

/** What Health Connect shows when someone asks why this app wants their data. */
class PrivacyActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (24 * resources.displayMetrics.density).toInt()
        setContentView(TextView(this).apply { setText(R.string.why); textSize = 18f; setPadding(pad, pad * 3, pad, pad) })
    }
}
