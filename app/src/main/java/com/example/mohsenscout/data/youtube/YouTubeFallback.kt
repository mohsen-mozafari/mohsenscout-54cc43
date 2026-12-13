package com.example.mohsenscout.data.youtube

import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.local.ScoutDao
import com.example.mohsenscout.data.local.YouTubeQueryCacheEntity
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.model.YouTubeOptions
import kotlinx.serialization.json.Json
import java.time.Instant

data class YouTubeFallbackResult(
    val items: List<Video>,
    val source: String, // "cache", "public_feeds", "library"
    val notice: String,
)

class YouTubeFallback(private val dao: ScoutDao) {
    private val json = Json { ignoreUnknownKeys = true }
    private val ttlMs = 14 * FeedParserCore.DAY_MS

    suspend fun recordQueryResult(query: String, options: YouTubeOptions, items: List<Video>) {
        val clean = query.trim()
        if (clean.isEmpty() || items.isEmpty()) return
        val now = System.currentTimeMillis()
        dao.deleteExpiredYouTubeQueryCache(now - ttlMs)
        val cacheKey = normalizeCacheKey(clean, options)
        dao.upsertYouTubeQueryCache(
            YouTubeQueryCacheEntity(
                cacheKey = cacheKey,
                query = clean,
                optionsJson = json.encodeToString(YouTubeOptions.serializer(), options),
                itemsJson = json.encodeToString(items.take(50)),
                savedAt = now,
            )
        )
    }

    suspend fun searchFallback(
        query: String,
        options: YouTubeOptions,
        feedStories: List<Story>,
        savedVideos: List<Video>,
        missingKey: Boolean,
        error: Throwable? = null,
    ): YouTubeFallbackResult? {
        val clean = query.trim()
        val norm = clean.lowercase()
        val maxItems = options.count.coerceIn(5, 50)
        val now = System.currentTimeMillis()
        val cachedEntries = dao.getYouTubeQueryCache()
            .filter { it.savedAt >= now - ttlMs }
            .map { e ->
                Triple(e.cacheKey, e.query, runCatching { json.decodeFromString<List<Video>>(e.itemsJson) }.getOrDefault(emptyList()))
            }

        val feedVideos = storiesToVideos(feedStories)
        val directId = YouTubeApiClient.extractVideoId(clean)
        if (directId != null) {
            cachedEntries.flatMap { it.third }.firstOrNull { it.id == directId }?.let {
                return YouTubeFallbackResult(listOf(it), "cache", buildNotice(1, "cached searches", false, missingKey, error))
            }
            feedVideos.firstOrNull { it.id == directId }?.let {
                return YouTubeFallbackResult(listOf(it), "public_feeds", buildNotice(1, "public YouTube feeds", true, missingKey, error))
            }
            savedVideos.firstOrNull { it.id == directId }?.let {
                return YouTubeFallbackResult(listOf(it), "library", buildNotice(1, "saved library videos", it.statValue("views") == null, missingKey, error))
            }
            return null
        }

        if (norm.isEmpty()) return null

        val targetKey = normalizeCacheKey(clean, options)
        cachedEntries.firstOrNull { it.first == targetKey && it.third.isNotEmpty() }?.let { (_, q, list) ->
            val filtered = YouTubeApiClient.applyLocalVideoFilters(list, options, nowMs = now, strictDuration = true)
                .let { sortFallbackVideos(it, options.order) }
                .take(maxItems)
            if (filtered.isNotEmpty()) {
                val lacksStats = filtered.all { it.statValue("views") == null }
                return YouTubeFallbackResult(filtered, "cache", buildNotice(filtered.size, "cached search \"$q\"", lacksStats, missingKey, error))
            }
        }

        val tokens = norm.split(Regex("[\\s,.;:!?()\\[\\]{}\"'|/\\\\+-]+")).filter { it.length >= 2 }.distinct()
            .ifEmpty { listOf(norm) }

        data class Scored(val video: Video, val score: Int, val source: String, val label: String)
        val candidates = LinkedHashMap<String, Scored>()

        fun consider(video: Video, source: String, label: String) {
            val title = video.title.lowercase()
            val channel = video.channel.lowercase()
            val desc = video.description.lowercase()
            var score = 0
            if (title.contains(norm)) score += 14
            if (channel.contains(norm)) score += 9
            if (desc.contains(norm)) score += 4
            var hits = 0
            for (t in tokens) {
                var matched = false
                if (title.contains(t)) { score += 5; matched = true }
                if (channel.contains(t)) { score += 3; matched = true }
                if (desc.contains(t)) { score += 2; matched = true }
                if (matched) hits++
            }
            if (score <= 0 || hits == 0) return
            if (hits == tokens.size && tokens.size > 1) score += 6
            val prev = candidates[video.id]
            if (prev == null || score > prev.score) candidates[video.id] = Scored(video, score, source, label)
        }

        cachedEntries.forEach { (_, q, list) ->
            YouTubeApiClient.applyLocalVideoFilters(list, options, nowMs = now, strictDuration = true)
                .forEach { consider(it, "cache", "cached search \"$q\"") }
        }
        YouTubeApiClient.applyLocalVideoFilters(feedVideos, options, nowMs = now, strictDuration = false)
            .forEach { consider(it, "public_feeds", "public YouTube feeds") }
        YouTubeApiClient.applyLocalVideoFilters(savedVideos, options, nowMs = now, strictDuration = true)
            .forEach { consider(it, "library", "saved library videos") }

        val ranked = candidates.values.sortedWith(
            when (options.order) {
                "viewCount" -> compareByDescending<Scored> { it.video.statValue("views") ?: -1L }
                    .thenByDescending { it.score }
                "rating" -> compareByDescending<Scored> { it.video.statValue("likes") ?: -1L }
                    .thenByDescending { it.score }
                "date" -> compareByDescending<Scored> {
                    it.video.date?.let { d -> runCatching { Instant.parse(d).toEpochMilli() }.getOrNull() } ?: 0L
                }.thenByDescending { it.score }
                else -> compareByDescending<Scored> { it.score }
                    .thenByDescending {
                        it.video.date?.let { d -> runCatching { Instant.parse(d).toEpochMilli() }.getOrNull() } ?: 0L
                    }
            }
        )
        if (ranked.isEmpty()) return null
        val items = ranked.take(maxItems).map { it.video }
        val top = ranked.first()
        val lacksStats = items.all { it.statValue("views") == null }
        return YouTubeFallbackResult(items, top.source, buildNotice(items.size, top.label, lacksStats, missingKey, error))
    }

    private fun sortFallbackVideos(videos: List<Video>, order: String): List<Video> = when (order) {
        "viewCount" -> videos.sortedByDescending { it.statValue("views") ?: -1L }
        "rating" -> videos.sortedByDescending { it.statValue("likes") ?: -1L }
        "date" -> videos.sortedByDescending {
            it.date?.let { d -> runCatching { Instant.parse(d).toEpochMilli() }.getOrNull() } ?: 0L
        }
        else -> videos
    }

    private fun normalizeCacheKey(query: String, options: YouTubeOptions): String =
        "${query.trim().lowercase()}|${options.order}|${options.duration}|${options.days}|${options.definition}|${options.caption}|${options.eventType}|${options.language}|${options.regionCode}"

    private fun storiesToVideos(stories: List<Story>): List<Video> {
        val seen = HashSet<String>()
        val out = ArrayList<Video>()
        for (story in stories) {
            val vid = YouTubeApiClient.extractVideoId(story.url) ?: YouTubeApiClient.extractVideoId(story.id) ?: continue
            if (!seen.add(vid)) continue
            val iso = if (story.date > 0L) Instant.ofEpochMilli(story.date).toString() else null
            out.add(
                Video(
                    id = vid,
                    title = story.title,
                    description = story.summary.ifBlank { story.body },
                    channel = story.source,
                    date = iso,
                    image = story.image ?: "https://i.ytimg.com/vi/$vid/hqdefault.jpg",
                )
            )
        }
        return out
    }

    private fun buildNotice(count: Int, sourceLabel: String, lacksStats: Boolean, missingKey: Boolean, error: Throwable?): String {
        val plural = if (count == 1) "result" else "results"
        val statsNote = if (lacksStats) " (feed items lack view/duration stats for scoring)" else ""
        if (missingKey) return "No API key configured — showing $count $plural from $sourceLabel$statsNote."
        if (error is YouTubeQuotaLimitException) return "YouTube API quota limit reached — showing $count fallback $plural from $sourceLabel$statsNote."
        if (error is YouTubeApiException && (error.status == 401 || error.status == 403)) {
            return "YouTube API key issue — showing $count fallback $plural from $sourceLabel$statsNote."
        }
        return "YouTube API unavailable — showing $count offline/fallback $plural from $sourceLabel$statsNote."
    }
}
