package app.fooddiary.health

import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.units.Mass
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

/** Yesterday: 5,000 + 3,000 steps, asleep 23:30 to 07:00 and again 15:00 to 16:00, weighed 80.0 then 79.4 kg. */
class SeedActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycleScope.launch {
            try {
                val day = LocalDate.now().minusDays(1)
                val zone = ZoneId.systemDefault()
                fun at(d: LocalDate, h: Int, m: Int = 0) = d.atTime(h, m).atZone(zone)
                fun off(d: LocalDate, h: Int, m: Int = 0) = at(d, h, m).offset
                val by = Metadata.manualEntry()
                HealthConnectClient.getOrCreate(this@SeedActivity).insertRecords(
                    listOf(
                        StepsRecord(at(day, 9).toInstant(), off(day, 9), at(day, 10).toInstant(), off(day, 10), 5000, by),
                        StepsRecord(at(day, 17).toInstant(), off(day, 17), at(day, 18).toInstant(), off(day, 18), 3000, by),
                        SleepSessionRecord(at(day.minusDays(1), 23, 30).toInstant(), off(day.minusDays(1), 23, 30), at(day, 7).toInstant(), off(day, 7), by),
                        SleepSessionRecord(at(day, 15).toInstant(), off(day, 15), at(day, 16).toInstant(), off(day, 16), by),
                        WeightRecord(at(day, 8).toInstant(), off(day, 8), Mass.kilograms(80.0), by),
                        WeightRecord(at(day, 20).toInstant(), off(day, 20), Mass.kilograms(79.4), by),
                    ),
                )
                Log.i("FoodDiaryHealth", "seeded")
            } catch (e: Exception) {
                Log.e("FoodDiaryHealth", "seed failed", e)
            }
        }
    }
}
