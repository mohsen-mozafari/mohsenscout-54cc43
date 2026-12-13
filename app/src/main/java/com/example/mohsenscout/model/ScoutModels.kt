package com.example.mohsenscout.model

import kotlinx.serialization.Serializable

@Serializable
enum class Desk(val id: String, val label: String) {
    SPACE("space", "Space News"),
    YOUTUBE("youtube", "YouTube News"),
}

@Serializable
data class Source(
    val name: String,
    val site: String,
    val feed: String? = null,
    val fallbackFeeds: List<String> = emptyList(),
    val official: Boolean = false,
    val relevance: Boolean = false,
    val isCustom: Boolean = false,
    val desk: Desk = Desk.SPACE,
)

@Serializable
data class Story(
    val id: String,
    val url: String,
    val publisher: String,
    val source: String,
    val official: Boolean = false,
    val archive: Boolean = false,
    val date: Long = 0L,
    val title: String,
    val summary: String = "",
    val body: String = "",
    val image: String? = null,
    val images: List<String> = emptyList(),
    val credit: String? = null,
)

enum class FeedHealthStatus(val label: String) {
    OK("Live"),
    STALE("Cached"),
    DEGRADED("Partial"),
    UNAVAILABLE("Offline"),
    REFERENCE("Reference"),
}

@Serializable
data class SourceDiagnostic(
    val name: String,
    val site: String,
    val feedUrl: String? = null,
    val status: FeedHealthStatus = FeedHealthStatus.OK,
    val storyCount: Int = 0,
    val latencyMs: Long = 0L,
    val error: String? = null,
)

@Serializable
data class FeedSnapshot(
    val desk: Desk,
    val stories: List<Story> = emptyList(),
    val diagnostics: List<SourceDiagnostic> = emptyList(),
    val fetchedAt: Long = 0L,
    val fromCache: Boolean = false,
    val notice: String? = null,
)

@Serializable
data class VideoStat(
    val label: String,
    val count: String,
)

@Serializable
data class Video(
    val id: String,
    val title: String,
    val description: String = "",
    val channel: String = "",
    val channelId: String = "",
    val channelSubscribers: Long? = null,
    val channelAvgViews: Double? = null,
    val date: String? = null,
    val image: String? = null,
    val duration: String? = null,
    val durationSeconds: Int? = null,
    val isHd: Boolean? = null,
    val hasCaptions: Boolean? = null,
    val liveStatus: String? = null,
    val stats: List<VideoStat> = emptyList(),
) {
    fun statValue(label: String): Long? =
        stats.firstOrNull { it.label == label }?.count?.toLongOrNull()
}

@Serializable
data class YouTubeOptions(
    val order: String = "relevance", // relevance, date, viewCount, rating
    val duration: String = "any", // any, short, medium, long
    val days: Int = 0,
    val count: Int = 25,
    val definition: String = "any", // any, high
    val caption: String = "any", // any, closedCaption
    val eventType: String = "any", // any, live, upcoming
    val language: String = "", // "", en, fa
    val regionCode: String = "", // "", US, GB, DE, JP, IR
) {
    fun activeFilterCount(): Int {
        var count = 0
        if (order != "relevance") count++
        if (eventType != "any") {
            count++
        } else if (duration != "any") {
            count++
        }
        if (days > 0) count++
        if (definition == "high") count++
        if (caption == "closedCaption") count++
        if (regionCode.isNotBlank()) count++
        if (language.isNotBlank()) count++
        return count
    }
}

@Serializable
data class QuotaBuckets(
    val searchRequests: Int = 0,
    val detailRequests: Int = 0,
    val directLookups: Int = 0,
    val keyTests: Int = 0,
    val paginationRequests: Int = 0,
    val uncertainRequests: Int = 0,
    val uncertainSearchCalls: Int = 0,
    val uncertainGeneralRequests: Int = 0,
)

@Serializable
data class QuotaTracker(
    val date: String,
    val used: Int = 0,
    val searchCalls: Int = 0,
    val buckets: QuotaBuckets = QuotaBuckets(),
)

data class VideoPage(
    val items: List<Video>,
    val nextPageToken: String? = null,
    val quotaCost: Int = 0,
    val searchCallsCost: Int = 0,
    val quotaBuckets: QuotaBuckets = QuotaBuckets(),
    val fromCache: Boolean = false,
    val partiallyEnriched: Boolean = false,
    val enrichmentWarning: String? = null,
)

enum class ProductionTag(val label: String) {
    VIDEO_IDEA("Video Idea"),
    SHORTS("Shorts"),
    SCRIPT("Script"),
    NEEDS_CHECK("Needs Check"),
    DONE("Done"),
}

@Serializable
data class ItemAnnotation(
    val key: String, // story:<id> or video:<id>
    val tag: String? = null,
    val note: String = "",
    val quotes: List<String> = emptyList(),
    val updatedAt: Long = System.currentTimeMillis(),
)

@Serializable
data class TimestampNote(
    val id: String,
    val videoId: String,
    val seconds: Int,
    val text: String,
    val createdAt: Long = System.currentTimeMillis(),
)

@Serializable
data class ResearchProject(
    val id: String,
    val name: String,
    val description: String = "",
    val storyIds: List<String> = emptyList(),
    val videoIds: List<String> = emptyList(),
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
)

@Serializable
data class GlossaryEntry(
    val id: String,
    val source: String,
    val target: String,
)

@Serializable
data class SavedSearch(
    val id: String,
    val query: String,
    val options: YouTubeOptions,
)

enum class ThemeMode(val id: String, val label: String) {
    COSMIC("cosmic", "Cosmic"),
    OBSIDIAN("obsidian", "Obsidian AMOLED"),
}

enum class TranslationMode(val id: String, val label: String) {
    AUTO("auto", "Auto"),
    ONLINE("online", "Online"),
    OFFLINE("offline", "Offline"),
}

enum class ModelStatus(val label: String) {
    CHECKING("Checking"),
    NOT_DOWNLOADED("Not Downloaded"),
    DOWNLOADING("Downloading"),
    READY("Ready"),
    ERROR("Error"),
}

@Serializable
data class DiagnosticEntry(
    val id: String,
    val timestamp: Long,
    val area: String,
    val level: String, // info, warn, error
    val message: String,
)

@Serializable
data class TranslatedStory(
    val title: String,
    val summary: String,
    val body: String,
    val engine: String = "online",
)

@Serializable
data class TranslatedVideo(
    val title: String,
    val description: String,
    val engine: String = "online",
)

@Serializable
data class TranslatedArticle(
    val title: String,
    val paragraphs: List<String>,
    val engine: String = "online",
)

data class CachedArticle(
    val storyId: String,
    val url: String,
    val title: String?,
    val paragraphs: List<String>,
    val fetchedAt: Long,
)
