package club.fantasyfitness.app

import android.content.Context
import java.time.Instant

/** App-private storage for the background sync's settings, encrypted device sync token and last result. */
class BackgroundSyncStore(context: Context) {
    data class Config(val apiBaseUrl: String, val timeZone: String, val dayResetHour: Int)

    private val prefs = context.getSharedPreferences("ff_background_sync", Context.MODE_PRIVATE)
    private val secure = SecureValueStore(context)

    fun config(): Config? {
        val apiBaseUrl = prefs.getString(KEY_API, null) ?: return null
        val timeZone = prefs.getString(KEY_TZ, null) ?: return null
        return Config(apiBaseUrl, timeZone, prefs.getInt(KEY_RESET, 0))
    }

    /** The sync token is kept encrypted (see [SecureValueStore]); older plain copies are moved over. */
    fun token(): String? {
        prefs.getString(KEY_TOKEN, null)?.let { legacy ->
            secure.set(SECURE_TOKEN, legacy)
            prefs.edit().remove(KEY_TOKEN).apply()
            return legacy
        }
        return secure.get(SECURE_TOKEN)
    }

    fun save(config: Config, token: String) {
        prefs.edit()
            .putString(KEY_API, config.apiBaseUrl)
            .putString(KEY_TZ, config.timeZone)
            .putInt(KEY_RESET, config.dayResetHour)
            .remove(KEY_TOKEN)
            .apply()
        secure.set(SECURE_TOKEN, token)
    }

    fun clear() {
        prefs.edit().clear().apply()
        secure.remove(SECURE_TOKEN)
    }

    fun recordRun(result: String) {
        prefs.edit().putString(KEY_LAST_RUN, Instant.now().toString()).putString(KEY_LAST_RESULT, result).apply()
    }

    val lastRunAt: String? get() = prefs.getString(KEY_LAST_RUN, null)
    val lastResult: String? get() = prefs.getString(KEY_LAST_RESULT, null)

    var backgroundPermissionRequested: Boolean
        get() = prefs.getBoolean(KEY_ASKED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_ASKED, value).apply()
        }

    private companion object {
        const val KEY_API = "api_base_url"
        const val KEY_TZ = "time_zone"
        const val KEY_RESET = "day_reset_hour"
        /** Legacy plain-text location, read once for migration. */
        const val KEY_TOKEN = "ingest_token"
        const val SECURE_TOKEN = "background_ingest_token"
        const val KEY_LAST_RUN = "last_run_at"
        const val KEY_LAST_RESULT = "last_result"
        const val KEY_ASKED = "background_permission_requested"
    }
}
