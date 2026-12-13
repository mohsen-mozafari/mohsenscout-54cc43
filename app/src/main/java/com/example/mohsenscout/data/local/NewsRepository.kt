package com.example.mohsenscout.data.local

import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.NetworkClient
import com.example.mohsenscout.data.SourcesCatalog
import com.example.mohsenscout.model.CachedArticle
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.FeedHealthStatus
import com.example.mohsenscout.model.FeedSnapshot
import com.example.mohsenscout.model.Source
import com.example.mohsenscout.model.Story
import kotlinx.serialization.json.Json
import kotlin.math.abs

data class ClusteredStory(
    val story: Story,
    val related: List<Story>,
)

data class DailyBriefingSummary(
    val recentCount: Int,
    val undatedCount: Int,
    val watchlistHitCount: Int,
    val trendingClusterCount: Int,
    val topHeadline: String?,
)

class NewsRepository(
    private val dao: ScoutDao,
    private val researchRepo: ResearchRepository,
) {
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun loadCachedSnapshot(desk: Desk): FeedSnapshot? {
        val entity = dao.getDeskSnapshot(desk.id) ?: return null
        return runCatching { json.decodeFromString<FeedSnapshot>(entity.payloadJson) }.getOrNull()?.copy(fromCache = true)
    }

    suspend fun refreshDesk(
        desk: Desk,
        disabledSources: Set<String>,
        customSources: List<Source>,
    ): FeedSnapshot {
        val previous = loadCachedSnapshot(desk)
        val builtIn = SourcesCatalog.sourcesFor(desk)
        val extra = customSources.filter { it.desk == desk }
        val activeSources = (builtIn + extra).filter { it.name !in disabledSources }

        val (liveStories, diagnostics) = NetworkClient.fetchAllSources(activeSources)
        val now = System.currentTimeMillis()

        val mergedStories = if (liveStories.isNotEmpty()) {
            // Preserve Webb archive on Space desk if missing and not already present
            if (desk == Desk.SPACE && liveStories.none { it.id == SourcesCatalog.webbArchive.id }) {
                liveStories + SourcesCatalog.webbArchive
            } else {
                liveStories
            }
        } else {
            val cachedList = previous?.stories.orEmpty()
            if (cachedList.isNotEmpty()) cachedList
            else if (desk == Desk.SPACE) listOf(SourcesCatalog.webbArchive)
            else emptyList()
        }

        val failedCount = diagnostics.count { it.status == FeedHealthStatus.UNAVAILABLE }
        val notice = when {
            liveStories.isEmpty() && previous != null && previous.stories.isNotEmpty() ->
                "Offline or feeds unreachable — showing ${previous.stories.size} cached stories."
            liveStories.isEmpty() && desk == Desk.SPACE ->
                "Showing reference archive story while live feeds are unavailable."
            failedCount > 0 ->
                "${diagnostics.size - failedCount}/${diagnostics.size} sources live ($failedCount unreachable)."
            else -> null
        }

        val snapshot = FeedSnapshot(
            desk = desk,
            stories = mergedStories,
            diagnostics = diagnostics,
            fetchedAt = if (liveStories.isNotEmpty()) now else (previous?.fetchedAt ?: now),
            fromCache = liveStories.isEmpty(),
            notice = notice,
        )

        dao.upsertDeskSnapshot(
            DeskSnapshotEntity(
                desk = desk.id,
                payloadJson = json.encodeToString(FeedSnapshot.serializer(), snapshot),
                fetchedAt = snapshot.fetchedAt,
            )
        )

        if (failedCount > 0) {
            researchRepo.logDiagnostic(
                area = "feeds:${desk.id}",
                level = if (liveStories.isEmpty()) "error" else "warn",
                message = "Loaded ${liveStories.size} stories (${failedCount} sources failed).",
            )
        } else {
            researchRepo.logDiagnostic(
                area = "feeds:${desk.id}",
                level = "info",
                message = "Refreshed ${liveStories.size} live stories across ${diagnostics.size} sources.",
            )
        }
        return snapshot
    }

    suspend fun getOrFetchArticle(story: Story, forceRefresh: Boolean = false): CachedArticle {
        if (!forceRefresh) {
            dao.getCachedArticle(story.id)?.let { cached ->
                val paragraphs = runCatching { json.decodeFromString<List<String>>(cached.paragraphsJson) }.getOrDefault(emptyList())
                if (paragraphs.isNotEmpty()) {
                    return CachedArticle(cached.storyId, cached.url, cached.title, paragraphs, cached.fetchedAt)
                }
            }
        }
        val extracted = NetworkClient.fetchFullArticle(story.url)
        val paragraphs = extracted.paragraphs.ifEmpty {
            story.body.split(Regex("\\n{2,}")).map { it.trim() }.filter { it.isNotEmpty() }
                .ifEmpty { listOfNotNull(story.summary.takeIf { it.isNotBlank() }) }
        }
        val title = extracted.title?.takeIf { it.isNotBlank() } ?: story.title
        val now = System.currentTimeMillis()
        dao.upsertCachedArticle(
            CachedArticleEntity(
                storyId = story.id,
                url = story.url,
                title = title,
                paragraphsJson = json.encodeToString(paragraphs),
                fetchedAt = now,
            )
        )
        return CachedArticle(story.id, story.url, title, paragraphs, now)
    }

    suspend fun downloadOfflineReadingPack(
        desk: Desk,
        maxArticles: Int = 12,
        onProgress: (Int, Int) -> Unit,
    ): Int {
        val snapshot = loadCachedSnapshot(desk) ?: return 0
        val targets = snapshot.stories.take(maxArticles)
        var fetched = 0
        targets.forEachIndexed { idx, story ->
            runCatching { getOrFetchArticle(story, forceRefresh = false) }
                .onSuccess { fetched++ }
            onProgress(idx + 1, targets.size)
        }
        return fetched
    }

    companion object {
        private val STOP_WORDS = setOf(
            "the", "and", "for", "with", "from", "that", "this", "into", "over", "about",
            "after", "before", "under", "near", "new", "will", "has", "have", "are", "was",
            "were", "its", "our", "your", "how", "why", "what", "when", "where", "says",
            "could", "may", "more", "first",
        )

        private fun headlineTokens(story: Story): Set<String> =
            story.title.lowercase()
                .replace(Regex("[^a-z0-9\\s]"), " ")
                .split(Regex("\\s+"))
                .filter { it.length >= 3 && it !in STOP_WORDS }
                .toSet()

        fun clusterStories(stories: List<Story>): List<ClusteredStory> {
            val ordered = stories.sortedWith { a, b -> FeedParserCore.compareStories(a, b) }
            class Cluster(val primary: Story, val tokens: Set<String>, val related: MutableList<Story> = mutableListOf())
            val clusters = ArrayList<Cluster>()
            val tokenToClusters = HashMap<String, MutableList<Int>>()

            for (story in ordered) {
                val tokens = headlineTokens(story)
                var matchedIdx = -1
                if (tokens.size >= 3) {
                    val overlapCounts = HashMap<Int, Int>()
                    for (t in tokens) {
                        tokenToClusters[t]?.forEach { idx ->
                            overlapCounts[idx] = (overlapCounts[idx] ?: 0) + 1
                        }
                    }
                    var bestIdx = Int.MAX_VALUE
                    for ((idx, overlap) in overlapCounts) {
                        if (overlap < 3 || idx >= bestIdx) continue
                        val c = clusters[idx]
                        if (c.primary.source == story.source) continue
                        if (c.primary.date > 0L && story.date > 0L && abs(c.primary.date - story.date) > 3 * FeedParserCore.DAY_MS) {
                            continue
                        }
                        val union = tokens.size + c.tokens.size - overlap
                        val jaccard = if (union > 0) overlap.toDouble() / union else 0.0
                        if (jaccard >= 0.34) bestIdx = idx
                    }
                    if (bestIdx != Int.MAX_VALUE) matchedIdx = bestIdx
                }

                if (matchedIdx != -1) {
                    clusters[matchedIdx].related.add(story)
                } else {
                    val newIdx = clusters.size
                    clusters.add(Cluster(story, tokens))
                    if (tokens.size >= 3) {
                        for (t in tokens) {
                            tokenToClusters.getOrPut(t) { mutableListOf() }.add(newIdx)
                        }
                    }
                }
            }
            return clusters.map { c ->
                ClusteredStory(
                    story = c.primary,
                    related = c.related.sortedWith { a, b -> FeedParserCore.compareStories(a, b) },
                )
            }
        }

        fun buildDailyBriefing(
            stories: List<Story>,
            watchlist: List<String>,
            clusters: List<ClusteredStory> = clusterStories(stories),
            now: Long = System.currentTimeMillis(),
        ): DailyBriefingSummary {
            val cutoff = now - FeedParserCore.DAY_MS
            val maxAllowed = now + 10 * 60_000L
            val recent = stories.filter { it.date in cutoff..maxAllowed }
            val undatedCount = stories.count { it.date <= 0L }
            val watchlistHits = recent.filter { ResearchRepository.matchingKeywords(it, watchlist).isNotEmpty() }
            val trending = clusters.filter { it.related.isNotEmpty() }
            val topHeadline = watchlistHits.firstOrNull()?.title
                ?: trending.firstOrNull()?.story?.title
                ?: recent.firstOrNull()?.title
            return DailyBriefingSummary(
                recentCount = recent.size,
                undatedCount = undatedCount,
                watchlistHitCount = watchlistHits.size,
                trendingClusterCount = trending.size,
                topHeadline = topHeadline,
            )
        }
    }
}
