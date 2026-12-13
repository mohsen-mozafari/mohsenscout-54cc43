package com.example.mohsenscout.model

import kotlinx.serialization.Serializable

@Serializable
enum class ScoreBand(val label: String) {
    FIRE("Breakout"),
    HOT("Momentum"),
    WARM("Baseline"),
}

@Serializable
enum class TitleFormat(val label: String) {
    NUMBER_LED("Number-led"),
    QUESTION("Question"),
    HOW_TO("How-to"),
    PERSONAL_STORY("Personal story"),
    STATEMENT("Statement"),
}

enum class RadarSortMode(val id: String, val label: String, val apiOrder: String) {
    OUTLIER("outlier", "Outlier Score", "relevance"),
    VELOCITY("velocity", "Velocity/Day", "relevance"),
    VIEWS("views", "Top Views", "viewCount"),
    RECENT("recent", "Newest", "date"),
}

enum class ChannelFormatFilter(val label: String) {
    ALL("All"),
    SHORTS("Shorts ≤3m"),
    LONG("Long >3m"),
}

enum class ChannelTimeframeFilter(val label: String, val days: Int) {
    ALL("All", 0),
    DAYS_30("30d", 30),
    DAYS_90("90d", 90),
    DAYS_365("1y", 365),
}

enum class ChannelSortMode(val label: String) {
    MOMENTUM("Outlier"),
    VELOCITY("Views/Day"),
    VIEWS("Views"),
    RECENT("Newest"),
}

data class OpportunityCandidate(
    val video: Video,
    val views: Long?,
    val likes: Long?,
    val comments: Long?,
    val viewsPerDay: Double?,
    val engagementRatePct: Double?,
    val relativeToMedian: Double?,
    val momentumScore: Double?,
    val band: ScoreBand?,
    val titleFormat: TitleFormat,
    val durationSeconds: Int?,
    val isShort: Boolean?,
)

data class OpportunityChannelSummary(
    val channel: String,
    val count: Int,
    val avgViewsPerDay: Double?,
    val bestScore: Double?,
)

data class OpportunitySimilarPair(
    val leftTitle: String,
    val rightTitle: String,
    val similarity: Double,
)

data class OpportunityLengthSplit(
    val shortCount: Int,
    val longCount: Int,
    val shortMedianViews: Double?,
    val longMedianViews: Double?,
)

data class OpportunityBandCounts(
    val fire: Int,
    val hot: Int,
    val warm: Int,
    val unscored: Int,
)

data class OpportunityAnalysis(
    val candidates: List<OpportunityCandidate>,
    val medianViews: Double?,
    val medianViewsPerDay: Double?,
    val avgEngagementPct: Double?,
    val titleFormats: Map<TitleFormat, Int>,
    val bandCounts: OpportunityBandCounts,
    val lengthSplit: OpportunityLengthSplit,
    val topPatterns: List<String>,
    val topChannels: List<OpportunityChannelSummary>,
    val similarPairs: List<OpportunitySimilarPair>,
    val analyzedVideos: Int,
    val scoredVideos: Int,
)

@Serializable
data class ChannelMeta(
    val id: String,
    val title: String,
    val description: String = "",
    val publishedAt: String = "",
    val subscriberCount: Long = 0L,
    val totalViewCount: Long = 0L,
    val videoCount: Int = 0,
    val subscriberCountAvailable: Boolean = false,
    val totalViewCountAvailable: Boolean = false,
    val videoCountAvailable: Boolean = false,
    val uploadsPlaylistId: String = "",
    val thumbnail: String = "",
    val country: String? = null,
)

@Serializable
data class VideoRow(
    val videoId: String,
    val title: String,
    val description: String = "",
    val publishedAt: String,
    val viewCount: Long = 0L,
    val likeCount: Long = 0L,
    val commentCount: Long = 0L,
    val viewsAvailable: Boolean = true,
    val likesAvailable: Boolean = true,
    val commentsAvailable: Boolean = true,
    val durationSeconds: Int = 0,
    val definition: String = "sd",
    val caption: Boolean = false,
    val tags: List<String> = emptyList(),
    val categoryId: String = "",
    val thumbnail: String = "",
    val ageDays: Double = 1.0,
    val viewsPerDay: Double = 0.0,
    val engagementRate: Double = 0.0,
    val likeRatio: Double = 0.0,
    val outlierScore: Double = 0.0,
)

@Serializable
data class ChannelSummary(
    val videoCount: Int,
    val totalViews: Long,
    val medianViews: Double,
    val meanViews: Double,
    val avgUploadGapDays: Double?,
    val bestDayOfWeek: String?,
    val bestHourUtc: Int?,
    val topPerformers: List<VideoRow>,
    val bottomPerformers: List<VideoRow>,
)

@Serializable
data class ChannelDataset(
    val channel: ChannelMeta,
    val summary: ChannelSummary,
    val videos: List<VideoRow>,
    val generatedAt: String,
)

data class BestTimeSlot(
    val day: String,
    val hourUtc: Int,
    val averageViews: Double,
    val uploadCount: Int,
)

data class RelatedTitlePair(
    val firstTitle: String,
    val secondTitle: String,
    val similarity: Double,
)

data class RankedChannelVideo(
    val row: VideoRow,
    val momentumScore: Double?,
    val band: ScoreBand?,
    val contentType: String, // "long", "short", "unknown"
    val titleFormat: TitleFormat,
)

data class DistributionBucket(
    val label: String,
    val min: Long,
    val max: Long,
    val count: Int,
)

data class DurationSplitStats(
    val shortsCount: Int,
    val shortsMedianViews: Double,
    val longCount: Int,
    val longMedianViews: Double,
)

data class WordCount(val word: String, val count: Int)
data class TagCount(val tag: String, val count: Int)

data class ChannelAnalysis(
    val channelId: String,
    val dataset: ChannelDataset,
    val candidates: List<RankedChannelVideo>,
    val filteredVideoCount: Int,
    val activeBaselineMedian: Double,
    val viewsSkew: Double?,
    val consistencyCV: Double?,
    val uploadsPerMonth: Double?,
    val durationSplit: DurationSplitStats,
    val distribution: List<DistributionBucket>,
    val bestTimes: List<BestTimeSlot>,
    val topTags: List<TagCount>,
    val winningTitleWords: List<WordCount>,
    val titlePatterns: List<String>,
    val velocityLeaders: List<VideoRow>,
    val relatedTitlePairs: List<RelatedTitlePair>,
)

@Serializable
data class ScoutRunConfig(
    val topic: String,
    val since: String = "month", // any, hour, today, week, month, year
    val length: String = "any", // any, short, medium, long
    val sort: String = "breakout", // breakout, momentum, views, engagement, recent
    val maxResults: Int = 20,
)

@Serializable
data class ScoutVideoRow(
    val rank: Int,
    val videoId: String,
    val title: String,
    val videoUrl: String,
    val channelTitle: String,
    val channelUrl: String,
    val channelId: String,
    val subscribers: Long,
    val subscribersFormatted: String,
    val views: Long,
    val viewsFormatted: String,
    val likes: Long,
    val comments: Long,
    val durationSec: Int,
    val durationFormatted: String,
    val contentFormat: String, // Short, Long
    val publishedAt: String,
    val publishedDate: String,
    val ageDays: Double,
    val viewsPerDay: Double,
    val viewsPerDayFormatted: String,
    val viewsPerSub: Double,
    val likeRatePct: Double,
    val engagementRatePct: Double,
    val channelBaselineViews: Double,
    val channelOutlierRatio: Double,
    val breakoutScore: Double,
    val momentumScore: Double,
    val band: String,
    val definition: String,
    val caption: Boolean,
    val categoryName: String,
    val tags: String,
    val thumbnailUrl: String,
    val descriptionSnippet: String,
)

@Serializable
data class ScoutChannelRow(
    val channelId: String,
    val channelTitle: String,
    val channelUrl: String,
    val subscribers: Long,
    val subscribersFormatted: String,
    val totalChannelViews: Long,
    val totalChannelVideos: Int,
    val avgTopicViews: Double,
    val bestBreakout: Double,
    val videosInSample: Int,
)

@Serializable
data class ScoutWorkbookResult(
    val topic: String,
    val since: String,
    val length: String,
    val sort: String,
    val maxResults: Int = 20,
    val collectedAt: String,
    val videoCount: Int,
    val channelCount: Int,
    val breakoutCount: Int,
    val momentumCount: Int,
    val topBreakout: Double,
    val medianViews: Double,
    val totalViews: Long,
    val excelPath: String,
    val excelFilename: String,
    val videos: List<ScoutVideoRow>,
    val channels: List<ScoutChannelRow>,
    val quotaUnitsUsed: Int,
    val searchCallsUsed: Int,
)

data class ScoutReportFile(
    val name: String,
    val path: String,
    val sizeBytes: Long,
    val modifiedAt: Long,
)
