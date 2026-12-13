package com.example.mohsenscout.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface ScoutDao {
    // Saved Stories
    @Query("SELECT * FROM saved_stories ORDER BY savedAt DESC")
    fun observeSavedStories(): Flow<List<SavedStoryEntity>>

    @Query("SELECT * FROM saved_stories")
    suspend fun getSavedStories(): List<SavedStoryEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSavedStory(entity: SavedStoryEntity)

    @Query("DELETE FROM saved_stories WHERE id = :id")
    suspend fun deleteSavedStory(id: String)

    // Saved Videos
    @Query("SELECT * FROM saved_videos ORDER BY savedAt DESC")
    fun observeSavedVideos(): Flow<List<SavedVideoEntity>>

    @Query("SELECT * FROM saved_videos")
    suspend fun getSavedVideos(): List<SavedVideoEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSavedVideo(entity: SavedVideoEntity)

    @Query("DELETE FROM saved_videos WHERE id = :id")
    suspend fun deleteSavedVideo(id: String)

    // Desk Snapshots
    @Query("SELECT * FROM desk_snapshots WHERE desk = :desk LIMIT 1")
    suspend fun getDeskSnapshot(desk: String): DeskSnapshotEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertDeskSnapshot(entity: DeskSnapshotEntity)

    @Query("DELETE FROM desk_snapshots")
    suspend fun clearDeskSnapshots()

    // Cached Articles
    @Query("SELECT * FROM cached_articles WHERE storyId = :storyId LIMIT 1")
    suspend fun getCachedArticle(storyId: String): CachedArticleEntity?

    @Query("SELECT storyId FROM cached_articles")
    suspend fun getCachedArticleIds(): List<String>

    @Query("SELECT COUNT(*) FROM cached_articles")
    suspend fun countCachedArticles(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertCachedArticle(entity: CachedArticleEntity)

    @Query("DELETE FROM cached_articles WHERE storyId NOT IN (:keepIds)")
    suspend fun deleteCachedArticlesExcept(keepIds: List<String>)

    @Query("DELETE FROM cached_articles")
    suspend fun clearAllCachedArticles()

    // Cached Translations
    @Query("SELECT * FROM cached_translations WHERE kind = :kind AND itemId = :itemId LIMIT 1")
    suspend fun getCachedTranslation(kind: String, itemId: String): CachedTranslationEntity?

    @Query("SELECT COUNT(*) FROM cached_translations")
    suspend fun countCachedTranslations(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertCachedTranslation(entity: CachedTranslationEntity)

    @Query("DELETE FROM cached_translations WHERE NOT (kind = 'story' AND itemId IN (:keepStoryIds))")
    suspend fun deleteTranslationsExceptStories(keepStoryIds: List<String>)

    @Query("DELETE FROM cached_translations")
    suspend fun clearAllTranslations()

    // Research Projects
    @Query("SELECT * FROM research_projects ORDER BY updatedAt DESC")
    fun observeProjects(): Flow<List<ResearchProjectEntity>>

    @Query("SELECT * FROM research_projects")
    suspend fun getProjects(): List<ResearchProjectEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertProject(entity: ResearchProjectEntity)

    @Query("DELETE FROM research_projects WHERE id = :id")
    suspend fun deleteProject(id: String)

    // Annotations
    @Query("SELECT * FROM item_annotations")
    fun observeAnnotations(): Flow<List<AnnotationEntity>>

    @Query("SELECT * FROM item_annotations")
    suspend fun getAnnotations(): List<AnnotationEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAnnotation(entity: AnnotationEntity)

    @Query("DELETE FROM item_annotations WHERE `key` = :key")
    suspend fun deleteAnnotation(key: String)

    // Timestamp Notes
    @Query("SELECT * FROM timestamp_notes ORDER BY seconds ASC, createdAt ASC")
    fun observeAllTimestampNotes(): Flow<List<TimestampNoteEntity>>

    @Query("SELECT * FROM timestamp_notes")
    suspend fun getAllTimestampNotes(): List<TimestampNoteEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTimestampNote(entity: TimestampNoteEntity)

    @Query("DELETE FROM timestamp_notes WHERE id = :id")
    suspend fun deleteTimestampNote(id: String)

    // Watchlist
    @Query("SELECT * FROM watchlist_terms ORDER BY addedAt DESC")
    fun observeWatchlist(): Flow<List<WatchlistEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertWatchlist(entity: WatchlistEntity)

    @Query("DELETE FROM watchlist_terms WHERE term = :term")
    suspend fun deleteWatchlist(term: String)

    // Glossary
    @Query("SELECT * FROM glossary_entries")
    fun observeGlossary(): Flow<List<GlossaryEntity>>

    @Query("SELECT * FROM glossary_entries")
    suspend fun getGlossary(): List<GlossaryEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertGlossary(entity: GlossaryEntity)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertGlossaryIgnore(entities: List<GlossaryEntity>)

    @Query("DELETE FROM glossary_entries WHERE id = :id")
    suspend fun deleteGlossary(id: String)

    // Custom Sources
    @Query("SELECT * FROM custom_sources ORDER BY addedAt DESC")
    fun observeCustomSources(): Flow<List<CustomSourceEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertCustomSource(entity: CustomSourceEntity)

    @Query("DELETE FROM custom_sources WHERE id = :id")
    suspend fun deleteCustomSource(id: String)

    // Saved Searches
    @Query("SELECT * FROM saved_searches ORDER BY createdAt DESC")
    fun observeSavedSearches(): Flow<List<SavedSearchEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSavedSearch(entity: SavedSearchEntity)

    @Query("DELETE FROM saved_searches WHERE id = :id")
    suspend fun deleteSavedSearch(id: String)

    // YouTube Query Cache
    @Query("SELECT * FROM youtube_query_cache ORDER BY savedAt DESC")
    suspend fun getYouTubeQueryCache(): List<YouTubeQueryCacheEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertYouTubeQueryCache(entity: YouTubeQueryCacheEntity)

    @Query("DELETE FROM youtube_query_cache WHERE savedAt < :cutoffMs")
    suspend fun deleteExpiredYouTubeQueryCache(cutoffMs: Long)

    @Query("DELETE FROM youtube_query_cache")
    suspend fun clearYouTubeQueryCache()

    // History
    @Query("SELECT * FROM history_items ORDER BY pinned DESC, viewedAt DESC LIMIT 120")
    fun observeHistory(): Flow<List<HistoryEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertHistory(entity: HistoryEntity)

    @Query("DELETE FROM history_items WHERE `key` = :key")
    suspend fun deleteHistory(key: String)

    @Query("DELETE FROM history_items WHERE pinned = 0")
    suspend fun clearUnpinnedHistory()

    // Session Cache
    @Query("SELECT * FROM session_cache WHERE sessionKey = :key LIMIT 1")
    suspend fun getSessionCache(key: String): SessionCacheEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSessionCache(entity: SessionCacheEntity)

    @Query("DELETE FROM session_cache")
    suspend fun clearSessionCache()

    // Diagnostics
    @Query("SELECT * FROM diagnostic_logs ORDER BY timestamp DESC LIMIT 120")
    fun observeDiagnostics(): Flow<List<DiagnosticLogEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertDiagnostic(entity: DiagnosticLogEntity)

    @Query("DELETE FROM diagnostic_logs")
    suspend fun clearDiagnostics()
}
