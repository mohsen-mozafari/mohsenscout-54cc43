package com.example.mohsenscout.data.youtube

import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.model.BestTimeSlot
import com.example.mohsenscout.model.ChannelAnalysis
import com.example.mohsenscout.model.ChannelDataset
import com.example.mohsenscout.model.ChannelFormatFilter
import com.example.mohsenscout.model.ChannelMeta
import com.example.mohsenscout.model.ChannelSortMode
import com.example.mohsenscout.model.ChannelSummary
import com.example.mohsenscout.model.ChannelTimeframeFilter
import com.example.mohsenscout.model.DistributionBucket
import com.example.mohsenscout.model.DurationSplitStats
import com.example.mohsenscout.model.RankedChannelVideo
import com.example.mohsenscout.model.RelatedTitlePair
import com.example.mohsenscout.model.TagCount
import com.example.mohsenscout.model.VideoRow
import com.example.mohsenscout.model.WordCount
import java.net.URI
import java.text.NumberFormat
import java.time.Instant
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.round
import kotlin.math.sqrt

class TubeScopeAnalyzer(
    private val apiClient: YouTubeApiClient,
    private val prefs: PreferencesRepository,
) {
    companion object {
        private val DAY_NAMES = arrayOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
        private val STOPWORDS = setOf(
            "the", "a", "an", "and", "or", "but", "to", "of", "in", "on", "for", "with", "at", "by",
            "from", "up", "out", "if", "is", "are", "was", "were", "be", "been", "it", "its", "this",
            "that", "these", "those", "as", "how", "why", "what", "when", "who", "you", "your", "i",
            "my", "we", "our", "they", "their", "he", "she", "his", "her", "do", "does", "did", "not",
            "no", "yes", "can", "will", "just", "get", "got", "vs",
        )

        fun extractChannelId(input: String): String? {
            val trimmed = input.trim()
            if (Regex("^UC[\\w-]{20,}$", RegexOption.IGNORE_CASE).matches(trimmed)) return trimmed
            val path = parseChannelUri(trimmed)?.rawPath ?: return null
            return Regex("^/channel/(UC[\\w-]{20,})(?:/[^/]+)?/?$", RegexOption.IGNORE_CASE).find(path)?.groupValues?.getOrNull(1)
        }

        fun extractChannelHandle(input: String): String? {
            val trimmed = input.trim()
            if (Regex("^@[\\w.-]+$").matches(trimmed)) return trimmed.drop(1)
            val path = parseChannelUri(trimmed)?.rawPath ?: return null
            return Regex("^/@([\\w.-]+)(?:/.*)?$", RegexOption.IGNORE_CASE).find(path)?.groupValues?.getOrNull(1)
        }

        fun extractChannelUsername(input: String): String? {
            val path = parseChannelUri(input)?.rawPath ?: return null
            return Regex("^/user/([\\w.-]+)(?:/.*)?$", RegexOption.IGNORE_CASE).find(path)?.groupValues?.getOrNull(1)
        }

        fun extractCustomSlug(input: String): String? {
            val path = parseChannelUri(input)?.rawPath ?: return null
            Regex("^/c/([^/]+)(?:/.*)?$", RegexOption.IGNORE_CASE).find(path)?.groupValues?.getOrNull(1)?.let { return it }
            val single = Regex("^/([\\w.-]+)(?:/.*)?$").find(path)?.groupValues?.getOrNull(1) ?: return null
            if (single.lowercase(Locale.US) in setOf("watch", "shorts", "playlist", "feed", "results", "live", "channel", "user", "c")) {
                return null
            }
            return if (!single.startsWith("@")) single else null
        }

        private fun parseChannelUri(input: String): URI? {
            val trimmed = input.trim()
            if (trimmed.isEmpty()) return null
            val cand = if (Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) trimmed else "https://$trimmed"
            return runCatching {
                val uri = URI(cand)
                val host = (uri.host ?: "").lowercase()
                if (host in setOf("youtube.com", "www.youtube.com", "m.youtube.com")) uri else null
            }.getOrNull()
        }

        fun buildChannelAnalysis(
            dataset: ChannelDataset,
            formatFilter: ChannelFormatFilter = ChannelFormatFilter.ALL,
            timeframeFilter: ChannelTimeframeFilter = ChannelTimeframeFilter.ALL,
            sortMode: ChannelSortMode = ChannelSortMode.MOMENTUM,
            nowMs: Long = System.currentTimeMillis(),
        ): ChannelAnalysis {
            val cutoffMs = if (timeframeFilter.days > 0) nowMs - timeframeFilter.days.toLong() * 86_400_000L else null
            val timeFilteredRows = if (cutoffMs == null) {
                dataset.videos
            } else {
                dataset.videos.filter { r ->
                    val pubMs = runCatching { Instant.parse(r.publishedAt).toEpochMilli() }.getOrNull()
                    if (pubMs != null) pubMs >= cutoffMs else r.ageDays <= timeframeFilter.days.toDouble()
                }
            }

            val rows = when (formatFilter) {
                ChannelFormatFilter.ALL -> timeFilteredRows
                ChannelFormatFilter.SHORTS -> timeFilteredRows.filter { it.durationSeconds in 1..180 }
                ChannelFormatFilter.LONG -> timeFilteredRows.filter { it.durationSeconds > 180 }
            }

            val tfShorts = timeFilteredRows.filter { it.durationSeconds in 1..180 }
            val tfLongs = timeFilteredRows.filter { it.durationSeconds > 180 }
            val allShortsMedian = OpenOutlierScorer.median(
                dataset.videos.filter { it.durationSeconds in 1..180 && it.viewsAvailable }.map { it.viewCount.toDouble() }
            ) ?: 0.0
            val allLongMedian = OpenOutlierScorer.median(
                dataset.videos.filter { it.durationSeconds > 180 && it.viewsAvailable }.map { it.viewCount.toDouble() }
            ) ?: 0.0
            val tfShortsMeasured = tfShorts.filter { it.viewsAvailable }.map { it.viewCount.toDouble() }
            val tfLongMeasured = tfLongs.filter { it.viewsAvailable }.map { it.viewCount.toDouble() }
            val tfShortsMedian = OpenOutlierScorer.median(tfShortsMeasured) ?: 0.0
            val tfLongMedian = OpenOutlierScorer.median(tfLongMeasured) ?: 0.0

            val split = DurationSplitStats(
                shortsCount = tfShorts.size,
                shortsMedianViews = tfShortsMedian,
                longCount = tfLongs.size,
                longMedianViews = tfLongMedian,
            )

            val measuredViews = rows.filter { it.viewsAvailable }.map { it.viewCount.toDouble() }
            val filteredMedian = OpenOutlierScorer.median(measuredViews) ?: 0.0
            val effectiveShortsBaseline = when {
                tfShortsMeasured.size >= 3 -> tfShortsMedian
                allShortsMedian > 0.0 -> allShortsMedian
                else -> filteredMedian
            }
            val effectiveLongBaseline = when {
                tfLongMeasured.size >= 3 -> tfLongMedian
                allLongMedian > 0.0 -> allLongMedian
                else -> filteredMedian
            }
            val activeBaselineMedian = when (formatFilter) {
                ChannelFormatFilter.SHORTS -> filteredMedian.takeIf { it > 0.0 } ?: effectiveShortsBaseline
                ChannelFormatFilter.LONG -> filteredMedian.takeIf { it > 0.0 } ?: effectiveLongBaseline
                ChannelFormatFilter.ALL -> filteredMedian.takeIf { it > 0.0 } ?: dataset.summary.medianViews
            }

            val candidatesWithPub = rows.map { r ->
                val contentType = when {
                    r.durationSeconds <= 0 -> "unknown"
                    r.durationSeconds <= 180 -> "short"
                    else -> "long"
                }
                val rowBaseline = when (contentType) {
                    "short" -> effectiveShortsBaseline.takeIf { it > 0.0 } ?: activeBaselineMedian
                    "long" -> effectiveLongBaseline.takeIf { it > 0.0 } ?: activeBaselineMedian
                    else -> activeBaselineMedian
                }
                val outlier = if (r.viewsAvailable && rowBaseline > 0.0) r.viewCount / rowBaseline else 0.0
                val updatedRow = r.copy(outlierScore = outlier)
                val score = if (r.viewsAvailable && rowBaseline > 0.0) {
                    OpenOutlierScorer.computeMomentumScore(outlier, r.viewsPerDay, dataset.channel.subscriberCount, rowBaseline)
                } else null
                val pubMs = runCatching { Instant.parse(r.publishedAt).toEpochMilli() }.getOrNull() ?: 0L
                RankedChannelVideo(
                    row = updatedRow,
                    momentumScore = score,
                    band = score?.let { OpenOutlierScorer.getScoreBand(it) },
                    contentType = contentType,
                    titleFormat = OpenOutlierScorer.classifyTitleFormat(r.title),
                ) to pubMs
            }

            val comparator: Comparator<Pair<RankedChannelVideo, Long>> = when (sortMode) {
                ChannelSortMode.MOMENTUM -> compareByDescending<Pair<RankedChannelVideo, Long>> { it.first.momentumScore ?: -1.0 }
                    .thenByDescending { it.first.row.viewsPerDay }
                    .thenByDescending { it.second }
                ChannelSortMode.VELOCITY -> compareByDescending<Pair<RankedChannelVideo, Long>> { it.first.row.viewsPerDay }
                    .thenByDescending { it.first.momentumScore ?: -1.0 }
                    .thenByDescending { it.second }
                ChannelSortMode.VIEWS -> compareByDescending<Pair<RankedChannelVideo, Long>> { if (it.first.row.viewsAvailable) it.first.row.viewCount else -1L }
                    .thenByDescending { it.first.momentumScore ?: -1.0 }
                    .thenByDescending { it.second }
                ChannelSortMode.RECENT -> compareByDescending<Pair<RankedChannelVideo, Long>> { it.second }
                    .thenByDescending { it.first.momentumScore ?: -1.0 }
            }
            val candidates = candidatesWithPub.sortedWith(comparator).map { it.first }
            val scoredRows = candidates.map { it.row }

            val meanFiltered = if (measuredViews.isNotEmpty()) measuredViews.average() else 0.0
            val skew = if (measuredViews.isNotEmpty() && filteredMedian > 0.0) meanFiltered / filteredMedian else null
            val cv = if (measuredViews.isNotEmpty() && meanFiltered > 0.0) {
                val variance = measuredViews.sumOf { (it - meanFiltered).pow(2) } / measuredViews.size
                sqrt(variance) / meanFiltered
            } else null
            val times = scoredRows.mapNotNull { runCatching { Instant.parse(it.publishedAt).toEpochMilli() }.getOrNull() }
            val uploadsPerMo = if (times.size >= 2) {
                val months = (times.max() - times.min()) / (1000.0 * 60.0 * 60.0 * 24.0 * 30.44)
                if (months > 0.0) scoredRows.size / months else null
            } else null

            val buckets = computeDistributionBuckets(scoredRows)
            val bestTimes = computeBestTimes(scoredRows).take(5)
            val tags = computeTopTags(scoredRows, 12)
            val winWords = if (activeBaselineMedian > 0) computeWinningWords(scoredRows.filter { it.viewsAvailable }) else emptyList()

            val pool = candidates.filter { it.momentumScore != null }.take(20)
            val related = ArrayList<RelatedTitlePair>()
            for (i in pool.indices) {
                for (j in i + 1 until pool.size) {
                    val t1 = pool[i].row.title
                    val t2 = pool[j].row.title
                    if (t1.equals(t2, ignoreCase = true)) continue
                    val sim = OpenOutlierScorer.similarityScore(t1, t2)
                    if (sim >= 0.25) related.add(RelatedTitlePair(t1, t2, sim))
                }
            }

            return ChannelAnalysis(
                channelId = dataset.channel.id,
                dataset = dataset,
                candidates = candidates,
                filteredVideoCount = scoredRows.size,
                activeBaselineMedian = activeBaselineMedian,
                viewsSkew = skew,
                consistencyCV = cv,
                uploadsPerMonth = uploadsPerMo,
                durationSplit = split,
                distribution = buckets,
                bestTimes = bestTimes,
                topTags = tags,
                winningTitleWords = winWords,
                titlePatterns = OpenOutlierScorer.summarizePatterns(scoredRows.map { it.title }),
                velocityLeaders = scoredRows.filter { it.viewsAvailable }.sortedByDescending { it.viewsPerDay }.take(10),
                relatedTitlePairs = related.sortedByDescending { it.similarity }.take(8),
            )
        }

        fun computeSummary(rows: List<VideoRow>): ChannelSummary {
            val measured = rows.filter { it.viewsAvailable }
            val views = measured.map { it.viewCount.toDouble() }
            val total = measured.sumOf { it.viewCount }
            val sortedViews = measured.sortedByDescending { it.viewCount }
            val times = rows.mapNotNull { runCatching { Instant.parse(it.publishedAt).toEpochMilli() }.getOrNull() }.sorted()
            val gap = if (times.size > 1) {
                var sum = 0L
                for (i in 1 until times.size) sum += times[i] - times[i - 1]
                sum.toDouble() / (times.size - 1) / 86_400_000.0
            } else null

            val daySum = DoubleArray(7)
            val hourSum = DoubleArray(24)
            for (r in measured) {
                val zdt = runCatching { Instant.parse(r.publishedAt).atZone(ZoneOffset.UTC) }.getOrNull() ?: continue
                daySum[zdt.dayOfWeek.value % 7] += r.viewCount.toDouble()
                hourSum[zdt.hour] += r.viewCount.toDouble()
            }
            val bestDayIdx = if (measured.isNotEmpty()) daySum.indices.maxByOrNull { daySum[it] } ?: -1 else -1
            val bestHourIdx = if (measured.isNotEmpty()) hourSum.indices.maxByOrNull { hourSum[it] } ?: -1 else -1

            return ChannelSummary(
                videoCount = rows.size,
                totalViews = total,
                medianViews = OpenOutlierScorer.median(views) ?: 0.0,
                meanViews = if (views.isNotEmpty()) total.toDouble() / views.size else 0.0,
                avgUploadGapDays = gap,
                bestDayOfWeek = if (bestDayIdx >= 0) DAY_NAMES[bestDayIdx] else null,
                bestHourUtc = if (bestHourIdx >= 0) bestHourIdx else null,
                topPerformers = sortedViews.take(5),
                bottomPerformers = sortedViews.takeLast(5).sortedBy { it.viewCount },
            )
        }

        private fun computeDistributionBuckets(rows: List<VideoRow>): List<DistributionBucket> {
            val views = rows.filter { it.viewsAvailable && it.viewCount >= 0 }.map { it.viewCount }
            if (views.isEmpty()) return emptyList()
            val rawMax = views.max()
            if (rawMax == 0L) return listOf(DistributionBucket("0", 0, 0, views.size))
            val logMax = log10(max(rawMax, 1L).toDouble() + 1.0)
            val edges = (0..6).map { i -> round(10.0.pow((logMax * i) / 6.0) - 1.0).toLong() }
            val fmt = NumberFormat.getIntegerInstance(Locale.US)
            return (0 until 6).map { i ->
                val min = edges[i]
                val hi = edges[i + 1]
                val last = i == 5
                val count = views.count { v -> v >= min && (if (last) v <= hi else v < hi) }
                DistributionBucket("${fmt.format(min)}–${fmt.format(hi)}", min, hi, count)
            }
        }

        private fun computeBestTimes(rows: List<VideoRow>): List<BestTimeSlot> {
            val sum = Array(7) { DoubleArray(24) }
            val cnt = Array(7) { IntArray(24) }
            for (r in rows) {
                if (!r.viewsAvailable) continue
                val zdt = runCatching { Instant.parse(r.publishedAt).atZone(ZoneOffset.UTC) }.getOrNull() ?: continue
                val d = zdt.dayOfWeek.value % 7
                val h = zdt.hour
                sum[d][h] += r.viewCount.toDouble()
                cnt[d][h] += 1
            }
            val list = ArrayList<BestTimeSlot>()
            for (d in 0 until 7) {
                for (h in 0 until 24) {
                    if (cnt[d][h] > 0) {
                        list.add(BestTimeSlot(DAY_NAMES[d], h, sum[d][h] / cnt[d][h], cnt[d][h]))
                    }
                }
            }
            return list.sortedWith(
                compareByDescending<BestTimeSlot> { it.averageViews * (if (it.uploadCount >= 2) 1.0 else 0.7) }
                    .thenByDescending { it.uploadCount }
            )
        }

        private fun computeTopTags(rows: List<VideoRow>, limit: Int): List<TagCount> {
            val counts = HashMap<String, Int>()
            for (r in rows) {
                for (raw in r.tags) {
                    val tag = raw.trim()
                    if (tag.isNotEmpty()) counts[tag] = (counts[tag] ?: 0) + 1
                }
            }
            return counts.entries.map { TagCount(it.key, it.value) }
                .sortedWith(compareByDescending<TagCount> { it.count }.thenBy { it.tag })
                .take(limit)
        }

        private fun computeWinningWords(rows: List<VideoRow>): List<WordCount> {
            val winners = rows.sortedByDescending { it.outlierScore }.take(15)
            val counts = HashMap<String, Int>()
            for (v in winners) {
                val tokens = v.title.lowercase(Locale.US).split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }
                for (w in tokens) {
                    if (w.length < 3 || w in STOPWORDS) continue
                    counts[w] = (counts[w] ?: 0) + 1
                }
            }
            return counts.entries.map { WordCount(it.key, it.value) }
                .sortedWith(compareByDescending<WordCount> { it.count }.thenBy { it.word })
                .take(15)
        }
    }

    suspend fun analyzeChannel(
        input: String,
        apiKey: String,
        formatFilter: ChannelFormatFilter = ChannelFormatFilter.ALL,
        timeframeFilter: ChannelTimeframeFilter = ChannelTimeframeFilter.ALL,
        sortMode: ChannelSortMode = ChannelSortMode.MOMENTUM,
        onProgress: (String) -> Unit = {},
    ): ChannelAnalysis {
        if (!apiClient.hasGeneralQuota(5)) {
            throw YouTubeQuotaLimitException("Daily YouTube general quota reached. Wait for Pacific midnight reset.")
        }

        val channelId = resolveChannelId(input, apiKey)
        onProgress("Loading channel metadata...")
        val metaJson = callTracked("channels", mapOf("part" to "snippet,statistics,contentDetails", "id" to channelId), apiKey)
        val chItem = metaJson.optJSONArray("items")?.optJSONObject(0)
            ?: throw IllegalStateException("Channel not found or unavailable.")
        val snippet = chItem.optJSONObject("snippet") ?: throw IllegalStateException("Channel snippet missing.")
        val stats = chItem.optJSONObject("statistics")
        val uploadsPlaylistId = chItem.optJSONObject("contentDetails")?.optJSONObject("relatedPlaylists")?.optString("uploads").orEmpty()
        if (uploadsPlaylistId.isBlank()) throw IllegalStateException("This channel does not expose a public uploads playlist.")

        val subs = stats?.optString("subscriberCount")?.toLongOrNull()
        val totalViews = stats?.optString("viewCount")?.toLongOrNull()
        val totalVids = stats?.optString("videoCount")?.toIntOrNull()
        val channelMeta = ChannelMeta(
            id = chItem.optString("id"),
            title = snippet.optString("title", "Untitled channel"),
            description = snippet.optString("description", ""),
            publishedAt = snippet.optString("publishedAt", ""),
            subscriberCount = subs ?: 0L,
            totalViewCount = totalViews ?: 0L,
            videoCount = totalVids ?: 0,
            subscriberCountAvailable = subs != null,
            totalViewCountAvailable = totalViews != null,
            videoCountAvailable = totalVids != null,
            uploadsPlaylistId = uploadsPlaylistId,
            thumbnail = snippet.optJSONObject("thumbnails")?.optJSONObject("default")?.optString("url").orEmpty(),
            country = snippet.optString("country").ifBlank { null },
        )

        val videoIds = ArrayList<String>()
        val seenIds = HashSet<String>()
        val seenTokens = HashSet<String>()
        var pageToken = ""
        val cap = if (channelMeta.videoCountAvailable && channelMeta.videoCount > 0) {
            minOf(200, channelMeta.videoCount)
        } else {
            200
        }

        do {
            if (pageToken.isNotEmpty() && !seenTokens.add(pageToken)) break
            onProgress("Collecting uploads (${videoIds.size}/$cap)...")
            val p = linkedMapOf("part" to "contentDetails", "playlistId" to uploadsPlaylistId, "maxResults" to "50")
            if (pageToken.isNotEmpty()) p["pageToken"] = pageToken
            val plJson = callTracked("playlistItems", p, apiKey)
            val arr = plJson.optJSONArray("items") ?: break
            for (i in 0 until arr.length()) {
                if (videoIds.size >= 200) break
                val vid = arr.optJSONObject(i)?.optJSONObject("contentDetails")?.optString("videoId").orEmpty()
                if (vid.isNotBlank() && seenIds.add(vid)) videoIds.add(vid)
            }
            pageToken = if (videoIds.size >= 200 || arr.length() == 0) "" else plJson.optString("nextPageToken", "")
        } while (pageToken.isNotEmpty())

        val nowMs = System.currentTimeMillis()
        val rawRows = ArrayList<VideoRow>()
        for (start in videoIds.indices step 50) {
            val batch = videoIds.subList(start, minOf(start + 50, videoIds.size))
            onProgress("Fetching stats (${rawRows.size}/${videoIds.size})...")
            val vJson = callTracked(
                "videos",
                mapOf("part" to "snippet,statistics,contentDetails", "id" to batch.joinToString(",")),
                apiKey,
            )
            val items = vJson.optJSONArray("items") ?: continue
            for (i in 0 until items.length()) {
                val item = items.optJSONObject(i) ?: continue
                val vid = item.optString("id")
                val sn = item.optJSONObject("snippet") ?: continue
                val pub = sn.optString("publishedAt")
                val pubMs = runCatching { Instant.parse(pub).toEpochMilli() }.getOrNull() ?: continue
                if (pubMs > nowMs) continue
                val st = item.optJSONObject("statistics")
                val cd = item.optJSONObject("contentDetails")
                val vc = st?.optString("viewCount")?.toLongOrNull()
                val lc = st?.optString("likeCount")?.toLongOrNull()
                val cc = st?.optString("commentCount")?.toLongOrNull()
                val tagsArr = sn.optJSONArray("tags")
                val tags = buildList {
                    if (tagsArr != null) for (t in 0 until tagsArr.length()) add(tagsArr.optString(t))
                }
                val thumbs = sn.optJSONObject("thumbnails")
                val thumb = thumbs?.optJSONObject("maxres")?.optString("url")?.ifBlank { null }
                    ?: thumbs?.optJSONObject("high")?.optString("url")?.ifBlank { null }
                    ?: thumbs?.optJSONObject("medium")?.optString("url")?.ifBlank { null }
                    ?: thumbs?.optJSONObject("default")?.optString("url").orEmpty()
                val ageDays = max((nowMs - pubMs) / 86_400_000.0, 1.0 / 24.0)
                val viewsVal = vc ?: 0L
                val likesVal = lc ?: 0L
                val commentsVal = cc ?: 0L
                val hasViews = vc != null
                val hasEng = hasViews && viewsVal > 0L && (lc != null || cc != null)

                rawRows.add(
                    VideoRow(
                        videoId = vid,
                        title = sn.optString("title"),
                        description = sn.optString("description", ""),
                        publishedAt = pub,
                        viewCount = viewsVal,
                        likeCount = likesVal,
                        commentCount = commentsVal,
                        viewsAvailable = hasViews,
                        likesAvailable = lc != null,
                        commentsAvailable = cc != null,
                        durationSeconds = OpenOutlierScorer.parseDurationToSeconds(cd?.optString("duration")),
                        definition = cd?.optString("definition", "sd") ?: "sd",
                        caption = cd?.optString("caption") == "true",
                        tags = tags,
                        categoryId = sn.optString("categoryId", ""),
                        thumbnail = thumb,
                        ageDays = ageDays,
                        viewsPerDay = if (hasViews) viewsVal / ageDays else 0.0,
                        engagementRate = if (hasEng) (likesVal + commentsVal).toDouble() / viewsVal else 0.0,
                        likeRatio = if (hasViews && viewsVal > 0L && lc != null) likesVal.toDouble() / viewsVal else 0.0,
                    )
                )
            }
        }

        if (rawRows.isEmpty()) throw IllegalStateException("No public uploads with usable metadata were returned.")
        val sampleMedian = OpenOutlierScorer.median(rawRows.filter { it.viewsAvailable }.map { it.viewCount.toDouble() }) ?: 0.0
        val rows = rawRows.map { r ->
            r.copy(outlierScore = if (r.viewsAvailable && sampleMedian > 0.0) r.viewCount / sampleMedian else 0.0)
        }
        val summary = computeSummary(rows)
        val dataset = ChannelDataset(channelMeta, summary, rows, Instant.ofEpochMilli(nowMs).toString())
        return buildAnalysis(dataset, formatFilter, timeframeFilter, sortMode, nowMs)
    }

    private suspend fun resolveChannelId(input: String, apiKey: String): String {
        extractChannelId(input)?.let { return it }
        extractChannelHandle(input)?.let { handle ->
            val json = callTracked("channels", mapOf("part" to "id", "forHandle" to handle), apiKey)
            val id = json.optJSONArray("items")?.optJSONObject(0)?.optString("id").orEmpty()
            if (Regex("^UC[\\w-]{20,}$", RegexOption.IGNORE_CASE).matches(id)) return id
            throw IllegalArgumentException("YouTube could not resolve handle @$handle.")
        }
        extractChannelUsername(input)?.let { username ->
            val json = callTracked("channels", mapOf("part" to "id", "forUsername" to username), apiKey)
            val id = json.optJSONArray("items")?.optJSONObject(0)?.optString("id").orEmpty()
            if (Regex("^UC[\\w-]{20,}$", RegexOption.IGNORE_CASE).matches(id)) return id
            throw IllegalArgumentException("YouTube could not resolve legacy user \"$username\".")
        }
        extractCustomSlug(input)?.let { slug ->
            if (!apiClient.hasSearchQuota(1)) {
                throw YouTubeQuotaLimitException("Daily YouTube search quota reached; use a UC... channel ID or @handle instead.")
            }
            val json = try {
                val res = apiClient.callApiJson(
                    "search",
                    mapOf("part" to "snippet", "type" to "channel", "q" to slug, "maxResults" to "1"),
                    apiKey,
                )
                prefs.recordQuotaUsage(searchRequests = 1)
                res
            } catch (e: YouTubeApiException) {
                prefs.recordQuotaUsage(searchRequests = 1)
                throw e
            } catch (e: Exception) {
                prefs.recordQuotaUsage(uncertainSearchCalls = 1)
                throw e
            }
            val id = json.optJSONArray("items")?.optJSONObject(0)?.optJSONObject("id")?.optString("channelId").orEmpty()
            if (Regex("^UC[\\w-]{20,}$", RegexOption.IGNORE_CASE).matches(id)) return id
            throw IllegalArgumentException("YouTube could not resolve custom channel \"$slug\".")
        }
        throw IllegalArgumentException("Enter a channel ID (UC...), /channel/UC..., @handle, /user/, or /c/ URL.")
    }

    private suspend fun callTracked(endpoint: String, params: Map<String, String>, apiKey: String) =
        try {
            val res = apiClient.callApiJson(endpoint, params, apiKey)
            prefs.recordQuotaUsage(units = 1, detailRequests = 1)
            res
        } catch (e: YouTubeApiException) {
            prefs.recordQuotaUsage(units = 1, detailRequests = 1)
            throw e
        } catch (e: Exception) {
            prefs.recordQuotaUsage(uncertainGeneralRequests = 1)
            throw e
        }

    fun buildAnalysis(
        dataset: ChannelDataset,
        formatFilter: ChannelFormatFilter = ChannelFormatFilter.ALL,
        timeframeFilter: ChannelTimeframeFilter = ChannelTimeframeFilter.ALL,
        sortMode: ChannelSortMode = ChannelSortMode.MOMENTUM,
        nowMs: Long = System.currentTimeMillis(),
    ): ChannelAnalysis = buildChannelAnalysis(dataset, formatFilter, timeframeFilter, sortMode, nowMs)
}
