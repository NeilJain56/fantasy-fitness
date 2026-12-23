package club.fantasyfitness.app

import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

/** JS bridge for `apps/web/src/lib/background-sync.ts`. */
@CapacitorPlugin(name = "BackgroundHealthSync")
class BackgroundHealthSyncPlugin : Plugin() {
    private val scope = CoroutineScope(Dispatchers.Main)

    private val store: BackgroundSyncStore
        get() = BackgroundSyncStore(context)

    @PluginMethod
    fun configure(call: PluginCall) {
        val apiBaseUrl = call.getString("apiBaseUrl")?.takeIf { it.isNotBlank() }
        val token = call.getString("token")?.takeIf { it.isNotBlank() }
        val timeZone = call.getString("timeZone")?.takeIf { runCatching { ZoneId.of(it) }.isSuccess }
        if (apiBaseUrl == null || token == null || timeZone == null) {
            call.reject("apiBaseUrl, token and a valid timeZone are required")
            return
        }
        val apiOrigin = ApiOriginAllowlist.normalize(apiBaseUrl)
        if (apiOrigin == null) {
            call.reject("apiBaseUrl is not an allowed Scrimmage API origin")
            return
        }
        store.save(BackgroundSyncStore.Config(apiOrigin, timeZone, call.getInt("dayResetHour") ?: 0), token)
        schedule()

        scope.launch {
            val granted = backgroundReadGranted()
            // Ask once; a player who declines is not asked again after every sync.
            if (granted == false && backgroundReadSupported() && !store.backgroundPermissionRequested) {
                store.backgroundPermissionRequested = true
                val intent =
                    PermissionController.createRequestPermissionResultContract()
                        .createIntent(context, setOf(HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND))
                startActivityForResult(call, intent, "onBackgroundPermissionResult")
            } else {
                call.resolve(statusPayload(granted))
            }
        }
    }

    @ActivityCallback
    private fun onBackgroundPermissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        scope.launch { call.resolve(statusPayload(backgroundReadGranted())) }
    }

    @PluginMethod
    fun disable(call: PluginCall) {
        WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
        store.clear()
        call.resolve()
    }

    @PluginMethod
    fun status(call: PluginCall) {
        scope.launch { call.resolve(statusPayload(backgroundReadGranted())) }
    }

    /**
     * Daily step totals for the foreground sync: days start at `startDate`'s local time (the
     * league's reset hour) and hand-entered steps are left out. See [StepsReader].
     */
    @PluginMethod
    fun readSteps(call: PluginCall) {
        val zone = call.getString("timeZone")?.let { runCatching { ZoneId.of(it) }.getOrNull() }
        val start = call.getString("startDate")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        val end = call.getString("endDate")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        if (zone == null || start == null || end == null || !start.isBefore(end)) {
            call.reject("startDate, endDate and a valid timeZone are required")
            return
        }
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect is unavailable")
            return
        }
        scope.launch {
            try {
                val buckets =
                    StepsReader.readDailySteps(
                        HealthConnectClient.getOrCreate(context),
                        LocalDateTime.ofInstant(start, zone),
                        LocalDateTime.ofInstant(end, zone),
                        zone,
                    )
                val result = JSObject()
                result.put("buckets", JSArray(buckets.toString()))
                call.resolve(result)
            } catch (e: Exception) {
                call.reject(e.message ?: "Could not read steps", e)
            }
        }
    }

    /** Windows of hand-entered sleep and workouts, for the foreground sync to leave out. */
    @PluginMethod
    fun readManualEntries(call: PluginCall) {
        val start = call.getString("startDate")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        val end = call.getString("endDate")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        if (start == null || end == null || !start.isBefore(end)) {
            call.reject("startDate and endDate are required")
            return
        }
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("Health Connect is unavailable")
            return
        }
        scope.launch {
            try {
                val entries = StepsReader.readManualEntryWindows(HealthConnectClient.getOrCreate(context), start, end)
                val result = JSObject()
                result.put("entries", JSArray(entries.toString()))
                call.resolve(result)
            } catch (e: Exception) {
                call.reject(e.message ?: "Could not read manual entries", e)
            }
        }
    }

    // Keystore-encrypted values for the web layer (its personal sync token), instead of plain
    // Capacitor Preferences.
    private val secure: SecureValueStore
        get() = SecureValueStore(context)

    private fun secureKey(call: PluginCall): String? {
        val key = call.getString("key")?.takeIf { it.isNotEmpty() && it.length <= 128 }
        if (key == null) call.reject("key is required")
        return key
    }

    @PluginMethod
    fun getSecureValue(call: PluginCall) {
        val key = secureKey(call) ?: return
        val result = JSObject()
        result.put("value", secure.get("web_$key") ?: JSONObject.NULL)
        call.resolve(result)
    }

    @PluginMethod
    fun setSecureValue(call: PluginCall) {
        val key = secureKey(call) ?: return
        val value = call.getString("value")
        if (value == null) {
            call.reject("value is required")
            return
        }
        secure.set("web_$key", value)
        call.resolve()
    }

    @PluginMethod
    fun removeSecureValue(call: PluginCall) {
        val key = secureKey(call) ?: return
        secure.remove("web_$key")
        call.resolve()
    }

    private fun schedule() {
        val request =
            PeriodicWorkRequestBuilder<BackgroundHealthSyncWorker>(1, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
        WorkManager.getInstance(context)
            .enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
    }

    private fun backgroundReadSupported(): Boolean {
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) return false
        val client = HealthConnectClient.getOrCreate(context)
        return client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) ==
            HealthConnectFeatures.FEATURE_STATUS_AVAILABLE
    }

    /** null when Health Connect is unavailable on this phone. */
    private suspend fun backgroundReadGranted(): Boolean? {
        if (HealthConnectClient.getSdkStatus(context) != HealthConnectClient.SDK_AVAILABLE) return null
        val granted = HealthConnectClient.getOrCreate(context).permissionController.getGrantedPermissions()
        return HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND in granted
    }

    private fun statusPayload(backgroundReadGranted: Boolean?): JSObject {
        val payload = JSObject()
        payload.put("enabled", store.config() != null && store.token() != null)
        backgroundReadGranted?.let { payload.put("backgroundReadGranted", it) }
        store.lastRunAt?.let { payload.put("lastRunAt", it) }
        store.lastResult?.let { payload.put("lastResult", it) }
        return payload
    }

    private companion object {
        const val WORK_NAME = "ff-background-health-sync"
    }
}
