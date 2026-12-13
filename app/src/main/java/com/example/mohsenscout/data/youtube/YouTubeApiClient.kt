package com.example.mohsenscout.data.youtube

import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.HttpStatusException
import com.example.mohsenscout.data.NetworkClient
import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.model.QuotaBuckets
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.model.VideoPage
import com.example.mohsenscout.model.VideoStat
import com.example.mohsenscout.model.YouTubeOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

class YouTubeQuotaLimitException(message: String) : IOException(message)

class YouTubeApiException(val status: Int, val reason: String, message: String) : IOException(message)

data class ChannelBaseline(
    val channelId: String,
    val title: String,
    val subscriberCount: Long,
    val subscriberCountAvailable: Boolean,
    val totalViewCount: Long,
    val videoCount: Int,
    val avgViewsPerVideo: Double,
)

class YouTubeApiClient(private val prefs: PreferencesRepository) {
    private val memCache = LinkedHashMap<String, Pair<VideoPage, Long>>()

    companion object {
        private const val BASE_URL = "https://youtube.googleapis.com/youtube/v3"
        private val VIDEO_ID_RE = Regex("^[\\w-]{11}$")

        fun extractVideoId(input: String): String? {
            val trimmed = input.trim()
            if (trimmed.isEmpty()) return null
            if (VIDEO_ID_RE.matches(trimmed)) return trimmed
            return runCatching {
                val urlStr = if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) trimmed else "https://$trimmed"
                val uri = URI(urlStr)
                val host = (uri.host ?: "").lowercase()
                if (host == "youtu.be") {
                    val seg = (uri.rawPath ?: "").trimStart('/').substringBefore('/')
                    return if (VIDEO_ID_RE.matches(seg)) seg else null
                }
                if (host == "youtube.com" || host.endsWith(".youtube.com")) {
                    val query = uri.rawQuery ?: ""
                    for (pair in query.split('&')) {
                        if (pair.startsWith("v=")) {
                            val v = pair.removePrefix("v=")
                            if (VIDEO_ID_RE.matches(v)) return v
                        }
                    }
                    val pathMatch = Regex("^/(?:shorts|live|embed|v)/([\\w-]{11})(?:/|$)").find(uri.rawPath ?: "")
                    return pathMatch?.groupValues?.getOrNull(1)
                }
                null
            }.getOrNull()
        }

        fun formatDuration(iso: String?): String? {
            if (iso.isNullOrBlank()) return null
            if (iso == "P0D") return "LIVE"
            val m = Regex("^P(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?$").matchEntire(iso.trim()) ?: return null
            val days = m.groupValues[1].toIntOrNull() ?: 0
            val hRaw = m.groupValues[2].toIntOrNull() ?: 0
            val mins = m.groupValues[3].toIntOrNull() ?: 0
            val secs = m.groupValues[4].toIntOrNull() ?: 0
            if (days == 0 && hRaw == 0 && mins == 0 && secs == 0 && !iso.contains("0S")) return null
            val hours = days * 24 + hRaw
            return if (hours > 0) String.format("%d:%02d:%02d", hours, mins, secs)
            else String.format("%d:%02d", mins, secs)
        }

        fun friendlyApiError(error: Throwable): String {
            if (error is YouTubeQuotaLimitException) return error.message ?: "Daily YouTube quota limit reached."
            if (error is YouTubeApiException) {
                val reason = error.reason.lowercase()
                if (reason.contains("quota") || reason.contains("dailylimit")) {
                    return "YouTube API quota is exhausted. Try again after the Pacific-time reset."
                }
                if (error.status == 429 || reason.contains("ratelimit")) {
                    return "YouTube is rate limiting requests. Wait a moment and try again."
                }
                if (reason.contains("service_disabled") || reason.contains("accessnotconfigured")) {
                    return "Enable YouTube Data API v3 for this key in Google Cloud."
                }
                if (error.status == 401 || reason.contains("key") || reason.contains("forbidden") || reason.contains("permission_denied")) {
                    return "YouTube rejected this API key or its restrictions. Check the key in Library."
                }
                return "YouTube could not complete the request (HTTP ${error.status})."
            }
            return error.message ?: "Could not reach YouTube. Check your connection."
        }

        /**
         * Enforces strict local filtering for criteria that YouTube Data API v3 only approximates
         * (e.g., videoDuration=short includes up to 239s whereas Shorts are <= 180s) or that fallback feeds lack.
         */
        fun applyLocalVideoFilters(
            videos: List<Video>,
            options: YouTubeOptions,
            nowMs: Long = System.currentTimeMillis(),
            strictDuration: Boolean = true,
            excludeUnknownMetadata: Boolean = false,
        ): List<Video> {
            val cutoffMs = if (options.days > 0) nowMs - options.days * FeedParserCore.DAY_MS else null
            return videos.filter { v ->
                if (cutoffMs != null) {
                    val pubMs = v.date?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
                    if (pubMs != null && pubMs < cutoffMs) return@filter false
                    if (pubMs == null && excludeUnknownMetadata) return@filter false
                }
                if (options.eventType != "any") {
                    if (v.liveStatus != options.eventType) return@filter false
                } else if (strictDuration && options.duration != "any") {
                    val sec = v.durationSeconds
                        ?: OpenOutlierScorer.parseDurationToSeconds(v.duration).takeIf { it > 0 }
                    if (sec == null) {
                        if (excludeUnknownMetadata) return@filter false
                    } else {
                        val matchesDur = when (options.duration) {
                            "short" -> sec in 1..180
                            "medium" -> sec in 181..1200
                            "long" -> sec > 1200
                            else -> true
                        }
                        if (!matchesDur) return@filter false
                    }
                }
                if (options.definition == "high") {
                    if (v.isHd == false || (v.isHd == null && excludeUnknownMetadata)) return@filter false
                }
                if (options.caption == "closedCaption") {
                    if (v.hasCaptions == false || (v.hasCaptions == null && excludeUnknownMetadata)) return@filter false
                }
                true
            }
        }
    }

    fun clearMemoryCache() = synchronized(memCache) { memCache.clear() }

    suspend fun hasGeneralQuota(unitsNeeded: Int = 1): Boolean {
        val quota = prefs.getQuotaSnapshot()
        return (quota.used + quota.buckets.uncertainGeneralRequests + unitsNeeded) <= PreferencesRepository.DAILY_YOUTUBE_QUOTA_LIMIT
    }

    suspend fun hasSearchQuota(callsNeeded: Int = 1): Boolean {
        val quota = prefs.getQuotaSnapshot()
        return (quota.searchCalls + quota.buckets.uncertainSearchCalls + callsNeeded) <= PreferencesRepository.DAILY_YOUTUBE_SEARCH_LIMIT
    }

    suspend fun callApiJson(endpoint: String, params: Map<String, String>, apiKey: String): JSONObject = withContext(Dispatchers.IO) {
        val urlBuilder = "$BASE_URL/$endpoint".toHttpUrl().newBuilder()
        params.forEach { (k, v) -> urlBuilder.addQueryParameter(k, v) }
        val request = Request.Builder()
            .url(urlBuilder.build())
            .header("X-Goog-Api-Key", apiKey)
            .header("Accept", "application/json")
            .get()
            .build()

        NetworkClient.okHttp.newCall(request).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            val json = runCatching { JSONObject(raw) }.getOrNull() ?: JSONObject()
            if (!res.isSuccessful) {
                val errObj = json.optJSONObject("error")
                val reason = errObj?.optJSONArray("details")?.optJSONObject(0)?.optString("reason")
                    ?.ifBlank { null }
                    ?: errObj?.optJSONArray("errors")?.optJSONObject(0)?.optString("reason")
                    ?.ifBlank { null }
                    ?: errObj?.optString("status").orEmpty()
                val msg = errObj?.optString("message").orEmpty().ifBlank { "HTTP ${res.code}" }
                throw YouTubeApiException(res.code, reason, msg)
            }
            json
        }
    }

    suspend fun testKey(apiKey: String): Boolean {
        val cleanKey = apiKey.trim()
        require(cleanKey.isNotEmpty()) { "Enter a YouTube Data API v3 key first." }
        if (!hasGeneralQuota(1)) {
            throw YouTubeQuotaLimitException("Daily YouTube general quota reached. Wait for Pacific midnight reset.")
        }
        try {
            callApiJson(
                "videos",
                mapOf("part" to "id", "chart" to "mostPopular", "maxResults" to "1", "fields" to "items(id)"),
                cleanKey,
            )
            prefs.recordQuotaUsage(units = 1, keyTests = 1)
            return true
        } catch (e: YouTubeApiException) {
            prefs.recordQuotaUsage(units = 1, keyTests = 1)
            throw e
        } catch (e: IOException) {
            prefs.recordQuotaUsage(uncertainGeneralRequests = 1)
            throw e
        }
    }

    suspend fun fetchChannelBaselines(
        channelIds: Collection<String>,
        apiKey: String,
    ): Map<String, ChannelBaseline> {
        val cleanIds = channelIds.map { it.trim() }.filter { it.isNotBlank() }.distinct()
        if (cleanIds.isEmpty()) return emptyMap()
        val out = LinkedHashMap<String, ChannelBaseline>()
        for (start in cleanIds.indices step 50) {
            if (!hasGeneralQuota(1)) break
            val batch = cleanIds.subList(start, minOf(start + 50, cleanIds.size))
            val res = try {
                val r = callApiJson(
                    "channels",
                    mapOf("part" to "snippet,statistics", "id" to batch.joinToString(",")),
                    apiKey,
                )
                prefs.recordQuotaUsage(units = 1, detailRequests = 1)
                r
            } catch (e: YouTubeApiException) {
                prefs.recordQuotaUsage(units = 1, detailRequests = 1)
                continue
            } catch (_: IOException) {
                prefs.recordQuotaUsage(uncertainGeneralRequests = 1)
                continue
            }
            val arr = res.optJSONArray("items") ?: continue
            for (i in 0 until arr.length()) {
                val ch = arr.optJSONObject(i) ?: continue
                val id = ch.optString("id")
                if (id.isBlank()) continue
                val sn = ch.optJSONObject("snippet")
                val st = ch.optJSONObject("statistics")
                val hiddenSubs = st?.optBoolean("hiddenSubscriberCount", false) == true
                val subs = if (hiddenSubs) null else st?.optString("subscriberCount")?.toLongOrNull()
                val totalViews = st?.optString("viewCount")?.toLongOrNull() ?: 0L
                val vidCount = st?.optString("videoCount")?.toIntOrNull() ?: 0
                val avgViews = if (vidCount > 0 && totalViews > 0L) totalViews.toDouble() / vidCount else 0.0
                out[id] = ChannelBaseline(
                    channelId = id,
                    title = sn?.optString("title").orEmpty(),
                    subscriberCount = subs ?: 0L,
                    subscriberCountAvailable = subs != null,
                    totalViewCount = totalViews,
                    videoCount = vidCount,
                    avgViewsPerVideo = avgViews,
                )
            }
        }
        return out
    }

    suspend fun searchVideos(
        query: String,
        options: YouTubeOptions,
        apiKey: String,
        pageToken: String? = null,
        enrichChannelBaselines: Boolean = false,
    ): VideoPage {
        val cleanQuery = query.trim()
        val directId = if (pageToken == null) extractVideoId(cleanQuery) else null
        val cacheKey = "$directId|$cleanQuery|$options|$pageToken"
        synchronized(memCache) {
            memCache[cacheKey]?.let { (page, until) ->
                if (System.currentTimeMillis() < until) return page.copy(fromCache = true)
            }
        }

        if (directId != null) {
            if (!hasGeneralQuota(1)) {
                throw YouTubeQuotaLimitException("Daily YouTube general API quota reached.")
            }
            val detailJson = try {
                val res = callApiJson("videos", mapOf("part" to "snippet,statistics,contentDetails", "id" to directId), apiKey)
                prefs.recordQuotaUsage(units = 1, directLookups = 1)
                res
            } catch (e: YouTubeApiException) {
                prefs.recordQuotaUsage(units = 1, directLookups = 1)
                throw e
            } catch (e: IOException) {
                prefs.recordQuotaUsage(uncertainGeneralRequests = 1)
                throw e
            }
            val videos = parseDetailsItems(detailJson)
            val page = VideoPage(
                items = videos,
                quotaCost = 1,
                searchCallsCost = 0,
                quotaBuckets = QuotaBuckets(directLookups = 1),
            )
            synchronized(memCache) { memCache[cacheKey] = page to (System.currentTimeMillis() + 8 * 60_000L) }
            return page
        }

        if (!hasSearchQuota(1)) {
            throw YouTubeQuotaLimitException("Daily YouTube search-call limit (100/day) reached.")
        }

        val params = linkedMapOf(
            "part" to "snippet",
            "type" to "video",
            "q" to cleanQuery,
            "order" to options.order,
            "maxResults" to options.count.coerceIn(5, 50).toString(),
            "safeSearch" to "none",
        )
        if (options.eventType != "any") {
            params["eventType"] = options.eventType
        } else if (options.duration != "any") {
            params["videoDuration"] = options.duration
        }
        if (options.definition == "high") params["videoDefinition"] = "high"
        if (options.caption == "closedCaption") params["videoCaption"] = "closedCaption"
        if (options.language.isNotBlank()) params["relevanceLanguage"] = options.language
        if (options.regionCode.isNotBlank()) params["regionCode"] = options.regionCode
        if (!pageToken.isNullOrBlank()) params["pageToken"] = pageToken
        if (options.days > 0) {
            val anchor = (System.currentTimeMillis() / 300_000L) * 300_000L - options.days * FeedParserCore.DAY_MS
            params["publishedAfter"] = DateTimeFormatter.ISO_INSTANT.format(Instant.ofEpochMilli(anchor).atOffset(ZoneOffset.UTC))
        }

        val searchJson = try {
            val res = callApiJson("search", params, apiKey)
            prefs.recordQuotaUsage(searchRequests = 1, paginationRequests = if (pageToken != null) 1 else 0)
            res
        } catch (e: YouTubeApiException) {
            prefs.recordQuotaUsage(searchRequests = 1, paginationRequests = if (pageToken != null) 1 else 0)
            throw e
        } catch (e: IOException) {
            prefs.recordQuotaUsage(uncertainSearchCalls = 1)
            throw e
        }

        val hits = searchJson.optJSONArray("items")
        val nextToken = searchJson.optString("nextPageToken", "").ifBlank { null }
        val hitSnippets = LinkedHashMap<String, JSONObject>()
        val orderedIds = ArrayList<String>()
        if (hits != null) {
            for (i in 0 until hits.length()) {
                val item = hits.optJSONObject(i) ?: continue
                val vid = item.optJSONObject("id")?.optString("videoId").orEmpty()
                if (VIDEO_ID_RE.matches(vid) && vid !in hitSnippets) {
                    orderedIds.add(vid)
                    hitSnippets[vid] = item.optJSONObject("snippet") ?: JSONObject()
                }
            }
        }

        val detailMap = HashMap<String, JSONObject>()
        var partiallyEnriched = false
        var enrichmentWarning: String? = null
        var detailUnits = 0

        if (orderedIds.isNotEmpty()) {
            if (!hasGeneralQuota(1)) {
                partiallyEnriched = true
                enrichmentWarning = "Daily general API quota reached — showing primary results without view stats."
            } else {
                try {
                    val detailJson = callApiJson(
                        "videos",
                        mapOf("part" to "snippet,statistics,contentDetails", "id" to orderedIds.joinToString(",")),
                        apiKey,
                    )
                    detailUnits = 1
                    prefs.recordQuotaUsage(units = 1, detailRequests = 1)
                    val itemsArr = detailJson.optJSONArray("items")
                    if (itemsArr != null) {
                        for (i in 0 until itemsArr.length()) {
                            val d = itemsArr.optJSONObject(i) ?: continue
                            val id = d.optString("id")
                            if (id.isNotBlank()) detailMap[id] = d
                        }
                    }
                } catch (e: Exception) {
                    if (e is YouTubeApiException) {
                        detailUnits = 1
                        prefs.recordQuotaUsage(units = 1, detailRequests = 1)
                    } else {
                        prefs.recordQuotaUsage(uncertainGeneralRequests = 1)
                    }
                    partiallyEnriched = true
                    enrichmentWarning = "Detailed video stats are temporarily unavailable."
                }
            }
        }

        val rawVideos = orderedIds.mapNotNull { id ->
            buildVideo(id, detailMap[id], hitSnippets[id])
        }

        val enrichedVideos = if (enrichChannelBaselines && !partiallyEnriched && rawVideos.isNotEmpty()) {
            val chIds = rawVideos.mapNotNull { it.channelId.takeIf { id -> id.isNotBlank() } }.distinct()
            val baselines = runCatching { fetchChannelBaselines(chIds, apiKey) }.getOrDefault(emptyMap())
            rawVideos.map { v ->
                val b = baselines[v.channelId]
                if (b != null) {
                    v.copy(
                        channelSubscribers = if (b.subscriberCountAvailable) b.subscriberCount else null,
                        channelAvgViews = b.avgViewsPerVideo.takeIf { it > 0.0 },
                    )
                } else v
            }
        } else {
            rawVideos
        }

        val videos = applyLocalVideoFilters(
            videos = enrichedVideos,
            options = options,
            strictDuration = !partiallyEnriched,
            excludeUnknownMetadata = false,
        )

        val page = VideoPage(
            items = videos,
            nextPageToken = nextToken,
            quotaCost = detailUnits,
            searchCallsCost = 1,
            quotaBuckets = QuotaBuckets(searchRequests = 1, detailRequests = detailUnits),
            partiallyEnriched = partiallyEnriched,
            enrichmentWarning = enrichmentWarning,
        )
        if (!partiallyEnriched && !enrichChannelBaselines) {
            synchronized(memCache) { memCache[cacheKey] = page to (System.currentTimeMillis() + 8 * 60_000L) }
        }
        return page
    }

    private fun parseDetailsItems(detailJson: JSONObject): List<Video> {
        val arr = detailJson.optJSONArray("items") ?: return emptyList()
        val out = ArrayList<Video>(arr.length())
        for (i in 0 until arr.length()) {
            val d = arr.optJSONObject(i) ?: continue
            val id = d.optString("id")
            if (VIDEO_ID_RE.matches(id)) {
                buildVideo(id, d, null)?.let { out.add(it) }
            }
        }
        return out
    }

    private fun buildVideo(id: String, detail: JSONObject?, searchSnippet: JSONObject?): Video? {
        val snippet = detail?.optJSONObject("snippet") ?: searchSnippet ?: return null
        val title = FeedParserCore.decodeHtmlEntities(snippet.optString("title", "")).trim()
        if (title.isEmpty()) return null
        val statsObj = detail?.optJSONObject("statistics")
        val stats = ArrayList<VideoStat>()
        for ((key, label) in listOf("viewCount" to "views", "likeCount" to "likes", "commentCount" to "comments")) {
            val v = statsObj?.optString(key, "") ?: ""
            if (Regex("^\\d+$").matches(v)) stats.add(VideoStat(label, v))
        }
        val thumbs = snippet.optJSONObject("thumbnails")
        val rawImg = thumbs?.optJSONObject("maxres")?.optString("url")?.ifBlank { null }
            ?: thumbs?.optJSONObject("standard")?.optString("url")?.ifBlank { null }
            ?: thumbs?.optJSONObject("high")?.optString("url")?.ifBlank { null }
            ?: thumbs?.optJSONObject("medium")?.optString("url")?.ifBlank { null }
            ?: thumbs?.optJSONObject("default")?.optString("url")?.ifBlank { null }
        val cd = detail?.optJSONObject("contentDetails")
        val liveRaw = snippet.optString("liveBroadcastContent", "")
        val liveStatus = if (liveRaw == "live" || liveRaw == "upcoming") liveRaw else null

        val rawDuration = cd?.optString("duration")
        val durSec = OpenOutlierScorer.parseDurationToSeconds(rawDuration).takeIf { it > 0 }
        return Video(
            id = id,
            title = title,
            description = FeedParserCore.decodeHtmlEntities(snippet.optString("description", "")),
            channel = FeedParserCore.decodeHtmlEntities(snippet.optString("channelTitle", "")),
            channelId = snippet.optString("channelId", ""),
            date = snippet.optString("publishedAt", "").ifBlank { null },
            image = rawImg?.let { FeedParserCore.httpUrl(it, clean = false) },
            duration = formatDuration(rawDuration),
            durationSeconds = durSec,
            isHd = cd?.optString("definition")?.takeIf { it.isNotBlank() }?.let { it == "hd" },
            hasCaptions = cd?.optString("caption")?.takeIf { it.isNotBlank() }?.let { it == "true" },
            liveStatus = liveStatus,
            stats = stats,
        )
    }
}
