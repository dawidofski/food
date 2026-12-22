package app.fooddiary.health

import android.util.Base64
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId

/** Health Connect gives an app at most the 30 days before it was first allowed in, without a further permission. */
private const val DAYS = 30L

private val AWAKE = setOf(SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED, SleepSessionRecord.STAGE_TYPE_OUT_OF_BED)

/** The length of a sleep without the time awake, when the watch recorded stages; otherwise from start to end. */
private fun minutesAsleep(s: SleepSessionRecord): Long {
    val awake = s.stages.filter { it.stage in AWAKE }.sumOf { Duration.between(it.startTime, it.endTime).toMinutes() }
    return Duration.between(s.startTime, s.endTime).toMinutes() - awake
}

val STEPS = HealthPermission.getReadPermission(StepsRecord::class)
val SLEEP = HealthPermission.getReadPermission(SleepSessionRecord::class)
val WEIGHT = HealthPermission.getReadPermission(WeightRecord::class)
val PERMISSIONS = setOf(STEPS, SLEEP, WEIGHT)

/**
 * Steps, minutes asleep and weight per day, as the JSON the food diary reads:
 * `{"v":1,"days":[["2026-12-01",8123,432]],"weights":[["2026-12-01",80.1]],"no":[]}`. An unknown figure is null, never 0;
 * `no` names what this app has not been allowed to read.
 *
 * Steps are Health Connect's own total, which counts a walk once when both a watch and a phone recorded it. Sleep is the
 * longest one that ended that day, so a siesta does not make a night look longer.
 */
suspend fun readHealth(client: HealthConnectClient, granted: Set<String>, today: LocalDate = LocalDate.now()): JSONObject {
    val zone = ZoneId.systemDefault()
    val first = today.minusDays(DAYS - 1)
    val steps = mutableMapOf<LocalDate, Long>()
    val sleep = mutableMapOf<LocalDate, Long>()
    val weights = sortedMapOf<LocalDate, Double>()

    if (STEPS in granted) {
        client.aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(
                metrics = setOf(StepsRecord.COUNT_TOTAL),
                timeRangeFilter = TimeRangeFilter.between(first.atStartOfDay(), today.plusDays(1).atStartOfDay()),
                timeRangeSlicer = Period.ofDays(1),
            ),
        ).forEach { d -> d.result[StepsRecord.COUNT_TOTAL]?.takeIf { it > 0 }?.let { steps[d.startTime.toLocalDate()] = it } }
    }
    if (SLEEP in granted) {
        client.readRecords(
            ReadRecordsRequest(
                recordType = SleepSessionRecord::class,
                timeRangeFilter = TimeRangeFilter.between(first.atStartOfDay(zone).toInstant(), today.plusDays(1).atStartOfDay(zone).toInstant()),
            ),
        ).records.forEach { s ->
            val day = s.endTime.atZone(s.endZoneOffset ?: zone).toLocalDate()
            val asleep = minutesAsleep(s)
            if (asleep > (sleep[day] ?: 0)) sleep[day] = asleep
        }
    }
    if (WEIGHT in granted) {
        // Oldest first, so the last weigh-in of a day is the one that stays.
        client.readRecords(
            ReadRecordsRequest(
                recordType = WeightRecord::class,
                timeRangeFilter = TimeRangeFilter.between(first.atStartOfDay(zone).toInstant(), today.plusDays(1).atStartOfDay(zone).toInstant()),
            ),
        ).records.sortedBy { it.time }.forEach { w ->
            weights[w.time.atZone(w.zoneOffset ?: zone).toLocalDate()] = w.weight.inKilograms
        }
    }

    val days = JSONArray()
    (steps.keys + sleep.keys).sorted().forEach { d ->
        days.put(JSONArray().put(d.toString()).put(steps[d] ?: JSONObject.NULL).put(sleep[d] ?: JSONObject.NULL))
    }
    val kilos = JSONArray()
    weights.forEach { (d, kg) -> kilos.put(JSONArray().put(d.toString()).put(Math.round(kg * 10) / 10.0)) }
    val no = JSONArray(listOf("steps" to STEPS, "sleep" to SLEEP, "weight" to WEIGHT).filter { it.second !in granted }.map { it.first })
    return JSONObject().put("v", 1).put("days", days).put("weights", kilos).put("no", no)
}

/** The figures go after the `#`, which a browser keeps to itself and never sends to a server. */
fun diaryAddress(token: String, readings: JSONObject): String {
    val body = Base64.encodeToString(readings.toString().toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    return "${BuildConfig.APP_URL}#health=$token.$body"
}
