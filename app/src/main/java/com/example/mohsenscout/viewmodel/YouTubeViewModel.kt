package com.example.mohsenscout.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.mohsenscout.ScoutApplication
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.data.youtube.YouTubeApiClient
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.OpportunityAnalysis
import com.example.mohsenscout.model.RadarSortMode
import com.example.mohsenscout.model.SavedSearch
import com.example.mohsenscout.model.TranslatedVideo
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.model.YouTubeOptions
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class YouTubeSearchUiState(
    val query: String = "James Webb Space Telescope",
    val options: YouTubeOptions = YouTubeOptions(),
    val filtersExpanded: Boolean = false,
    val loading: Boolean = false,
    val loadingMore: Boolean = false,
    val videos: List<Video> = emptyList(),
    val nextPageToken: String? = null,
    val notice: String = "",
    val error: String = "",
    val fromFallback: Boolean = false,
)

data class RadarUiState(
    val topic: String = "James Webb Space Telescope",
    val days: Int = 30,
    val sortMode: RadarSortMode = RadarSortMode.OUTLIER,
    val duration: String = "any",
    val filtersExpanded: Boolean = false,
    val loading: Boolean = false,
    val rawVideos: List<Video> = emptyList(),
    val analysis: OpportunityAnalysis? = null,
    val notice: String = "",
    val error: String = "",
) {
    fun activeFilterCount(): Int {
        var count = 0
        if (days != 30) count++
        if (duration != "any") count++
        if (sortMode != RadarSortMode.OUTLIER) count++
        return count
    }
}

class YouTubeViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ScoutApplication
    private val api = app.youTubeApiClient
    private val fallback = app.youTubeFallback
    private val researchRepo = app.researchRepository
    private val newsRepo = app.newsRepository
    private val prefs = app.preferencesRepository
    private val translator = app.translator

    private val _searchState = MutableStateFlow(YouTubeSearchUiState())
    val searchState: StateFlow<YouTubeSearchUiState> = _searchState

    private val _radarState = MutableStateFlow(RadarUiState())
    val radarState: StateFlow<RadarUiState> = _radarState

    private val _activeVideo = MutableStateFlow<Video?>(null)
    val activeVideo: StateFlow<Video?> = _activeVideo

    private val _activeQueue = MutableStateFlow<List<Video>>(emptyList())
    val activeQueue: StateFlow<List<Video>> = _activeQueue

    private val _videoTranslations = MutableStateFlow<Map<String, TranslatedVideo>>(emptyMap())
    val videoTranslations: StateFlow<Map<String, TranslatedVideo>> = _videoTranslations

    val savedSearches = researchRepo.savedSearches
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val savedVideoIds = researchRepo.savedVideos
        .map { list -> list.map { it.id }.toSet() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptySet())

    val quotaTracker = prefs.quotaTracker
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)

    val hasApiKey = prefs.youtubeApiKey
        .map { it.isNotBlank() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), false)

    fun setQuery(q: String) = _searchState.update { it.copy(query = q) }
    fun setOptions(opts: YouTubeOptions) {
        val sanitized = if (opts.eventType != "any") opts.copy(duration = "any") else opts
        _searchState.update { it.copy(options = sanitized) }
    }
    fun toggleFilters() = _searchState.update { it.copy(filtersExpanded = !it.filtersExpanded) }

    fun applySavedSearch(saved: SavedSearch) {
        val sanitized = if (saved.options.eventType != "any") saved.options.copy(duration = "any") else saved.options
        _searchState.update { it.copy(query = saved.query, options = sanitized) }
        runSearch()
    }

    fun saveCurrentSearch() {
        val st = _searchState.value
        viewModelScope.launch { researchRepo.toggleSavedSearch(st.query, st.options) }
    }

    fun deleteSavedSearch(id: String) {
        viewModelScope.launch { researchRepo.deleteSavedSearch(id) }
    }

    fun runSearch() {
        val st = _searchState.value
        val q = st.query.trim()
        if (q.isEmpty()) {
            _searchState.update { it.copy(error = "Enter keywords or paste a YouTube video link/ID.") }
            return
        }
        viewModelScope.launch {
            _searchState.update { it.copy(loading = true, error = "", notice = "", fromFallback = false) }
            val key = prefs.getApiKeySnapshot()
            if (key.isBlank()) {
                runSearchFallback(q, st.options, missingKey = true, error = null)
                return@launch
            }
            runCatching { api.searchVideos(q, st.options, key, pageToken = null) }
                .onSuccess { page ->
                    fallback.recordQueryResult(q, st.options, page.items)
                    _searchState.update {
                        it.copy(
                            loading = false,
                            videos = page.items,
                            nextPageToken = page.nextPageToken,
                            notice = page.enrichmentWarning.orEmpty(),
                            fromFallback = false,
                        )
                    }
                    researchRepo.logDiagnostic("youtube", "info", "Search \"$q\" returned ${page.items.size} videos.")
                }
                .onFailure { err ->
                    researchRepo.logDiagnostic("youtube", "warn", "Search \"$q\" failed: ${YouTubeApiClient.friendlyApiError(err)}")
                    runSearchFallback(q, st.options, missingKey = false, error = err)
                }
        }
    }

    fun loadMoreSearch() {
        val st = _searchState.value
        val token = st.nextPageToken ?: return
        if (st.loadingMore) return
        viewModelScope.launch {
            _searchState.update { it.copy(loadingMore = true, error = "") }
            val key = prefs.getApiKeySnapshot()
            if (key.isBlank()) {
                _searchState.update { it.copy(loadingMore = false, error = "Configure a YouTube API key in Library to load more pages.") }
                return@launch
            }
            runCatching { api.searchVideos(st.query, st.options, key, pageToken = token) }
                .onSuccess { page ->
                    val existingIds = st.videos.map { it.id }.toSet()
                    val merged = st.videos + page.items.filter { it.id !in existingIds }
                    _searchState.update {
                        it.copy(
                            loadingMore = false,
                            videos = merged,
                            nextPageToken = page.nextPageToken,
                            notice = page.enrichmentWarning ?: it.notice,
                        )
                    }
                }
                .onFailure { err ->
                    _searchState.update { it.copy(loadingMore = false, error = YouTubeApiClient.friendlyApiError(err)) }
                }
        }
    }

    private suspend fun runSearchFallback(
        query: String,
        options: YouTubeOptions,
        missingKey: Boolean,
        error: Throwable?,
    ) {
        val spaceStories = newsRepo.loadCachedSnapshot(Desk.SPACE)?.stories.orEmpty()
        val ytStories = newsRepo.loadCachedSnapshot(Desk.YOUTUBE)?.stories.orEmpty()
        val saved = researchRepo.savedVideos.first()
        val fb = fallback.searchFallback(query, options, ytStories + spaceStories, saved, missingKey, error)
        if (fb != null) {
            _searchState.update {
                it.copy(
                    loading = false,
                    videos = fb.items,
                    nextPageToken = null,
                    notice = fb.notice,
                    error = "",
                    fromFallback = true,
                )
            }
        } else {
            val msg = if (missingKey) {
                "No YouTube API key configured and no cached/feed matches found for \"$query\". Add a key in Library."
            } else {
                YouTubeApiClient.friendlyApiError(error ?: IllegalStateException("Search failed"))
            }
            _searchState.update { it.copy(loading = false, error = msg) }
        }
    }

    // --- Opportunity Radar ---
    fun setRadarTopic(topic: String) = _radarState.update { it.copy(topic = topic) }
    fun setRadarDays(days: Int) = _radarState.update { it.copy(days = days) }
    fun setRadarDuration(duration: String) = _radarState.update { it.copy(duration = duration) }
    fun toggleRadarFilters() = _radarState.update { it.copy(filtersExpanded = !it.filtersExpanded) }

    fun setRadarSortMode(sortMode: RadarSortMode) {
        _radarState.update { st ->
            val updatedAnalysis = if (st.rawVideos.isNotEmpty()) {
                OpenOutlierScorer.analyzeOpportunityVideos(st.rawVideos, sortMode = sortMode)
            } else {
                st.analysis
            }
            st.copy(sortMode = sortMode, analysis = updatedAnalysis)
        }
    }

    fun resetRadarFilters() {
        _radarState.update { st ->
            val defaultSort = RadarSortMode.OUTLIER
            val updatedAnalysis = if (st.rawVideos.isNotEmpty()) {
                OpenOutlierScorer.analyzeOpportunityVideos(st.rawVideos, sortMode = defaultSort)
            } else {
                st.analysis
            }
            st.copy(days = 30, duration = "any", sortMode = defaultSort, analysis = updatedAnalysis)
        }
    }

    fun scanRadar() {
        val st = _radarState.value
        val topic = st.topic.trim()
        if (topic.isEmpty()) {
            _radarState.update { it.copy(error = "Enter a topic or niche to scan for breakout opportunities.") }
            return
        }
        val fetchCount = if (st.duration != "any") 50 else 35
        val opts = YouTubeOptions(
            order = st.sortMode.apiOrder,
            duration = st.duration,
            days = st.days,
            count = fetchCount,
        )
        viewModelScope.launch {
            _radarState.update { it.copy(loading = true, error = "", notice = "") }
            val key = prefs.getApiKeySnapshot()
            if (key.isBlank()) {
                val spaceStories = newsRepo.loadCachedSnapshot(Desk.SPACE)?.stories.orEmpty()
                val ytStories = newsRepo.loadCachedSnapshot(Desk.YOUTUBE)?.stories.orEmpty()
                val saved = researchRepo.savedVideos.first()
                val fb = fallback.searchFallback(topic, opts, ytStories + spaceStories, saved, missingKey = true)
                if (fb != null) {
                    val analysis = OpenOutlierScorer.analyzeOpportunityVideos(fb.items, sortMode = st.sortMode)
                    _radarState.update {
                        it.copy(loading = false, rawVideos = fb.items, analysis = analysis, notice = fb.notice)
                    }
                } else {
                    _radarState.update {
                        it.copy(
                            loading = false,
                            error = "Add a YouTube Data API v3 key in Library (or search once first) to analyze live outlier opportunities."
                        )
                    }
                }
                return@launch
            }

            runCatching { api.searchVideos(topic, opts, key, enrichChannelBaselines = true) }
                .onSuccess { page ->
                    fallback.recordQueryResult(topic, opts, page.items)
                    val analysis = OpenOutlierScorer.analyzeOpportunityVideos(page.items, sortMode = st.sortMode)
                    _radarState.update {
                        it.copy(
                            loading = false,
                            rawVideos = page.items,
                            analysis = analysis,
                            notice = page.enrichmentWarning.orEmpty(),
                        )
                    }
                }
                .onFailure { err ->
                    val spaceStories = newsRepo.loadCachedSnapshot(Desk.SPACE)?.stories.orEmpty()
                    val ytStories = newsRepo.loadCachedSnapshot(Desk.YOUTUBE)?.stories.orEmpty()
                    val saved = researchRepo.savedVideos.first()
                    val fb = fallback.searchFallback(topic, opts, ytStories + spaceStories, saved, missingKey = false, error = err)
                    if (fb != null) {
                        val analysis = OpenOutlierScorer.analyzeOpportunityVideos(fb.items, sortMode = st.sortMode)
                        _radarState.update {
                            it.copy(loading = false, rawVideos = fb.items, analysis = analysis, notice = fb.notice)
                        }
                    } else {
                        _radarState.update { it.copy(loading = false, error = YouTubeApiClient.friendlyApiError(err)) }
                    }
                }
        }
    }

    fun formatRadarBriefCsv(analysis: OpportunityAnalysis, topic: String): String {
        val sb = StringBuilder()
        sb.appendLine("Topic: $topic | Videos: ${analysis.analyzedVideos} | Breakouts: ${analysis.bandCounts.fire} | Momentum: ${analysis.bandCounts.hot}")
        sb.appendLine("Rank,Score,Band,Views,ViewsPerDay,EngagementPct,Format,Channel,Title,URL")
        analysis.candidates.forEachIndexed { idx, c ->
            val titleSafe = c.video.title.replace("\"", "\"\"")
            val chSafe = c.video.channel.replace("\"", "\"\"")
            sb.appendLine(
                "${idx + 1},${c.momentumScore?.let { String.format(java.util.Locale.US, "%.2f", it) } ?: ""},${c.band?.label ?: ""}," +
                    "${c.views ?: ""},${c.viewsPerDay?.toLong() ?: ""},${c.engagementRatePct?.let { String.format(java.util.Locale.US, "%.2f", it) } ?: ""}," +
                    "${c.titleFormat.label},\"$chSafe\",\"$titleSafe\",https://www.youtube.com/watch?v=${c.video.id}"
            )
        }
        return sb.toString()
    }

    // --- Video Player & Library Actions ---
    fun openVideo(video: Video, queue: List<Video> = emptyList()) {
        _activeVideo.value = video
        _activeQueue.value = queue
        viewModelScope.launch {
            researchRepo.recordVideoHistory(video)
            translator.getCachedVideoTranslation(video)?.let { tr ->
                _videoTranslations.update { it + (video.id to tr) }
            }
        }
    }

    fun closeVideo() {
        _activeVideo.value = null
    }

    fun toggleSaveVideo(video: Video) {
        viewModelScope.launch {
            researchRepo.toggleSaveVideo(video, savedVideoIds.value)
        }
    }

    suspend fun translateVideo(video: Video): TranslatedVideo {
        val tr = translator.translateVideo(video)
        _videoTranslations.update { it + (video.id to tr) }
        return tr
    }
}
