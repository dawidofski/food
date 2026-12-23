package app.fooddiary.health

import android.util.Base64
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.aggregate.AggregationResult
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.FloorsClimbedRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.Vo2MaxRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.reflect.KClass

/** Health Connect gives an app at most the 30 days before it was first allowed in, without a further permission. */
private const val DAYS = 30L

/** A day's total energy is passed on only when records of it cover at least this much of the day. */
private val WHOLE_DAY: Duration = Duration.ofHours(20)

private val AWAKE = setOf(SleepSessionRecord.STAGE_TYPE_AWAKE, SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED, SleepSessionRecord.STAGE_TYPE_OUT_OF_BED)

private fun minutesIn(s: SleepSessionRecord, stages: Set<Int>): Long =
    s.stages.filter { it.stage in stages }.sumOf { Duration.between(it.startTime, it.endTime).toMinutes() }

/** The length of a sleep without the time awake, when the watch recorded stages; otherwise from start to end. */
private fun minutesAsleep(s: SleepSessionRecord): Long = Duration.between(s.startTime, s.endTime).toMinutes() - minutesIn(s, AWAKE)

private fun read(type: KClass<out Record>) = HealthPermission.getReadPermission(type)

/** What is asked for, under the names the food diary uses to say what it may not read. */
private val KINDS: Map<String, Set<String>> = linkedMapOf(
    "steps" to setOf(read(StepsRecord::class)),
    "sleep" to setOf(read(SleepSessionRecord::class)),
    "weight" to setOf(read(WeightRecord::class)),
    "exercise" to setOf(read(ExerciseSessionRecord::class), read(DistanceRecord::class), read(FloorsClimbedRecord::class)),
    "energy" to setOf(read(ActiveCaloriesBurnedRecord::class), read(TotalCaloriesBurnedRecord::class)),
    "heart" to setOf(read(HeartRateRecord::class), read(RestingHeartRateRecord::class), read(HeartRateVariabilityRmssdRecord::class)),
    "body" to setOf(read(BloodPressureRecord::class), read(OxygenSaturationRecord::class), read(Vo2MaxRecord::class), read(BodyFatRecord::class)),
)
val PERMISSIONS: Set<String> = KINDS.values.flatten().toSet()

/**
 * The last 30 days as the JSON the food diary reads: `{"v":2,"days":[{"date":"2026-12-01","steps":8123,…}],
 * "weights":[["2026-12-01",80.1]],"activities":[{"start":…,"end":…,"type":79,…}],"no":[]}`. An unknown figure is left out,
 * never 0; `no` names what this app has not been allowed to read in full.
 *
 * Steps, distance, floors and energy are Health Connect's own totals, which count a walk once when both a watch and a
 * phone recorded it. Sleep is the longest one that ended that day, so a siesta does not make a night look longer.
 */
suspend fun readHealth(client: HealthConnectClient, granted: Set<String>, today: LocalDate = LocalDate.now()): JSONObject {
    val zone = ZoneId.systemDefault()
    val first = today.minusDays(DAYS - 1)
    val all = TimeRangeFilter.between(first.atStartOfDay(zone).toInstant(), today.plusDays(1).atStartOfDay(zone).toInstant())
    val days = sortedMapOf<LocalDate, JSONObject>()
    fun put(d: LocalDate, key: String, value: Number) {
        days.getOrPut(d) { JSONObject().put("date", d.toString()) }.put(key, value)
    }
    fun may(type: KClass<out Record>) = read(type) in granted
    fun dayOf(at: Instant, offset: ZoneOffset?): LocalDate = at.atZone(offset ?: zone).toLocalDate()

    suspend fun <T : Record> records(type: KClass<T>): List<T> {
        if (!may(type)) return emptyList()
        val out = mutableListOf<T>()
        var page: String? = null
        do {
            val answer = client.readRecords(ReadRecordsRequest(recordType = type, timeRangeFilter = all, pageToken = page))
            out += answer.records
            page = answer.pageToken
        } while (!page.isNullOrEmpty())
        return out
    }

    // The days whose energy was recorded round the clock. For the others Health Connect may fill the gaps with a guess at
    // resting energy, which is not a day's burn.
    val burnt = records(TotalCaloriesBurnedRecord::class).map { it.startTime to it.endTime }
    val covered = wholeDays(burnt, first, today, zone)

    val metrics = buildSet<AggregateMetric<*>> {
        if (may(StepsRecord::class)) add(StepsRecord.COUNT_TOTAL)
        if (may(DistanceRecord::class)) add(DistanceRecord.DISTANCE_TOTAL)
        if (may(FloorsClimbedRecord::class)) add(FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL)
        if (may(ActiveCaloriesBurnedRecord::class)) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
        if (may(TotalCaloriesBurnedRecord::class)) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
        if (may(HeartRateRecord::class)) { add(HeartRateRecord.BPM_AVG); add(HeartRateRecord.BPM_MAX) }
        if (may(RestingHeartRateRecord::class)) add(RestingHeartRateRecord.BPM_AVG)
    }
    if (metrics.isNotEmpty()) {
        client.aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(
                metrics = metrics,
                timeRangeFilter = TimeRangeFilter.between(first.atStartOfDay(), today.plusDays(1).atStartOfDay()),
                timeRangeSlicer = Period.ofDays(1),
            ),
        ).forEach { slice ->
            val d = slice.startTime.toLocalDate()
            fun keep(key: String, value: Number?) { if (value != null && value.toDouble() > 0) put(d, key, Math.round(value.toDouble())) }
            keep("steps", slice.result[StepsRecord.COUNT_TOTAL])
            keep("distanceM", slice.result[DistanceRecord.DISTANCE_TOTAL]?.inMeters)
            keep("floors", slice.result[FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL])
            keep("activeKcal", slice.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories)
            if (d in covered) keep("energyBurnedKcal", slice.result[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories)
            keep("avgHr", slice.result[HeartRateRecord.BPM_AVG])
            keep("maxHr", slice.result[HeartRateRecord.BPM_MAX])
            keep("restingHr", slice.result[RestingHeartRateRecord.BPM_AVG])
        }
    }

    records(SleepSessionRecord::class).groupBy { dayOf(it.endTime, it.endZoneOffset) }.forEach { (d, sleeps) ->
        val night = sleeps.maxBy(::minutesAsleep)
        if (minutesAsleep(night) <= 0) return@forEach
        put(d, "sleepMinutes", minutesAsleep(night))
        minutesIn(night, setOf(SleepSessionRecord.STAGE_TYPE_DEEP)).takeIf { it > 0 }?.let { put(d, "deepMinutes", it) }
        minutesIn(night, setOf(SleepSessionRecord.STAGE_TYPE_REM)).takeIf { it > 0 }?.let { put(d, "remMinutes", it) }
    }

    // Read several times a day: the average. Taken now and then: the last one of the day.
    records(HeartRateVariabilityRmssdRecord::class).groupBy { dayOf(it.time, it.zoneOffset) }
        .forEach { (d, r) -> put(d, "hrvMs", Math.round(r.map { it.heartRateVariabilityMillis }.average())) }
    records(OxygenSaturationRecord::class).groupBy { dayOf(it.time, it.zoneOffset) }
        .forEach { (d, r) -> put(d, "spo2Pct", oneDecimal(r.map { it.percentage.value }.average())) }
    records(BloodPressureRecord::class).sortedBy { it.time }.forEach {
        val d = dayOf(it.time, it.zoneOffset)
        put(d, "systolic", Math.round(it.systolic.inMillimetersOfMercury))
        put(d, "diastolic", Math.round(it.diastolic.inMillimetersOfMercury))
    }
    records(Vo2MaxRecord::class).sortedBy { it.time }.forEach { put(dayOf(it.time, it.zoneOffset), "vo2max", oneDecimal(it.vo2MillilitersPerMinuteKilogram)) }
    records(BodyFatRecord::class).sortedBy { it.time }.forEach { put(dayOf(it.time, it.zoneOffset), "bodyFatPct", oneDecimal(it.percentage.value)) }

    val weights = sortedMapOf<LocalDate, Double>()
    records(WeightRecord::class).sortedBy { it.time }.forEach { weights[dayOf(it.time, it.zoneOffset)] = it.weight.inKilograms }

    val activities = JSONArray()
    records(ExerciseSessionRecord::class).forEach { activities.put(activity(client, it, burnt, ::may)) }

    return JSONObject()
        .put("v", 2)
        .put("days", JSONArray(days.values))
        .put("weights", JSONArray().apply { weights.forEach { (d, kg) -> put(JSONArray().put(d.toString()).put(oneDecimal(kg))) } })
        .put("activities", activities)
        .put("no", JSONArray(KINDS.filterValues { !granted.containsAll(it) }.keys))
}

/** One walk, run or workout with what was recorded while it lasted. */
private suspend fun activity(client: HealthConnectClient, s: ExerciseSessionRecord, burnt: List<Pair<Instant, Instant>>, may: (KClass<out Record>) -> Boolean): JSONObject {
    // Without energy recorded for most of it, the total may only be Health Connect's guess at resting energy.
    val measured = timeIn(burnt.sortedBy { it.first }, s.startTime, s.endTime).toMillis() * 10 >= Duration.between(s.startTime, s.endTime).toMillis() * 8
    val metrics = buildSet<AggregateMetric<*>> {
        if (may(StepsRecord::class)) add(StepsRecord.COUNT_TOTAL)
        if (may(DistanceRecord::class)) add(DistanceRecord.DISTANCE_TOTAL)
        if (measured && may(TotalCaloriesBurnedRecord::class)) add(TotalCaloriesBurnedRecord.ENERGY_TOTAL)
        if (may(ActiveCaloriesBurnedRecord::class)) add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
        if (may(HeartRateRecord::class)) add(HeartRateRecord.BPM_AVG)
    }
    val r: AggregationResult? = if (metrics.isEmpty() || s.endTime <= s.startTime) null
        else client.aggregate(AggregateRequest(metrics, TimeRangeFilter.between(s.startTime, s.endTime)))
    val out = JSONObject().put("start", s.startTime.toString()).put("end", s.endTime.toString()).put("type", s.exerciseType)
    s.title?.takeIf { it.isNotBlank() }?.let { out.put("title", it) }
    fun keep(key: String, value: Number?) { if (value != null && value.toDouble() > 0) out.put(key, Math.round(value.toDouble())) }
    keep("kcal", r?.get(TotalCaloriesBurnedRecord.ENERGY_TOTAL)?.inKilocalories?.takeIf { it > 0 } ?: r?.get(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)?.inKilocalories)
    keep("distanceM", r?.get(DistanceRecord.DISTANCE_TOTAL)?.inMeters)
    keep("steps", r?.get(StepsRecord.COUNT_TOTAL))
    keep("avgHr", r?.get(HeartRateRecord.BPM_AVG))
    return out
}

private fun oneDecimal(v: Double): Double = Math.round(v * 10) / 10.0

/** The finished days that these stretches of time cover for at least [WHOLE_DAY], overlaps counted once. */
internal fun wholeDays(spans: List<Pair<Instant, Instant>>, first: LocalDate, today: LocalDate, zone: ZoneId): Set<LocalDate> {
    val sorted = spans.sortedBy { it.first }
    return generateSequence(first) { it.plusDays(1) }.takeWhile { it < today }.filter { day ->
        val from = day.atStartOfDay(zone).toInstant()
        val to = day.plusDays(1).atStartOfDay(zone).toInstant()
        timeIn(sorted, from, to) >= WHOLE_DAY
    }.toSet()
}

/** How much of `from` to `to` these stretches cover, overlaps counted once. They must be sorted by their start. */
private fun timeIn(sorted: List<Pair<Instant, Instant>>, from: Instant, to: Instant): Duration {
    var upTo = from
    var sum = Duration.ZERO
    for ((a, b) in sorted) {
        val start = maxOf(a, upTo)
        val end = minOf(b, to)
        if (end > start) { sum += Duration.between(start, end); upTo = end }
    }
    return sum
}

/** The figures go after the `#`, which a browser keeps to itself and never sends to a server. */
fun diaryAddress(token: String, readings: JSONObject): String {
    val body = Base64.encodeToString(readings.toString().toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    return "${BuildConfig.APP_URL}#health=$token.$body"
}
