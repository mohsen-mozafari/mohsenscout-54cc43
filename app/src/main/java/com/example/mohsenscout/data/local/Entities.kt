package com.example.mohsenscout.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "saved_stories")
data class SavedStoryEntity(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val savedAt: Long,
)

@Entity(tableName = "saved_videos")
data class SavedVideoEntity(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val savedAt: Long,
)

@Entity(tableName = "desk_snapshots")
data class DeskSnapshotEntity(
    @PrimaryKey val desk: String,
    val payloadJson: String,
    val fetchedAt: Long,
)

@Entity(tableName = "cached_articles")
data class CachedArticleEntity(
    @PrimaryKey val storyId: String,
    val url: String,
    val title: String?,
    val paragraphsJson: String,
    val fetchedAt: Long,
)

@Entity(tableName = "cached_translations", primaryKeys = ["kind", "itemId"])
data class CachedTranslationEntity(
    val kind: String, // story, video, article
    val itemId: String,
    val fingerprint: String,
    val payloadJson: String,
    val updatedAt: Long,
)

@Entity(tableName = "research_projects")
data class ResearchProjectEntity(
    @PrimaryKey val id: String,
    val name: String,
    val description: String,
    val storyIdsJson: String,
    val videoIdsJson: String,
    val createdAt: Long,
    val updatedAt: Long,
)

@Entity(tableName = "item_annotations")
data class AnnotationEntity(
    @PrimaryKey val key: String, // story:<id> or video:<id>
    val tag: String?,
    val note: String,
    val quotesJson: String,
    val updatedAt: Long,
)

@Entity(tableName = "timestamp_notes")
data class TimestampNoteEntity(
    @PrimaryKey val id: String,
    val videoId: String,
    val seconds: Int,
    val text: String,
    val createdAt: Long,
)

@Entity(tableName = "watchlist_terms")
data class WatchlistEntity(
    @PrimaryKey val term: String,
    val addedAt: Long,
)

@Entity(tableName = "glossary_entries")
data class GlossaryEntity(
    @PrimaryKey val id: String,
    val source: String,
    val target: String,
)

@Entity(tableName = "custom_sources")
data class CustomSourceEntity(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val addedAt: Long,
)

@Entity(tableName = "saved_searches")
data class SavedSearchEntity(
    @PrimaryKey val id: String,
    val query: String,
    val optionsJson: String,
    val createdAt: Long,
)

@Entity(tableName = "youtube_query_cache")
data class YouTubeQueryCacheEntity(
    @PrimaryKey val cacheKey: String,
    val query: String,
    val optionsJson: String,
    val itemsJson: String,
    val savedAt: Long,
)

@Entity(tableName = "history_items")
data class HistoryEntity(
    @PrimaryKey val key: String, // story:<id> or video:<id>
    val kind: String,
    val itemId: String,
    val title: String,
    val subtitle: String,
    val payloadJson: String,
    val pinned: Boolean,
    val viewedAt: Long,
)

@Entity(tableName = "session_cache")
data class SessionCacheEntity(
    @PrimaryKey val sessionKey: String,
    val payloadJson: String,
    val savedAt: Long,
)

@Entity(tableName = "diagnostic_logs")
data class DiagnosticLogEntity(
    @PrimaryKey val id: String,
    val timestamp: Long,
    val area: String,
    val level: String,
    val message: String,
)
