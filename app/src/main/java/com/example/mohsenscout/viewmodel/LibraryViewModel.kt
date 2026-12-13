package com.example.mohsenscout.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.mohsenscout.ScoutApplication
import com.example.mohsenscout.data.local.StorageStats
import com.example.mohsenscout.data.notifications.DailyBriefingWorker
import com.example.mohsenscout.data.youtube.YouTubeApiClient
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.ProductionTag
import com.example.mohsenscout.model.ResearchProject
import com.example.mohsenscout.model.Source
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.ThemeMode
import com.example.mohsenscout.model.TranslationMode
import com.example.mohsenscout.model.Video
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class LibraryStatusState(
    val keyTesting: Boolean = false,
    val keyMessage: String = "",
    val keyError: String = "",
    val offlinePackRunning: Boolean = false,
    val offlinePackProgress: String = "",
    val storageStats: StorageStats? = null,
    val sourceError: String = "",
)

class LibraryViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ScoutApplication
    private val prefs = app.preferencesRepository
    private val researchRepo = app.researchRepository
    private val newsRepo = app.newsRepository
    private val api = app.youTubeApiClient
    private val translator = app.translator

    private val _status = MutableStateFlow(LibraryStatusState())
    val status: StateFlow<LibraryStatusState> = _status

    val themeMode = prefs.themeMode.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), ThemeMode.COSMIC)
    val translationMode = prefs.translationMode.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), TranslationMode.AUTO)
    val disabledSources = prefs.disabledSources.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptySet())
    val apiKey = prefs.youtubeApiKey.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), "")
    val quotaTracker = prefs.quotaTracker.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), null)
    val briefingEnabled = prefs.briefingEnabled.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), false)
    val briefingTime = prefs.briefingTime.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 8 to 30)

    val savedStories = researchRepo.savedStories.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val savedVideos = researchRepo.savedVideos.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val projects = researchRepo.projects.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val annotations = researchRepo.annotations.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyMap())
    val timestampNotes = researchRepo.timestampNotes.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyMap())
    val watchlist = researchRepo.watchlist.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val glossary = researchRepo.glossary.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val customSources = researchRepo.customSources.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val history = researchRepo.history.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val diagnostics = researchRepo.diagnostics.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val modelStatus = translator.modelStatus
    val modelProblem = translator.modelProblem

    init {
        refreshStorageStats()
    }

    fun refreshStorageStats() {
        viewModelScope.launch {
            _status.update { it.copy(storageStats = researchRepo.computeStorageStats()) }
        }
    }

    fun setThemeMode(mode: ThemeMode) {
        viewModelScope.launch { prefs.setThemeMode(mode) }
    }

    fun setTranslationMode(mode: TranslationMode) {
        viewModelScope.launch { prefs.setTranslationMode(mode) }
    }

    fun downloadOrRepairTranslationPack(repair: Boolean) {
        viewModelScope.launch { translator.downloadOrRepairOfflinePack(repair = repair) }
    }

    fun checkTranslationPack() {
        viewModelScope.launch { translator.checkOfflinePackStatus() }
    }

    fun saveApiKey(rawKey: String) {
        viewModelScope.launch {
            prefs.setYouTubeApiKey(rawKey)
            api.clearMemoryCache()
            _status.update {
                it.copy(
                    keyMessage = if (rawKey.isBlank()) "YouTube API key cleared." else "YouTube API key saved securely.",
                    keyError = "",
                )
            }
        }
    }

    fun testAndSaveApiKey(rawKey: String) {
        val cleaned = rawKey.trim()
        if (cleaned.isEmpty()) {
            _status.update { it.copy(keyError = "Enter a YouTube Data API v3 key first.", keyMessage = "") }
            return
        }
        viewModelScope.launch {
            _status.update { it.copy(keyTesting = true, keyError = "", keyMessage = "") }
            runCatching { api.testKey(cleaned) }
                .onSuccess {
                    prefs.setYouTubeApiKey(cleaned)
                    api.clearMemoryCache()
                    _status.update {
                        it.copy(keyTesting = false, keyMessage = "Verified & saved YouTube Data API v3 key.", keyError = "")
                    }
                }
                .onFailure { err ->
                    _status.update {
                        it.copy(keyTesting = false, keyError = YouTubeApiClient.friendlyApiError(err), keyMessage = "")
                    }
                }
        }
    }

    fun resetQuotaCounter() {
        viewModelScope.launch { prefs.resetQuotaCounter() }
    }

    // --- Projects & Annotations ---
    fun createProject(name: String, description: String) {
        if (name.isBlank()) return
        viewModelScope.launch { researchRepo.createProject(name, description) }
    }

    fun deleteProject(projectId: String) {
        viewModelScope.launch { researchRepo.deleteProject(projectId) }
    }

    fun toggleItemInProject(projectId: String, kind: String, itemId: String) {
        viewModelScope.launch { researchRepo.toggleItemInProject(projectId, kind, itemId) }
    }

    fun saveAnnotation(key: String, tag: ProductionTag?, note: String, quotes: List<String>) {
        viewModelScope.launch { researchRepo.saveAnnotation(key, tag?.label, note, quotes) }
    }

    fun addTimestampNote(videoId: String, seconds: Int, text: String) {
        viewModelScope.launch { researchRepo.addTimestampNote(videoId, seconds, text) }
    }

    fun deleteTimestampNote(id: String) {
        viewModelScope.launch { researchRepo.deleteTimestampNote(id) }
    }

    fun exportProjectMarkdown(
        project: ResearchProject,
        allSpaceStories: List<Story>,
        allYtStories: List<Story>,
        videoPool: List<Video>,
    ): String {
        val storyMap = (savedStories.value + allSpaceStories + allYtStories).associateBy { it.id }
        val videoMap = (savedVideos.value + videoPool).associateBy { it.id }
        return researchRepo.formatProjectMarkdown(
            project = project,
            stories = project.storyIds.mapNotNull { storyMap[it] },
            videos = project.videoIds.mapNotNull { videoMap[it] },
            annotations = annotations.value,
            timestampNotes = timestampNotes.value,
        )
    }

    // --- Watchlist & Glossary ---
    fun addWatchlistTerm(term: String) {
        viewModelScope.launch { researchRepo.addWatchlistTerm(term) }
    }

    fun removeWatchlistTerm(term: String) {
        viewModelScope.launch { researchRepo.removeWatchlistTerm(term) }
    }

    fun addGlossaryEntry(source: String, target: String) {
        viewModelScope.launch {
            researchRepo.addGlossaryEntry(source, target)
            translator.clearMemoryCache()
        }
    }

    fun removeGlossaryEntry(id: String) {
        viewModelScope.launch {
            researchRepo.removeGlossaryEntry(id)
            translator.clearMemoryCache()
        }
    }

    // --- Sources ---
    fun toggleSourceEnabled(sourceName: String) {
        viewModelScope.launch { prefs.toggleSourceEnabled(sourceName) }
    }

    fun addCustomSource(name: String, url: String, desk: Desk) {
        viewModelScope.launch {
            _status.update { it.copy(sourceError = "") }
            runCatching { researchRepo.addCustomSource(name, url, desk) }
                .onFailure { err ->
                    _status.update { it.copy(sourceError = err.message ?: "Invalid feed URL.") }
                }
        }
    }

    fun removeCustomSource(source: Source) {
        viewModelScope.launch { researchRepo.removeCustomSource(source) }
    }

    // --- Bookmarks & History ---
    fun removeSavedStory(story: Story) {
        viewModelScope.launch {
            val ids = savedStories.value.map { it.id }.toSet()
            if (story.id in ids) researchRepo.toggleSaveStory(story, ids)
        }
    }

    fun removeSavedVideo(video: Video) {
        viewModelScope.launch {
            val ids = savedVideos.value.map { it.id }.toSet()
            if (video.id in ids) researchRepo.toggleSaveVideo(video, ids)
        }
    }

    fun togglePinHistory(item: com.example.mohsenscout.data.local.HistoryItem) {
        viewModelScope.launch { researchRepo.togglePinHistory(item) }
    }

    fun clearUnpinnedHistory() {
        viewModelScope.launch { researchRepo.clearUnpinnedHistory() }
    }

    // --- Notifications, Offline Pack & Storage ---
    fun setDailyBriefing(enabled: Boolean, hour: Int, minute: Int) {
        viewModelScope.launch {
            prefs.setBriefingSchedule(enabled, hour, minute)
            DailyBriefingWorker.schedule(app, enabled, hour, minute)
        }
    }

    fun downloadOfflineReadingPack(desk: Desk) {
        if (_status.value.offlinePackRunning) return
        viewModelScope.launch {
            _status.update { it.copy(offlinePackRunning = true, offlinePackProgress = "Caching ${desk.label} articles...") }
            val count = newsRepo.downloadOfflineReadingPack(desk, maxArticles = 12) { done, total ->
                _status.update { it.copy(offlinePackProgress = "Cached $done/$total ${desk.label} articles...") }
            }
            _status.update {
                it.copy(
                    offlinePackRunning = false,
                    offlinePackProgress = "Saved $count full ${desk.label} articles for offline reading.",
                    storageStats = researchRepo.computeStorageStats(),
                )
            }
        }
    }

    fun pruneUnprotectedCaches() {
        viewModelScope.launch {
            researchRepo.pruneUnprotectedCaches()
            translator.clearMemoryCache()
            api.clearMemoryCache()
            _status.update {
                it.copy(
                    offlinePackProgress = "Cleared temporary article & translation caches.",
                    storageStats = researchRepo.computeStorageStats(),
                )
            }
        }
    }

    fun clearDiagnostics() {
        viewModelScope.launch { researchRepo.clearDiagnostics() }
    }

    suspend fun getDiagnosticsText(): String {
        val list = researchRepo.diagnostics.first()
        return list.joinToString("\n") { "[${it.level.uppercase()}] (${it.area}) ${it.message}" }
    }
}
