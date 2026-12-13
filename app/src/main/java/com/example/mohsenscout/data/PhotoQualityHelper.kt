package com.example.mohsenscout.data

import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap

object PhotoQualityHelper {
    const val CHROME_MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

    // Intentionally omits image/avif because CDN auto-negotiation can return AVIF on .jpg paths.
    const val NATIVE_ACCEPT = "image/webp,image/jpeg,image/png,image/*;q=0.8"

    private const val PROXY_HOST = "wsrv.nl"
    private val PHYS_IMAGE_HOSTS = setOf("scx1.b-cdn.net", "scx2.b-cdn.net")
    private val failedImageCache = ConcurrentHashMap<String, Pair<String, Long>>()

    fun nativeImageHeadersFor(uri: String, articleUrl: String? = null): Map<String, String> {
        val headers = linkedMapOf(
            "User-Agent" to CHROME_MOBILE_UA,
            "Accept" to NATIVE_ACCEPT,
        )
        val refSource = articleUrl?.takeIf { it.isNotBlank() } ?: uri
        runCatching {
            val parsed = URI(refSource)
            val scheme = parsed.scheme
            val host = parsed.host
            if (!scheme.isNullOrBlank() && !host.isNullOrBlank()) {
                val port = if (parsed.port > 0) ":${parsed.port}" else ""
                headers["Referer"] = "$scheme://$host$port/"
            }
        }
        return headers
    }

    fun imageProxyFallback(uri: String, width: Int = 1000, bustAttempt: Int = 0): String? {
        return try {
            val parsed = URI(uri)
            val scheme = parsed.scheme?.lowercase() ?: return null
            val host = parsed.host?.lowercase() ?: return null
            if ((scheme != "https" && scheme != "http") || !parsed.userInfo.isNullOrEmpty() || host == PROXY_HOST) {
                return null
            }
            if (!FeedParserCore.isPublicHttpUrl(uri)) return null
            val encoded = URLEncoder.encode(uri, StandardCharsets.UTF_8)
            val bust = if (bustAttempt > 0) "&cb=$bustAttempt" else ""
            "https://$PROXY_HOST/?url=$encoded&w=$width&output=jpg&q=84&we$bust"
        } catch (_: Exception) {
            null
        }
    }

    fun cardPhotoCandidates(uris: List<String>, bustAttempt: Int = 0): List<String> {
        val primary = LinkedHashSet<String>()
        val backups = LinkedHashSet<String>()

        for (raw in uris) {
            if (raw.isBlank()) continue
            runCatching {
                val parsed = URI(raw)
                val wasHttp = parsed.scheme.equals("http", ignoreCase = true)
                val original = if (wasHttp) raw.replaceFirst(Regex("^http://", RegexOption.IGNORE_CASE), "https://") else raw
                val host = (parsed.host ?: "").lowercase()
                val path = parsed.rawPath ?: ""

                if (host.endsWith("ytimg.com")) {
                    val m = Regex("""/(?:vi|vi_webp)/([^/]+)/""", RegexOption.IGNORE_CASE).find(path)
                    val videoId = m?.groupValues?.getOrNull(1)
                    if (!videoId.isNullOrBlank()) {
                        primary.add(original)
                        backups.add("https://i.ytimg.com/vi/$videoId/sddefault.jpg")
                        backups.add("https://i.ytimg.com/vi/$videoId/hqdefault.jpg")
                        backups.add("https://i.ytimg.com/vi/$videoId/mqdefault.jpg")
                        return@runCatching
                    }
                }

                if (host in PHYS_IMAGE_HOSTS && parsed.rawQuery.isNullOrBlank()) {
                    val m = Regex("""^/(?:csz|gfx)/news/(?:hires|tmb|\d+a?)/(.+)$""", RegexOption.IGNORE_CASE).find(path)
                    val asset = m?.groupValues?.getOrNull(1)
                    if (!asset.isNullOrBlank()) {
                        primary.add("https://scx1.b-cdn.net/csz/news/800a/$asset")
                        if (path.contains("/hires/")) backups.add(original) else primary.add(original)
                        backups.add("https://scx1.b-cdn.net/csz/news/tmb/$asset")
                        return@runCatching
                    }
                }

                if (host.endsWith(".futurecdn.net") && parsed.rawQuery.isNullOrBlank()) {
                    val m = Regex("""^/(.+)-(\d{2,4})-(\d{2})\.(?:jpe?g|png|webp|avif)(?:\.webp)?$""", RegexOption.IGNORE_CASE).find(path)
                    if (m != null) {
                        val widthNum = m.groupValues[2].toIntOrNull() ?: 0
                        if (widthNum > 900 || Regex("""\.(?:avif|webp)$""", RegexOption.IGNORE_CASE).containsMatchIn(path)) {
                            primary.add("https://$host/${m.groupValues[1]}-768-${m.groupValues[3]}.jpg")
                        }
                    }
                }

                primary.add(original)
                if (wasHttp && raw != original) backups.add(raw)
            }
        }

        val combined = (primary + backups).toList()
        val proxyBackups = ArrayList<String>()
        for (candidate in combined) {
            if (proxyBackups.size >= 2) break
            val host = runCatching { URI(candidate).host?.lowercase() }.getOrNull() ?: ""
            if (host.endsWith("ytimg.com")) continue
            val proxied = imageProxyFallback(candidate, 1000, bustAttempt)
            if (proxied != null && proxied !in combined) proxyBackups.add(proxied)
        }
        return (combined.take(6) + proxyBackups).distinct()
    }

    fun highResPhotoVariants(uri: String): List<String> {
        val upgrades = LinkedHashSet<String>()
        runCatching {
            val parsed = URI(uri)
            val secure = if (parsed.scheme.equals("http", ignoreCase = true)) {
                uri.replaceFirst(Regex("^http://", RegexOption.IGNORE_CASE), "https://").also { upgrades.add(it) }
            } else uri
            val host = (parsed.host ?: "").lowercase()
            val path = parsed.rawPath ?: ""

            if (host == "scx1.b-cdn.net" || host == "scx2.b-cdn.net" || host == "phys.org" || host.endsWith(".phys.org")) {
                val m = Regex("""^/csz/news/(?:tmb|\d+a?)/(.+)$""", RegexOption.IGNORE_CASE).find(path)
                val asset = m?.groupValues?.getOrNull(1)
                if (!asset.isNullOrBlank()) {
                    upgrades.add("https://scx2.b-cdn.net/gfx/news/hires/$asset")
                    upgrades.add("https://scx1.b-cdn.net/csz/news/800a/$asset")
                }
            }

            if (host.endsWith(".futurecdn.net")) {
                val clean = path.replace(Regex("""(\.(?:jpe?g|png))\.webp$""", RegexOption.IGNORE_CASE), "$1")
                if (clean != path) {
                    upgrades.add(secure.replace(path, clean))
                }
            }

            val wpThumb = Regex("""^(.+)-(\d{2,3})x(\d{2,3})(\.(?:jpe?g|png|webp))$""", RegexOption.IGNORE_CASE).find(path)
            if (wpThumb != null) {
                val w = wpThumb.groupValues[2].toIntOrNull() ?: 999
                val h = wpThumb.groupValues[3].toIntOrNull() ?: 999
                if (w <= 480 || h <= 480) {
                    upgrades.add(secure.replace(path, "${wpThumb.groupValues[1]}${wpThumb.groupValues[4]}"))
                }
            }

            upgrades.add(uri)
        }
        if (upgrades.isEmpty()) upgrades.add(uri)
        return upgrades.toList()
    }

    fun isYouTubePlaceholderPhoto(uri: String, width: Int, height: Int): Boolean {
        if (width <= 0 || width > 120 || height <= 0 || height > 90) return false
        val lower = uri.lowercase()
        return lower.contains("ytimg.com") || lower.contains("ytimg%2ecom")
    }

    fun validateLoadedPhoto(uri: String, width: Int, height: Int): String? {
        if ((width in 1..2) || (height in 1..2) || (width in 1..24 && height in 1..24)) {
            return "tiny_pixel"
        }
        if (isYouTubePlaceholderPhoto(uri, width, height)) {
            return "yt_placeholder"
        }
        return null
    }

    fun recordImageFailure(uri: String, reason: String, ttlMs: Long = 5 * 60_000L) {
        if (uri.isBlank()) return
        if (failedImageCache.size > 400) failedImageCache.clear()
        failedImageCache[uri] = reason to (System.currentTimeMillis() + ttlMs)
    }

    fun isImageRecentlyFailed(uri: String): Boolean {
        val entry = failedImageCache[uri] ?: return false
        if (System.currentTimeMillis() >= entry.second) {
            failedImageCache.remove(uri)
            return false
        }
        return true
    }

    fun failedCacheCount(): Int = failedImageCache.size

    fun clearFailedCache() {
        failedImageCache.clear()
    }
}
