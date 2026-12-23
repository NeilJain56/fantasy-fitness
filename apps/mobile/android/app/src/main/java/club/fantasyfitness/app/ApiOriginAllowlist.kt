package club.fantasyfitness.app

import java.net.URI

/**
 * The only API hosts the background sync token is ever sent to (prod and staging). Anything else
 * the web layer passes is rejected, so a compromised page cannot redirect the token elsewhere.
 */
object ApiOriginAllowlist {
    private val ALLOWED_HOSTS =
        setOf(
            "app.playscrimmage.com",
            "api.playscrimmage.com",
            "app.fantasyfitness.club",
            "api.fantasyfitness.club",
        )

    /** `https://<allowed host>` for an allowed origin (optionally with a trailing slash), else null. */
    fun normalize(raw: String?): String? {
        val trimmed = raw?.trim() ?: return null
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        val host = uri.host?.lowercase() ?: return null
        val pathOk = uri.rawPath.isNullOrEmpty() || uri.rawPath == "/"
        val portOk = uri.port == -1 || uri.port == 443
        if (!"https".equals(uri.scheme, ignoreCase = true) || host !in ALLOWED_HOSTS) return null
        if (uri.rawUserInfo != null || !portOk || !pathOk || uri.rawQuery != null || uri.rawFragment != null) {
            return null
        }
        return "https://$host"
    }
}
