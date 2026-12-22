package club.fantasyfitness.app

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import java.net.HttpURLConnection
import java.net.URL
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.reflect.KClass
import org.json.JSONArray
import org.json.JSONObject

/**
 * Periodic background health sync (WorkManager): uploads the last two local days of raw Health
 * Connect samples to `/api/ingest/native-raw`, where the server runs the same normalizer the app
 * runs. Read-only. Needs the Health Connect background-read permission, which the app asks for
 * once after the first foreground sync.
 */
class BackgroundHealthSyncWorker(context: Context, params: WorkerParameters) :
    CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val store = BackgroundSyncStore(applicationContext)
        val config = store.config() ?: return Result.success()
        val token = store.token() ?: return Result.success()
        val result =
            try {
                runSync(config, token)
            } catch (e: SecurityException) {
                "permission_denied"
            } catch (e: Exception) {
                "error"
            }
        store.recordRun(result)
        return Result.success()
    }

    private suspend fun runSync(config: BackgroundSyncStore.Config, token: String): String {
        if (HealthConnectClient.getSdkStatus(applicationContext) != HealthConnectClient.SDK_AVAILABLE) {
            return "health_connect_unavailable"
        }
        val client = HealthConnectClient.getOrCreate(applicationContext)
        val granted = client.permissionController.getGrantedPermissions()
        if (HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND !in granted) {
            return "no_background_permission"
        }

        val zone = runCatching { ZoneId.of(config.timeZone) }.getOrDefault(ZoneId.systemDefault())
        val resetHour = config.dayResetHour.coerceIn(0, 12)
        val now = Instant.now()
        // Start of yesterday's local day (at the league's reset hour), so both days are complete.
        val today = now.atZone(zone).minusHours(resetHour.toLong()).toLocalDate()
        val yesterday = today.minusDays(1)
        val windowStartLocal = yesterday.atTime(resetHour, 0)
        val windowStart = windowStartLocal.atZone(zone).toInstant()
        // Sleep is read from the evening before so the first day's night is complete.
        val sleepStart = windowStart.minus(Duration.ofHours(18))

        val steps = readSteps(client, windowStartLocal, LocalDateTime.ofInstant(now, zone), zone)
        val sleep = readSleep(client, sleepStart, now)
        val sessions =
            readAll(client, ExerciseSessionRecord::class, windowStart, now)
                .filter { !it.startTime.isBefore(windowStart) }
                .take(200)
        // Zone 2 counts only inside workouts, so heart rate is read only during each workout.
        val heartRate = JSONArray()
        for (session in sessions) {
            for (record in readAll(client, HeartRateRecord::class, session.startTime, session.endTime)) {
                for (sample in record.samples) {
                    if (heartRate.length() >= 20_000) break
                    if (sample.time.isBefore(session.startTime) || sample.time.isAfter(session.endTime)) continue
                    heartRate.put(
                        JSONObject()
                            .put("startDate", ISO.format(sample.time))
                            .put("value", sample.beatsPerMinute.toDouble())
                            .put("sourceName", sourceName(record.metadata))
                    )
                }
            }
        }
        val resting = JSONArray()
        for (record in readAll(client, RestingHeartRateRecord::class, windowStart, now).take(200)) {
            resting.put(
                JSONObject()
                    .put("startDate", ISO.format(record.time))
                    .put("value", record.beatsPerMinute.toDouble())
                    .put("sourceName", sourceName(record.metadata))
            )
        }

        val raw =
            JSONObject()
                .put("steps", steps)
                .put("sleep", sleep)
                .put("workouts", JSONArray(sessions.map(::workoutPayload)))
                .put("heartRate", heartRate)
                .put("restingHr", resting)
        val body =
            JSONObject()
                .put("source", "health_connect")
                .put("timeZone", zone.id)
                .put("dayResetHour", resetHour)
                .put("fromLocalDate", yesterday.toString())
                .put("raw", raw)
        return upload(config.apiBaseUrl, token, body)
    }

    private suspend fun readSteps(
        client: HealthConnectClient,
        start: LocalDateTime,
        end: LocalDateTime,
        zone: ZoneId,
    ): JSONArray {
        val buckets =
            client.aggregateGroupByPeriod(
                AggregateGroupByPeriodRequest(
                    metrics = setOf(StepsRecord.COUNT_TOTAL),
                    timeRangeFilter = TimeRangeFilter.between(start, end),
                    timeRangeSlicer = Period.ofDays(1),
                )
            )
        val out = JSONArray()
        for (bucket in buckets) {
            val count = bucket.result[StepsRecord.COUNT_TOTAL] ?: continue
            out.put(
                JSONObject()
                    .put("startDate", ISO.format(bucket.startTime.atZone(zone).toInstant()))
                    .put("endDate", ISO.format(bucket.endTime.atZone(zone).toInstant()))
                    .put("count", count)
            )
        }
        return out
    }

    /** Matches the foreground plugin: only sessions with stage data, stages named the same way. */
    private suspend fun readSleep(client: HealthConnectClient, start: Instant, end: Instant): JSONArray {
        val out = JSONArray()
        for (session in readAll(client, SleepSessionRecord::class, start, end)) {
            for (stage in session.stages) {
                val name = sleepStageName(stage.stage) ?: continue
                out.put(
                    JSONObject()
                        .put("startDate", ISO.format(stage.startTime))
                        .put("endDate", ISO.format(stage.endTime))
                        .put("stage", name)
                        .put("sourceName", sourceName(session.metadata))
                )
            }
        }
        return out
    }

    private fun workoutPayload(session: ExerciseSessionRecord): JSONObject =
        JSONObject()
            // Same ID the foreground plugin reports, so both paths update one stored workout.
            .put("externalId", session.metadata.id)
            .put("type", workoutTypeName(session.exerciseType))
            .put("startDate", ISO.format(session.startTime))
            .put("endDate", ISO.format(session.endTime))
            .put("durationSec", Duration.between(session.startTime, session.endTime).seconds)
            .put("sourceName", sourceName(session.metadata))

    private suspend fun <T : Record> readAll(
        client: HealthConnectClient,
        type: KClass<T>,
        start: Instant,
        end: Instant,
    ): List<T> {
        val records = mutableListOf<T>()
        var pageToken: String? = null
        do {
            val response =
                client.readRecords(
                    ReadRecordsRequest(
                        recordType = type,
                        timeRangeFilter = TimeRangeFilter.between(start, end),
                        pageToken = pageToken,
                    )
                )
            records += response.records
            pageToken = response.pageToken
        } while (pageToken != null && records.size < 5_000)
        return records
    }

    private fun upload(apiBaseUrl: String, token: String, body: JSONObject): String {
        val url = URL("$apiBaseUrl/api/ingest/native-raw")
        if (url.protocol != "https" && url.host != "localhost" && url.host != "10.0.2.2") {
            return "invalid_request"
        }
        val connection = url.openConnection() as HttpURLConnection
        return try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15_000
            connection.readTimeout = 20_000
            connection.doOutput = true
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            if (status == 200) "ok" else "http_$status"
        } catch (e: java.io.IOException) {
            "network_error"
        } finally {
            connection.disconnect()
        }
    }

    private companion object {
        val ISO: DateTimeFormatter = DateTimeFormatter.ISO_INSTANT

        /** Same naming as the foreground plugin: device label, else the writing app's package. */
        fun sourceName(metadata: Metadata): String {
            val device = metadata.device
            val label =
                listOfNotNull(
                        device?.manufacturer?.takeIf { it.isNotBlank() },
                        device?.model?.takeIf { it.isNotBlank() },
                    )
                    .joinToString(" ")
                    .trim()
            return label.ifEmpty { metadata.dataOrigin.packageName }
        }

        fun sleepStageName(stage: Int): String? =
            when (stage) {
                SleepSessionRecord.STAGE_TYPE_SLEEPING -> "asleep"
                SleepSessionRecord.STAGE_TYPE_LIGHT -> "light"
                SleepSessionRecord.STAGE_TYPE_DEEP -> "deep"
                SleepSessionRecord.STAGE_TYPE_REM -> "rem"
                SleepSessionRecord.STAGE_TYPE_AWAKE,
                SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED -> "awake"
                else -> null
            }

        /** Common types use the foreground plugin's names; others report "other" (scoring ignores type). */
        fun workoutTypeName(type: Int): String =
            when (type) {
                ExerciseSessionRecord.EXERCISE_TYPE_RUNNING -> "running"
                ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "runningTreadmill"
                ExerciseSessionRecord.EXERCISE_TYPE_BIKING -> "cycling"
                ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "walking"
                ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hiking"
                ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL,
                ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "swimming"
                ExerciseSessionRecord.EXERCISE_TYPE_YOGA -> "yoga"
                ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING -> "strengthTraining"
                ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING ->
                    "highIntensityIntervalTraining"
                ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL -> "elliptical"
                ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "rowing"
                else -> "other"
            }
    }
}
