package com.example.mohsenscout.data.youtube

import com.example.mohsenscout.model.OpportunityAnalysis
import com.example.mohsenscout.model.OpportunityBandCounts
import com.example.mohsenscout.model.OpportunityCandidate
import com.example.mohsenscout.model.OpportunityChannelSummary
import com.example.mohsenscout.model.OpportunityLengthSplit
import com.example.mohsenscout.model.OpportunitySimilarPair
import com.example.mohsenscout.model.RadarSortMode
import com.example.mohsenscout.model.ScoreBand
import com.example.mohsenscout.model.TitleFormat
import com.example.mohsenscout.model.Video
import java.time.Instant
import java.util.Locale
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

object OpenOutlierScorer {
    private val STOP_WORDS = setOf(
        "about", "after", "before", "from", "have", "into", "just", "like", "made",
        "more", "than", "that", "their", "them", "they", "this", "what", "when",
        "with", "your", "you", "how", "why", "video", "youtube",
    )

    fun parseDurationToSeconds(duration: String?): Int {
        if (duration.isNullOrBlank()) return 0
        val trimmed = duration.trim()
        if (trimmed.equals("LIVE", ignoreCase = true)) return 0
        if (trimmed.startsWith("P")) {
            val m = Regex("^PT(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?$").matchEntire(trimmed) ?: return 0
            val h = m.groupValues[1].toIntOrNull() ?: 0
            val min = m.groupValues[2].toIntOrNull() ?: 0
            val sec = m.groupValues[3].toIntOrNull() ?: 0
            return h * 3600 + min * 60 + sec
        }
        val parts = trimmed.split(':')
        if (parts.size !in 2..3) return 0
        val nums = parts.map { it.toIntOrNull() ?: return 0 }
        return if (nums.size == 2) nums[0] * 60 + nums[1]
        else nums[0] * 3600 + nums[1] * 60 + nums[2]
    }

    fun isShortDuration(durationSeconds: Int): Boolean = durationSeconds in 1..180

    fun getScoreBand(score: Double): ScoreBand = when {
        score >= 10.0 -> ScoreBand.FIRE
        score >= 5.0 -> ScoreBand.HOT
        else -> ScoreBand.WARM
    }

    fun computeChannelSizeFactor(subscribers: Long, medianViews: Double): Double {
        if (subscribers <= 0L) return 1.0
        val reachRatio = medianViews / max(subscribers.toDouble(), 1.0)
        val clamped = max(0.5, min(2.0, 1.0 + (0.15 - reachRatio)))
        return round(clamped * 10_000.0) / 10_000.0
    }

    fun computeMomentumScore(
        score: Double,
        velocity: Double,
        subscribers: Long,
        medianViews: Double,
    ): Double {
        val sizeFactor = computeChannelSizeFactor(subscribers, medianViews)
        val velocityFactor = log10(max(velocity, 1.0))
        val raw = score * sizeFactor * max(1.0, velocityFactor)
        return round(raw * 10_000.0) / 10_000.0
    }

    fun tokenizeTitle(title: String): List<String> =
        title.lowercase(Locale.US)
            .replace(Regex("[^\\p{L}\\p{N}\\s]+"), " ")
            .split(Regex("\\s+"))
            .filter { it.length >= 3 && it !in STOP_WORDS }

    fun summarizePatterns(titles: List<String>): List<String> {
        val counts = HashMap<String, Int>()
        for (title in titles) {
            for (token in tokenizeTitle(title)) {
                counts[token] = (counts[token] ?: 0) + 1
            }
        }
        return counts.entries.sortedByDescending { it.value }.take(8).map { it.key }
    }

    fun similarityScore(left: String, right: String): Double {
        val l = tokenizeTitle(left).toSet()
        val r = tokenizeTitle(right).toSet()
        if (l.isEmpty() || r.isEmpty()) return 0.0
        val overlap = l.count { it in r }
        val union = (l + r).size
        return if (union > 0) overlap.toDouble() / union else 0.0
    }

    fun classifyTitleFormat(title: String): TitleFormat {
        val trimmed = title.trim()
        return when {
            Regex("^[\\d۰-۹٠-٩]+").containsMatchIn(trimmed) -> TitleFormat.NUMBER_LED
            trimmed.contains("?") || trimmed.contains("؟") -> TitleFormat.QUESTION
            Regex("how ", RegexOption.IGNORE_CASE).containsMatchIn(trimmed) -> TitleFormat.HOW_TO
            Regex("\\bI(?:\\s|['’]m\\b)", RegexOption.IGNORE_CASE).containsMatchIn(trimmed) -> TitleFormat.PERSONAL_STORY
            else -> TitleFormat.STATEMENT
        }
    }

    fun median(values: List<Double>): Double? {
        if (values.isEmpty()) return null
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[mid] else (sorted[mid - 1] + sorted[mid]) / 2.0
    }

    fun compactCount(value: Double): String = when {
        value >= 1_000_000 -> String.format(Locale.US, "%.1fM", value / 1_000_000.0)
        value >= 1_000 -> String.format(Locale.US, "%.1fK", value / 1_000.0)
        else -> round(value).toLong().toString()
    }

    fun computeViewVelocityPerDay(video: Video, nowMs: Long = System.currentTimeMillis()): Pair<String, Double>? {
        val views = video.statValue("views") ?: return null
        val publishedMs = video.date?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return null
        if (views <= 0L || publishedMs > nowMs + 60_000L) return null
        val ageHours = max(1.0, (nowMs - publishedMs) / 3_600_000.0)
        val perDay = (views.toDouble() / ageHours) * 24.0
        val label = if (ageHours < 48.0) "${compactCount(views.toDouble() / ageHours)}/hr" else "${compactCount(perDay)}/day"
        return label to perDay
    }

    fun analyzeOpportunityVideos(
        videos: List<Video>,
        sortMode: RadarSortMode = RadarSortMode.OUTLIER,
        nowMs: Long = System.currentTimeMillis(),
    ): OpportunityAnalysis {
        data class RowTmp(
            val video: Video,
            val publishedMs: Long,
            val views: Long?,
            val likes: Long?,
            val comments: Long?,
            val viewsPerDay: Double?,
            val engagementRatePct: Double?,
            val format: TitleFormat,
            val durationSec: Int?,
            val isShort: Boolean?,
        )

        val rows = videos.map { video ->
            val publishedMs = video.date?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
            val futureDated = publishedMs != null && publishedMs > nowMs
            val views = if (futureDated) null else video.statValue("views")
            val likes = if (futureDated) null else video.statValue("likes")
            val comments = if (futureDated) null else video.statValue("comments")
            val perDay = computeViewVelocityPerDay(video, nowMs)?.second
            val eng = if (views != null && views > 0L && (likes != null || comments != null)) {
                (((likes ?: 0L) + (comments ?: 0L)).toDouble() / views.toDouble()) * 100.0
            } else null
            val durSec = video.durationSeconds?.takeIf { it > 0 }
                ?: parseDurationToSeconds(video.duration).takeIf { it > 0 }
            val isShort = durSec?.let { isShortDuration(it) }
            RowTmp(
                video = video,
                publishedMs = publishedMs ?: 0L,
                views = views,
                likes = likes,
                comments = comments,
                viewsPerDay = perDay,
                engagementRatePct = eng,
                format = classifyTitleFormat(video.title),
                durationSec = durSec,
                isShort = isShort,
            )
        }

        val medianViews = median(rows.mapNotNull { it.views?.toDouble() })
        val medianViewsPerDay = median(rows.mapNotNull { it.viewsPerDay })
        val engagements = rows.mapNotNull { it.engagementRatePct }
        val avgEngagementPct = if (engagements.isNotEmpty()) engagements.average() else null

        val rawCandidates = rows.map { r ->
            val rel = if (r.views != null && medianViews != null && medianViews > 0.0) {
                r.views.toDouble() / medianViews
            } else null
            val channelAvg = r.video.channelAvgViews?.takeIf { it > 0.0 }
            val combinedRatio = if (rel != null) {
                if (channelAvg != null && r.views != null) {
                    val chLift = r.views.toDouble() / channelAvg
                    (rel * 0.55) + (chLift * 0.45)
                } else {
                    rel
                }
            } else null
            val subs = r.video.channelSubscribers ?: 0L
            val baselineForSize = channelAvg ?: (medianViews ?: 0.0)
            val momentum = if (combinedRatio != null && r.viewsPerDay != null) {
                computeMomentumScore(combinedRatio, r.viewsPerDay, subs, baselineForSize)
            } else null
            OpportunityCandidate(
                video = r.video,
                views = r.views,
                likes = r.likes,
                comments = r.comments,
                viewsPerDay = r.viewsPerDay,
                engagementRatePct = r.engagementRatePct,
                relativeToMedian = rel,
                momentumScore = momentum,
                band = momentum?.let { getScoreBand(it) },
                titleFormat = r.format,
                durationSeconds = r.durationSec,
                isShort = r.isShort,
            ) to r.publishedMs
        }

        val comparator: Comparator<Pair<OpportunityCandidate, Long>> = when (sortMode) {
            RadarSortMode.OUTLIER -> compareByDescending<Pair<OpportunityCandidate, Long>> { it.first.momentumScore ?: -1.0 }
                .thenByDescending { it.first.viewsPerDay ?: -1.0 }
                .thenByDescending { it.second }
            RadarSortMode.VELOCITY -> compareByDescending<Pair<OpportunityCandidate, Long>> { it.first.viewsPerDay ?: -1.0 }
                .thenByDescending { it.first.momentumScore ?: -1.0 }
                .thenByDescending { it.second }
            RadarSortMode.VIEWS -> compareByDescending<Pair<OpportunityCandidate, Long>> { it.first.views ?: -1L }
                .thenByDescending { it.first.momentumScore ?: -1.0 }
                .thenByDescending { it.second }
            RadarSortMode.RECENT -> compareByDescending<Pair<OpportunityCandidate, Long>> { it.second }
                .thenByDescending { it.first.momentumScore ?: -1.0 }
        }
        val candidates = rawCandidates.sortedWith(comparator).map { it.first }

        val formatCounts = TitleFormat.entries.associateWith { 0 }.toMutableMap()
        var fire = 0; var hot = 0; var warm = 0; var unscored = 0
        var shortCount = 0; var longCount = 0
        val shortViews = ArrayList<Double>()
        val longViews = ArrayList<Double>()

        for (c in candidates) {
            formatCounts[c.titleFormat] = (formatCounts[c.titleFormat] ?: 0) + 1
            when (c.band) {
                ScoreBand.FIRE -> fire++
                ScoreBand.HOT -> hot++
                ScoreBand.WARM -> warm++
                null -> unscored++
            }
            when (c.isShort) {
                true -> { shortCount++; c.views?.let { shortViews.add(it.toDouble()) } }
                false -> { longCount++; c.views?.let { longViews.add(it.toDouble()) } }
                null -> Unit
            }
        }

        // Top channels summary
        val chMap = LinkedHashMap<String, MutableList<OpportunityCandidate>>()
        candidates.forEach { c ->
            val ch = c.video.channel.trim()
            if (ch.isNotEmpty()) chMap.getOrPut(ch) { mutableListOf() }.add(c)
        }
        val topChannels = chMap.map { (ch, list) ->
            val vels = list.mapNotNull { it.viewsPerDay }
            val best = list.mapNotNull { it.momentumScore }.maxOrNull()
            OpportunityChannelSummary(ch, list.size, if (vels.isNotEmpty()) vels.average() else null, best)
        }.sortedWith(compareByDescending<OpportunityChannelSummary> { it.count }.thenByDescending { it.bestScore ?: -1.0 }).take(4)

        // Similar pairs
        val sample = candidates.take(20)
        val pairs = ArrayList<OpportunitySimilarPair>()
        for (i in sample.indices) {
            for (j in i + 1 until sample.size) {
                val lt = sample[i].video.title
                val rt = sample[j].video.title
                if (lt.equals(rt, ignoreCase = true)) continue
                val sim = similarityScore(lt, rt)
                if (sim >= 0.35) pairs.add(OpportunitySimilarPair(lt, rt, sim))
            }
        }

        return OpportunityAnalysis(
            candidates = candidates,
            medianViews = medianViews,
            medianViewsPerDay = medianViewsPerDay,
            avgEngagementPct = avgEngagementPct,
            titleFormats = formatCounts,
            bandCounts = OpportunityBandCounts(fire, hot, warm, unscored),
            lengthSplit = OpportunityLengthSplit(shortCount, longCount, median(shortViews), median(longViews)),
            topPatterns = summarizePatterns(candidates.map { it.video.title }),
            topChannels = topChannels,
            similarPairs = pairs.sortedByDescending { it.similarity }.take(3),
            analyzedVideos = videos.size,
            scoredVideos = candidates.count { it.momentumScore != null },
        )
    }
}
