package com.example.mohsenscout.viewmodel

import android.app.Application
import android.content.Intent
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.mohsenscout.ScoutApplication
import com.example.mohsenscout.data.youtube.YouTubeApiClient
import com.example.mohsenscout.model.ChannelAnalysis
import com.example.mohsenscout.model.ChannelDataset
import com.example.mohsenscout.model.ChannelFormatFilter
import com.example.mohsenscout.model.ChannelSortMode
import com.example.mohsenscout.model.ChannelTimeframeFilter
import com.example.mohsenscout.model.ScoutReportFile
import com.example.mohsenscout.model.ScoutRunConfig
import com.example.mohsenscout.model.ScoutWorkbookResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

data class ChannelAnalyzerUiState(
    val input: String = "",
    val filtersExpanded: Boolean = false,
    val formatFilter: ChannelFormatFilter = ChannelFormatFilter.ALL,
    val timeframeFilter: ChannelTimeframeFilter = ChannelTimeframeFilter.ALL,
    val sortMode: ChannelSortMode = ChannelSortMode.MOMENTUM,
    val loading: Boolean = false,
    val progress: String = "",
    val error: String = "",
    val analysis: ChannelAnalysis? = null,
) {
    fun activeFilterCount(): Int {
        var count = 0
        if (formatFilter != ChannelFormatFilter.ALL) count++
        if (timeframeFilter != ChannelTimeframeFilter.ALL) count++
        if (sortMode != ChannelSortMode.MOMENTUM) count++
        return count
    }
}

data class ScoutWorkbookUiState(
    val topic: String = "James Webb Space Telescope",
    val since: String = "month",
    val length: String = "any",
    val sort: String = "breakout",
    val maxResults: Int = 20,
    val filtersExpanded: Boolean = false,
    val running: Boolean = false,
    val progress: String = "",
    val error: String = "",
    val result: ScoutWorkbookResult? = null,
    val reports: List<ScoutReportFile> = emptyList(),
) {
    fun activeFilterCount(): Int {
        var count = 0
        if (since != "month") count++
        if (length != "any") count++
        if (sort != "breakout") count++
        if (maxResults != 20) count++
        return count
    }
}

class ToolsViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ScoutApplication
    private val analyzer = app.tubeScopeAnalyzer
    private val scoutEngine = app.scoutWorkbookEngine
    private val researchRepo = app.researchRepository
    private val prefs = app.preferencesRepository
    private val json = Json { ignoreUnknownKeys = true }

    private val _channelState = MutableStateFlow(ChannelAnalyzerUiState())
    val channelState: StateFlow<ChannelAnalyzerUiState> = _channelState

    private val _workbookState = MutableStateFlow(ScoutWorkbookUiState())
    val workbookState: StateFlow<ScoutWorkbookUiState> = _workbookState

    companion object {
        private const val SESSION_CHANNEL_KEY = "last_channel_dataset_v1"
        private const val SESSION_WORKBOOK_KEY = "last_scout_workbook_v1"
    }

    init {
        viewModelScope.launch {
            refreshReportsList()
            researchRepo.loadSessionJson(SESSION_CHANNEL_KEY)?.let { raw ->
                runCatching { json.decodeFromString<ChannelDataset>(raw) }.getOrNull()?.let { ds ->
                    val st = _channelState.value
                    val analysis = analyzer.buildAnalysis(ds, st.formatFilter, st.timeframeFilter, st.sortMode)
                    _channelState.update { it.copy(input = ds.channel.id, analysis = analysis) }
                }
            }
            researchRepo.loadSessionJson(SESSION_WORKBOOK_KEY)?.let { raw ->
                runCatching { json.decodeFromString<ScoutWorkbookResult>(raw) }.getOrNull()?.let { res ->
                    _workbookState.update {
                        it.copy(
                            topic = res.topic,
                            since = res.since,
                            length = res.length,
                            sort = res.sort,
                            maxResults = res.maxResults.coerceIn(5, 50),
                            result = res,
                        )
                    }
                }
            }
        }
    }

    fun setChannelInput(value: String) = _channelState.update { it.copy(input = value) }
    fun toggleChannelFilters() = _channelState.update { it.copy(filtersExpanded = !it.filtersExpanded) }

    fun setChannelFormat(filter: ChannelFormatFilter) {
        _channelState.update { st ->
            val updated = st.analysis?.dataset?.let { ds ->
                analyzer.buildAnalysis(ds, filter, st.timeframeFilter, st.sortMode)
            }
            st.copy(formatFilter = filter, analysis = updated)
        }
    }

    fun setChannelTimeframe(timeframe: ChannelTimeframeFilter) {
        _channelState.update { st ->
            val updated = st.analysis?.dataset?.let { ds ->
                analyzer.buildAnalysis(ds, st.formatFilter, timeframe, st.sortMode)
            }
            st.copy(timeframeFilter = timeframe, analysis = updated)
        }
    }

    fun setChannelSort(sort: ChannelSortMode) {
        _channelState.update { st ->
            val updated = st.analysis?.dataset?.let { ds ->
                analyzer.buildAnalysis(ds, st.formatFilter, st.timeframeFilter, sort)
            }
            st.copy(sortMode = sort, analysis = updated)
        }
    }

    fun resetChannelFilters() {
        _channelState.update { st ->
            val updated = st.analysis?.dataset?.let { ds ->
                analyzer.buildAnalysis(ds, ChannelFormatFilter.ALL, ChannelTimeframeFilter.ALL, ChannelSortMode.MOMENTUM)
            }
            st.copy(
                formatFilter = ChannelFormatFilter.ALL,
                timeframeFilter = ChannelTimeframeFilter.ALL,
                sortMode = ChannelSortMode.MOMENTUM,
                analysis = updated,
            )
        }
    }

    fun analyzeChannel() {
        val st = _channelState.value
        val raw = st.input.trim()
        if (raw.isEmpty()) {
            _channelState.update { it.copy(error = "Enter a YouTube channel ID (UC...), /channel/ URL, @handle, /user/, or /c/ URL.") }
            return
        }
        viewModelScope.launch {
            _channelState.update { it.copy(loading = true, progress = "Resolving channel...", error = "") }
            val key = prefs.getApiKeySnapshot()
            if (key.isBlank()) {
                _channelState.update {
                    it.copy(loading = false, error = "Configure a YouTube Data API v3 key in Library to analyze channels.")
                }
                return@launch
            }
            runCatching {
                val cur = _channelState.value
                analyzer.analyzeChannel(
                    input = raw,
                    apiKey = key,
                    formatFilter = cur.formatFilter,
                    timeframeFilter = cur.timeframeFilter,
                    sortMode = cur.sortMode,
                ) { step ->
                    _channelState.update { it.copy(progress = step) }
                }
            }.onSuccess { analysis ->
                _channelState.update { it.copy(loading = false, progress = "", analysis = analysis, error = "") }
                researchRepo.saveSessionJson(SESSION_CHANNEL_KEY, json.encodeToString(ChannelDataset.serializer(), analysis.dataset))
                researchRepo.logDiagnostic("channel", "info", "Analyzed ${analysis.dataset.channel.title} (${analysis.dataset.videos.size} uploads).")
            }.onFailure { err ->
                val msg = YouTubeApiClient.friendlyApiError(err)
                _channelState.update { it.copy(loading = false, progress = "", error = msg) }
                researchRepo.logDiagnostic("channel", "error", "Channel analysis failed: $msg")
            }
        }
    }

    // --- Scout Workbook ---
    fun setTopic(v: String) = _workbookState.update { it.copy(topic = v) }
    fun setSince(v: String) = _workbookState.update { it.copy(since = v) }
    fun setLength(v: String) = _workbookState.update { it.copy(length = v) }
    fun setSort(v: String) = _workbookState.update { it.copy(sort = v) }
    fun setMaxResults(v: Int) = _workbookState.update { it.copy(maxResults = v.coerceIn(5, 50)) }
    fun toggleWorkbookFilters() = _workbookState.update { it.copy(filtersExpanded = !it.filtersExpanded) }
    fun resetWorkbookFilters() = _workbookState.update {
        it.copy(since = "month", length = "any", sort = "breakout", maxResults = 20)
    }

    fun runScoutWorkbook() {
        val st = _workbookState.value
        val topic = st.topic.trim()
        if (topic.isEmpty()) {
            _workbookState.update { it.copy(error = "Enter a topic or niche to scout.") }
            return
        }
        viewModelScope.launch {
            _workbookState.update { it.copy(running = true, progress = "Preparing scout run...", error = "") }
            val key = prefs.getApiKeySnapshot()
            if (key.isBlank()) {
                _workbookState.update {
                    it.copy(running = false, error = "Configure a YouTube Data API v3 key in Library first.")
                }
                return@launch
            }
            val config = ScoutRunConfig(
                topic = topic,
                since = st.since,
                length = st.length,
                sort = st.sort,
                maxResults = st.maxResults,
            )
            runCatching {
                scoutEngine.runScout(config, key) { step ->
                    _workbookState.update { it.copy(progress = step) }
                }
            }.onSuccess { res ->
                refreshReportsList()
                _workbookState.update { it.copy(running = false, progress = "", result = res, error = "") }
                researchRepo.saveSessionJson(SESSION_WORKBOOK_KEY, json.encodeToString(ScoutWorkbookResult.serializer(), res))
                researchRepo.logDiagnostic("scout", "info", "Generated ${res.excelFilename} (${res.videoCount} videos).")
            }.onFailure { err ->
                val msg = YouTubeApiClient.friendlyApiError(err)
                _workbookState.update { it.copy(running = false, progress = "", error = msg) }
                researchRepo.logDiagnostic("scout", "error", "Scout workbook failed: $msg")
            }
        }
    }

    fun refreshReportsList() {
        _workbookState.update { it.copy(reports = scoutEngine.listReports()) }
    }

    fun deleteReport(path: String) {
        scoutEngine.deleteReport(path)
        refreshReportsList()
    }

    fun buildOpenReportIntent(path: String): Intent = scoutEngine.buildOpenIntent(path)

    fun buildShareReportIntent(path: String, title: String): Intent = scoutEngine.buildShareIntent(path, title)
}
