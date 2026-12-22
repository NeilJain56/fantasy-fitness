package club.fantasyfitness.app

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Instant
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.reflect.KClass
import org.json.JSONArray
import org.json.JSONObject

/**
 * Daily step totals for scoring, shared by the foreground sync (via the plugin) and the
 * background worker.
 *
 * - Days start at `start`'s time of day, so a league's day-reset hour is respected (the
 *   foreground health plugin can only bucket from midnight).
 * - Steps typed in by hand (recording method MANUAL_ENTRY) are subtracted: Health Connect's
 *   aggregate includes them and has no filter for recording method.
 */
object StepsReader {
    private val ISO: DateTimeFormatter = DateTimeFormatter.ISO_INSTANT
    private const val MAX_RECORDS = 50_000

    suspend fun readDailySteps(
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
        val manual = readManualSteps(client, start.atZone(zone).toInstant(), end.atZone(zone).toInstant())
        val out = JSONArray()
        for (bucket in buckets) {
            val total = bucket.result[StepsRecord.COUNT_TOTAL] ?: continue
            val bucketStart = bucket.startTime.atZone(zone).toInstant()
            val bucketEnd = bucket.endTime.atZone(zone).toInstant()
            val manualInBucket =
                manual.filter { !it.first.isBefore(bucketStart) && it.first.isBefore(bucketEnd) }.sumOf { it.second }
            out.put(
                JSONObject()
                    .put("startDate", ISO.format(bucketStart))
                    .put("endDate", ISO.format(bucketEnd))
                    .put("count", subtractManual(total, manualInBucket))
            )
        }
        return out
    }

    /** Never below zero: the aggregate may already have de-duplicated part of a manual entry. */
    fun subtractManual(total: Long, manual: Long): Long = (total - manual).coerceAtLeast(0)

    /** (start time, count) of each hand-entered steps record in the window. */
    private suspend fun readManualSteps(
        client: HealthConnectClient,
        start: Instant,
        end: Instant,
    ): List<Pair<Instant, Long>> {
        val manual = mutableListOf<Pair<Instant, Long>>()
        var read = 0
        var pageToken: String? = null
        do {
            val response =
                client.readRecords(
                    ReadRecordsRequest(
                        recordType = StepsRecord::class,
                        timeRangeFilter = TimeRangeFilter.between(start, end),
                        pageToken = pageToken,
                    )
                )
            for (record in response.records) {
                if (record.metadata.recordingMethod == Metadata.RECORDING_METHOD_MANUAL_ENTRY) {
                    manual += record.startTime to record.count
                }
            }
            read += response.records.size
            pageToken = response.pageToken
        } while (pageToken != null && read < MAX_RECORDS)
        return manual
    }

    /**
     * Start and end of every hand-entered sleep session and workout in the window, so the
     * foreground sync (whose health plugin reports no recording method) can leave them out.
     */
    suspend fun readManualEntryWindows(client: HealthConnectClient, start: Instant, end: Instant): JSONArray {
        val out = JSONArray()
        for (session in readManual(client, SleepSessionRecord::class, start, end) { it.metadata }) {
            out.put(window("sleep", session.startTime, session.endTime))
        }
        for (session in readManual(client, ExerciseSessionRecord::class, start, end) { it.metadata }) {
            out.put(window("workout", session.startTime, session.endTime))
        }
        return out
    }

    private fun window(kind: String, start: Instant, end: Instant): JSONObject =
        JSONObject().put("kind", kind).put("startDate", ISO.format(start)).put("endDate", ISO.format(end))

    private suspend fun <T : Record> readManual(
        client: HealthConnectClient,
        type: KClass<T>,
        start: Instant,
        end: Instant,
        metadata: (T) -> Metadata,
    ): List<T> {
        val manual = mutableListOf<T>()
        var read = 0
        var pageToken: String? = null
        do {
            val response =
                client.readRecords(
                    ReadRecordsRequest(recordType = type, timeRangeFilter = TimeRangeFilter.between(start, end), pageToken = pageToken)
                )
            manual += response.records.filter { metadata(it).recordingMethod == Metadata.RECORDING_METHOD_MANUAL_ENTRY }
            read += response.records.size
            pageToken = response.pageToken
        } while (pageToken != null && read < MAX_RECORDS)
        return manual
    }
}
