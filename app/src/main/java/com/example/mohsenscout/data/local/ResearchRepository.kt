package com.example.mohsenscout.data.local

import android.content.Context
import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.SourcesCatalog
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.DiagnosticEntry
import com.example.mohsenscout.model.GlossaryEntry
import com.example.mohsenscout.model.ItemAnnotation
import com.example.mohsenscout.model.ResearchProject
import com.example.mohsenscout.model.SavedSearch
import com.example.mohsenscout.model.Source
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.TimestampNote
import com.example.mohsenscout.model.TranslatedStory
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.model.YouTubeOptions
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

data class HistoryItem(
    val key: String,
    val kind: String, // "story" or "video"
    val itemId: String,
    val title: String,
    val subtitle: String,
    val payloadJson: String,
    val pinned: Boolean,
    val viewedAt: Long,
)

data class StorageStats(
    val dbBytes: Long,
    val cachedArticleCount: Int,
    val cachedTranslationCount: Int,
    val scoutReportsCount: Int,
    val scoutReportsBytes: Long,
)

class ResearchRepository(
    private val context: Context,
    private val dao: ScoutDao,
    val prefs: PreferencesRepository,
) {
    private val json = Json { ignoreUnknownKeys = true }

    val savedStories: Flow<List<Story>> = dao.observeSavedStories().map { list ->
        list.mapNotNull { runCatching { json.decodeFromString<Story>(it.payloadJson) }.getOrNull() }
    }

    val savedVideos: Flow<List<Video>> = dao.observeSavedVideos().map { list ->
        list.mapNotNull { runCatching { json.decodeFromString<Video>(it.payloadJson) }.getOrNull() }
    }

    val projects: Flow<List<ResearchProject>> = dao.observeProjects().map { list ->
        list.map { e ->
            ResearchProject(
                id = e.id,
                name = e.name,
                description = e.description,
                storyIds = runCatching { json.decodeFromString<List<String>>(e.storyIdsJson) }.getOrDefault(emptyList()),
                videoIds = runCatching { json.decodeFromString<List<String>>(e.videoIdsJson) }.getOrDefault(emptyList()),
                createdAt = e.createdAt,
                updatedAt = e.updatedAt,
            )
        }
    }

    val annotations: Flow<Map<String, ItemAnnotation>> = dao.observeAnnotations().map { list ->
        list.associate { e ->
            e.key to ItemAnnotation(
                key = e.key,
                tag = e.tag,
                note = e.note,
                quotes = runCatching { json.decodeFromString<List<String>>(e.quotesJson) }.getOrDefault(emptyList()),
                updatedAt = e.updatedAt,
            )
        }
    }

    val timestampNotes: Flow<Map<String, List<TimestampNote>>> = dao.observeAllTimestampNotes().map { list ->
        list.map {
            TimestampNote(
                id = it.id,
                videoId = it.videoId,
                seconds = it.seconds,
                text = it.text,
                createdAt = it.createdAt,
            )
        }.groupBy { it.videoId }
    }

    val watchlist: Flow<List<String>> = dao.observeWatchlist().map { list -> list.map { it.term } }

    val glossary: Flow<List<GlossaryEntry>> = dao.observeGlossary().map { list ->
        list.map { GlossaryEntry(it.id, it.source, it.target) }
    }

    val customSources: Flow<List<Source>> = dao.observeCustomSources().map { list ->
        list.mapNotNull { runCatching { json.decodeFromString<Source>(it.payloadJson) }.getOrNull() }
    }

    val savedSearches: Flow<List<SavedSearch>> = dao.observeSavedSearches().map { list ->
        list.map { e ->
            SavedSearch(
                id = e.id,
                query = e.query,
                options = runCatching { json.decodeFromString<YouTubeOptions>(e.optionsJson) }.getOrDefault(YouTubeOptions()),
            )
        }
    }

    val history: Flow<List<HistoryItem>> = dao.observeHistory().map { list ->
        list.map {
            HistoryItem(
                key = it.key,
                kind = it.kind,
                itemId = it.itemId,
                title = it.title,
                subtitle = it.subtitle,
                payloadJson = it.payloadJson,
                pinned = it.pinned,
                viewedAt = it.viewedAt,
            )
        }
    }

    val diagnostics: Flow<List<DiagnosticEntry>> = dao.observeDiagnostics().map { list ->
        list.map { DiagnosticEntry(it.id, it.timestamp, it.area, it.level, it.message) }
    }

    suspend fun ensureDefaultGlossary() {
        val current = dao.getGlossary()
        if (current.isEmpty()) {
            dao.insertGlossaryIgnore(
                SourcesCatalog.defaultGlossary.map { GlossaryEntity(it.id, it.source, it.target) }
            )
        }
    }

    suspend fun toggleSaveStory(story: Story, currentSavedIds: Set<String>) {
        if (story.id in currentSavedIds) {
            dao.deleteSavedStory(story.id)
        } else {
            dao.upsertSavedStory(
                SavedStoryEntity(
                    id = story.id,
                    payloadJson = json.encodeToString(Story.serializer(), story),
                    savedAt = System.currentTimeMillis(),
                )
            )
        }
    }

    suspend fun toggleSaveVideo(video: Video, currentSavedIds: Set<String>) {
        if (video.id in currentSavedIds) {
            dao.deleteSavedVideo(video.id)
        } else {
            dao.upsertSavedVideo(
                SavedVideoEntity(
                    id = video.id,
                    payloadJson = json.encodeToString(Video.serializer(), video),
                    savedAt = System.currentTimeMillis(),
                )
            )
        }
    }

    suspend fun createProject(name: String, description: String = ""): ResearchProject {
        val now = System.currentTimeMillis()
        val project = ResearchProject(
            id = "proj_${UUID.randomUUID().toString().take(8)}",
            name = name.trim(),
            description = description.trim(),
            createdAt = now,
            updatedAt = now,
        )
        dao.upsertProject(project.toEntity())
        return project
    }

    suspend fun deleteProject(projectId: String) = dao.deleteProject(projectId)

    suspend fun toggleItemInProject(projectId: String, kind: String, itemId: String) {
        val existing = dao.getProjects().firstOrNull { it.id == projectId } ?: return
        val storyIds = runCatching { json.decodeFromString<MutableList<String>>(existing.storyIdsJson) }.getOrDefault(mutableListOf())
        val videoIds = runCatching { json.decodeFromString<MutableList<String>>(existing.videoIdsJson) }.getOrDefault(mutableListOf())
        if (kind == "story") {
            if (itemId in storyIds) storyIds.remove(itemId) else storyIds.add(itemId)
        } else {
            if (itemId in videoIds) videoIds.remove(itemId) else videoIds.add(itemId)
        }
        dao.upsertProject(
            existing.copy(
                storyIdsJson = json.encodeToString(storyIds),
                videoIdsJson = json.encodeToString(videoIds),
                updatedAt = System.currentTimeMillis(),
            )
        )
    }

    suspend fun saveAnnotation(key: String, tag: String?, note: String, quotes: List<String> = emptyList()) {
        val cleanedNote = note.trim()
        val cleanedQuotes = quotes.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        if (tag.isNullOrBlank() && cleanedNote.isEmpty() && cleanedQuotes.isEmpty()) {
            dao.deleteAnnotation(key)
        } else {
            dao.upsertAnnotation(
                AnnotationEntity(
                    key = key,
                    tag = tag,
                    note = cleanedNote,
                    quotesJson = json.encodeToString(cleanedQuotes),
                    updatedAt = System.currentTimeMillis(),
                )
            )
        }
    }

    suspend fun addTimestampNote(videoId: String, seconds: Int, text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        dao.upsertTimestampNote(
            TimestampNoteEntity(
                id = "ts_${UUID.randomUUID().toString().take(8)}",
                videoId = videoId,
                seconds = maxOf(0, seconds),
                text = clean,
                createdAt = System.currentTimeMillis(),
            )
        )
    }

    suspend fun deleteTimestampNote(id: String) = dao.deleteTimestampNote(id)

    suspend fun addWatchlistTerm(term: String) {
        val clean = term.trim()
        if (clean.isNotEmpty()) {
            dao.upsertWatchlist(WatchlistEntity(clean, System.currentTimeMillis()))
        }
    }

    suspend fun removeWatchlistTerm(term: String) = dao.deleteWatchlist(term)

    suspend fun addGlossaryEntry(source: String, target: String) {
        val s = source.trim()
        val t = target.trim()
        if (s.isNotEmpty() && t.isNotEmpty()) {
            val id = s.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').ifEmpty { UUID.randomUUID().toString().take(8) }
            dao.upsertGlossary(GlossaryEntity(id, s, t))
        }
    }

    suspend fun removeGlossaryEntry(id: String) = dao.deleteGlossary(id)

    suspend fun addCustomSource(name: String, inputUrl: String, desk: Desk): Source {
        val norm = SourcesCatalog.normalizeCustomFeedInput(inputUrl)
        val source = Source(
            name = name.trim().ifEmpty {
                runCatching { java.net.URI(norm.site).host?.removePrefix("www.") }.getOrNull() ?: "Custom Feed"
            },
            site = norm.site,
            feed = norm.feed,
            official = false,
            isCustom = true,
            desk = desk,
        )
        dao.upsertCustomSource(
            CustomSourceEntity(
                id = "${desk.id}:${norm.feed}",
                payloadJson = json.encodeToString(Source.serializer(), source),
                addedAt = System.currentTimeMillis(),
            )
        )
        return source
    }

    suspend fun removeCustomSource(source: Source) {
        dao.deleteCustomSource("${source.desk.id}:${source.feed}")
    }

    suspend fun toggleSavedSearch(query: String, options: YouTubeOptions) {
        val clean = query.trim()
        if (clean.isEmpty()) return
        val key = json.encodeToString(
            listOf(
                clean.lowercase(), options.order, options.duration, options.days.toString(),
                options.count.toString(), options.definition, options.caption,
                options.eventType, options.language, options.regionCode,
            )
        )
        dao.upsertSavedSearch(
            SavedSearchEntity(
                id = key,
                query = clean,
                optionsJson = json.encodeToString(YouTubeOptions.serializer(), options),
                createdAt = System.currentTimeMillis(),
            )
        )
    }

    suspend fun deleteSavedSearch(id: String) = dao.deleteSavedSearch(id)

    suspend fun recordStoryHistory(story: Story) {
        dao.upsertHistory(
            HistoryEntity(
                key = "story:${story.id}",
                kind = "story",
                itemId = story.id,
                title = story.title,
                subtitle = story.source,
                payloadJson = json.encodeToString(Story.serializer(), story),
                pinned = false,
                viewedAt = System.currentTimeMillis(),
            )
        )
    }

    suspend fun recordVideoHistory(video: Video) {
        dao.upsertHistory(
            HistoryEntity(
                key = "video:${video.id}",
                kind = "video",
                itemId = video.id,
                title = video.title,
                subtitle = video.channel,
                payloadJson = json.encodeToString(Video.serializer(), video),
                pinned = false,
                viewedAt = System.currentTimeMillis(),
            )
        )
    }

    suspend fun togglePinHistory(item: HistoryItem) {
        dao.upsertHistory(
            HistoryEntity(
                key = item.key,
                kind = item.kind,
                itemId = item.itemId,
                title = item.title,
                subtitle = item.subtitle,
                payloadJson = item.payloadJson,
                pinned = !item.pinned,
                viewedAt = item.viewedAt,
            )
        )
    }

    suspend fun clearUnpinnedHistory() = dao.clearUnpinnedHistory()

    suspend fun logDiagnostic(area: String, level: String, message: String) {
        // Scrub any accidental ?key=... patterns before logging
        val safeMsg = message.replace(Regex("([?&]key=)[^&\\s]+", RegexOption.IGNORE_CASE), "$1***")
        dao.insertDiagnostic(
            DiagnosticLogEntity(
                id = "diag_${System.currentTimeMillis()}_${UUID.randomUUID().toString().take(4)}",
                timestamp = System.currentTimeMillis(),
                area = area,
                level = level,
                message = safeMsg,
            )
        )
    }

    suspend fun clearDiagnostics() = dao.clearDiagnostics()

    suspend fun saveSessionJson(key: String, payloadJson: String) {
        dao.upsertSessionCache(SessionCacheEntity(key, payloadJson, System.currentTimeMillis()))
    }

    suspend fun loadSessionJson(key: String): String? = dao.getSessionCache(key)?.payloadJson

    suspend fun computeStorageStats(): StorageStats {
        val dbFile = context.getDatabasePath("mohsen_scout.db")
        val reportsDir = File(context.filesDir, "scout-reports")
        val reports = reportsDir.listFiles { f -> f.isFile && f.name.endsWith(".xlsx") }?.toList().orEmpty()
        return StorageStats(
            dbBytes = if (dbFile.exists()) dbFile.length() else 0L,
            cachedArticleCount = dao.countCachedArticles(),
            cachedTranslationCount = dao.countCachedTranslations(),
            scoutReportsCount = reports.size,
            scoutReportsBytes = reports.sumOf { it.length() },
        )
    }

    suspend fun protectedStoryIds(): Set<String> {
        val ids = LinkedHashSet<String>()
        dao.getSavedStories().forEach { ids.add(it.id) }
        dao.getProjects().forEach { proj ->
            runCatching { json.decodeFromString<List<String>>(proj.storyIdsJson) }.getOrNull()?.forEach { ids.add(it) }
        }
        dao.getAnnotations().forEach { ann ->
            if (ann.key.startsWith("story:")) ids.add(ann.key.removePrefix("story:"))
        }
        return ids
    }

    suspend fun pruneUnprotectedCaches() {
        val protected = protectedStoryIds().toList()
        if (protected.isEmpty()) {
            dao.clearAllCachedArticles()
            dao.clearAllTranslations()
        } else {
            dao.deleteCachedArticlesExcept(protected)
            dao.deleteTranslationsExceptStories(protected)
        }
        dao.clearYouTubeQueryCache()
        dao.clearSessionCache()
    }

    fun formatStoryBrief(story: Story, translated: TranslatedStory? = null): String {
        val lines = mutableListOf(story.title)
        if (translated != null && translated.title != story.title && translated.title.isNotBlank()) {
            lines.add(translated.title)
        }
        val dateText = if (story.date > 0L) {
            SimpleDateFormat("MMM d, yyyy", Locale.US).format(Date(story.date))
        } else "Unknown date"
        lines.add("Source: ${story.source} ($dateText)")
        if (story.summary.isNotBlank()) {
            lines.add("")
            lines.add(story.summary)
        }
        if (translated != null && translated.summary.isNotBlank()) {
            lines.add("")
            lines.add(translated.summary)
        }
        lines.add("")
        lines.add("Link: ${story.url}")
        return lines.joinToString("\n")
    }

    fun formatVideoBrief(video: Video, notes: List<TimestampNote> = emptyList()): String {
        val lines = mutableListOf(video.title, "Channel: ${video.channel}")
        if (!video.duration.isNullOrBlank()) lines.add("Duration: ${video.duration}")
        if (video.stats.isNotEmpty()) {
            lines.add("Stats: ${video.stats.joinToString(" · ") { "${it.count} ${it.label}" }}")
        }
        if (notes.isNotEmpty()) {
            lines.add("")
            lines.add("Timestamp notes:")
            notes.forEach { n -> lines.add("- [${formatTimestamp(n.seconds)}] ${n.text}") }
        }
        lines.add("Link: https://www.youtube.com/watch?v=${video.id}")
        return lines.joinToString("\n")
    }

    fun formatProjectMarkdown(
        project: ResearchProject,
        stories: List<Story>,
        videos: List<Video>,
        annotations: Map<String, ItemAnnotation>,
        timestampNotes: Map<String, List<TimestampNote>>,
    ): String {
        val lines = mutableListOf("# ${project.name}")
        if (project.description.isNotBlank()) {
            lines.add("")
            lines.add(project.description)
        }
        lines.add("")
        lines.add("> Generated by Mohsen Scout · ${stories.size} stories, ${videos.size} videos")
        if (stories.isNotEmpty()) {
            lines.add("")
            lines.add("## Stories & Articles")
            stories.forEach { s ->
                val ann = annotations["story:${s.id}"]
                lines.add("")
                lines.add("### ${s.title}")
                lines.add("- **Source:** ${s.source}${if (!ann?.tag.isNullOrBlank()) " · **Tag:** ${ann?.tag}" else ""}")
                lines.add("- **Link:** ${s.url}")
                if (s.summary.isNotBlank()) {
                    lines.add("")
                    lines.add(s.summary)
                }
                if (!ann?.note.isNullOrBlank()) {
                    lines.add("")
                    lines.add("**Note:** ${ann?.note}")
                }
            }
        }
        if (videos.isNotEmpty()) {
            lines.add("")
            lines.add("## Reference Videos")
            videos.forEach { v ->
                val ann = annotations["video:${v.id}"]
                val notes = timestampNotes[v.id].orEmpty()
                lines.add("")
                lines.add("### ${v.title}")
                lines.add("- **Channel:** ${v.channel}${if (!v.duration.isNullOrBlank()) " · ${v.duration}" else ""}")
                lines.add("- **Link:** https://www.youtube.com/watch?v=${v.id}")
                if (!ann?.note.isNullOrBlank()) {
                    lines.add("")
                    lines.add("**Note:** ${ann?.note}")
                }
                if (notes.isNotEmpty()) {
                    lines.add("")
                    lines.add("**Timestamps:**")
                    notes.forEach { n -> lines.add("- `${formatTimestamp(n.seconds)}` ${n.text}") }
                }
            }
        }
        return lines.joinToString("\n")
    }

    private fun ResearchProject.toEntity() = ResearchProjectEntity(
        id = id,
        name = name,
        description = description,
        storyIdsJson = json.encodeToString(storyIds),
        videoIdsJson = json.encodeToString(videoIds),
        createdAt = createdAt,
        updatedAt = updatedAt,
    )

    companion object {
        fun formatTimestamp(totalSeconds: Int): String {
            val safe = maxOf(0, totalSeconds)
            val h = safe / 3600
            val m = (safe % 3600) / 60
            val s = safe % 60
            return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s)
            else String.format(Locale.US, "%02d:%02d", m, s)
        }

        fun matchingKeywords(story: Story, watchlist: List<String>): List<String> {
            if (watchlist.isEmpty()) return emptyList()
            val hay = "${story.title} ${story.summary} ${story.body} ${story.source}".lowercase()
            val seen = LinkedHashSet<String>()
            val hits = ArrayList<String>()
            for (raw in watchlist) {
                val clean = raw.trim()
                val lower = clean.lowercase()
                if (lower.isEmpty() || lower in seen) continue
                if (hay.contains(lower)) {
                    seen.add(lower)
                    hits.add(clean)
                }
            }
            return hits
        }
    }
}
