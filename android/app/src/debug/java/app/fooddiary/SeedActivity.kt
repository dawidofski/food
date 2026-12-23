package app.fooddiary

import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.units.Energy
import androidx.health.connect.client.units.Length
import androidx.health.connect.client.units.Mass
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

/**
 * Yesterday: 5,000 + 3,000 steps, in bed 23:30 to 07:20 with 20 minutes awake and again 15:00 to 16:00, weighed 80.0 then
 * 79.4 kg, a walk from 17:00 to 18:00 of 2,400 m and 210 kcal with a heart rate of 100, and of 150 for its last 12 minutes. The energy covers one hour, so there is no day's burn.
 */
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
                val client = HealthConnectClient.getOrCreate(this@SeedActivity)
                client.insertRecords(
                    listOf(
                        StepsRecord(at(day, 9).toInstant(), off(day, 9), at(day, 10).toInstant(), off(day, 10), 5000, by),
                        StepsRecord(at(day, 17).toInstant(), off(day, 17), at(day, 18).toInstant(), off(day, 18), 3000, by),
                        SleepSessionRecord(
                            at(day.minusDays(1), 23, 30).toInstant(), off(day.minusDays(1), 23, 30), at(day, 7, 20).toInstant(), off(day, 7, 20), by,
                            stages = listOf(
                                SleepSessionRecord.Stage(at(day.minusDays(1), 23, 30).toInstant(), at(day, 3, 30).toInstant(), SleepSessionRecord.STAGE_TYPE_LIGHT),
                                SleepSessionRecord.Stage(at(day, 3, 30).toInstant(), at(day, 3, 50).toInstant(), SleepSessionRecord.STAGE_TYPE_AWAKE),
                                SleepSessionRecord.Stage(at(day, 3, 50).toInstant(), at(day, 5, 20).toInstant(), SleepSessionRecord.STAGE_TYPE_DEEP),
                                SleepSessionRecord.Stage(at(day, 5, 20).toInstant(), at(day, 7, 20).toInstant(), SleepSessionRecord.STAGE_TYPE_REM),
                            ),
                        ),
                        SleepSessionRecord(at(day, 15).toInstant(), off(day, 15), at(day, 16).toInstant(), off(day, 16), by),
                        ExerciseSessionRecord(at(day, 17).toInstant(), off(day, 17), at(day, 18).toInstant(), off(day, 18), by, ExerciseSessionRecord.EXERCISE_TYPE_WALKING, "Evening walk"),
                        // Nothing recorded its energy, so none may be passed on.
                        ExerciseSessionRecord(at(day, 12).toInstant(), off(day, 12), at(day, 13).toInstant(), off(day, 13), by, ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING, "Unmeasured"),
                        DistanceRecord(at(day, 17).toInstant(), off(day, 17), at(day, 18).toInstant(), off(day, 18), Length.meters(2400.0), by),
                        TotalCaloriesBurnedRecord(at(day, 17).toInstant(), off(day, 17), at(day, 18).toInstant(), off(day, 18), Energy.kilocalories(210.0), by),
                        HeartRateRecord(at(day, 17).toInstant(), off(day, 17), at(day, 18).toInstant(), off(day, 18), (0 until 60).map { HeartRateRecord.Sample(at(day, 17, it).toInstant(), if (it < 48) 100 else 150) }, by),
                        WeightRecord(at(day, 8).toInstant(), off(day, 8), Mass.kilograms(80.0), by),
                        WeightRecord(at(day, 20).toInstant(), off(day, 20), Mass.kilograms(79.4), by),
                    ),
                )
                // Health Connect counts an app it has just met in its totals only after a moment. How long is worth knowing.
                val began = SystemClock.elapsedRealtime()
                val whole = AggregateRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(day.atStartOfDay(), day.plusDays(1).atStartOfDay()))
                while (client.aggregate(whole)[StepsRecord.COUNT_TOTAL] != 8000L) {
                    if (SystemClock.elapsedRealtime() - began > 60_000) throw IllegalStateException("the steps are not in the totals after a minute")
                    delay(200)
                }
                Log.i(TAG, "seeded, and in the totals after ${SystemClock.elapsedRealtime() - began} ms")
            } catch (e: Exception) {
                Log.e(TAG, "seed failed", e)
            }
        }
    }
}
