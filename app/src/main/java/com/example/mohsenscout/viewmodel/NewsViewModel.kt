package com.example.mohsenscout.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.mohsenscout.ScoutApplication
import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.SourcesCatalog
import com.example.mohsenscout.data.local.ClusteredStory
import com.example.mohsenscout.data.local.DailyBriefingSummary
import com.example.mohsenscout.data.local.NewsRepository
import com.example.mohsenscout.data.local.ResearchRepository
import com.example.mohsenscout.model.CachedArticle
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.FeedSnapshot
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.TranslatedArticle
import com.example.mohsenscout.model.TranslatedStory
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class DeskUiState(
    val snapshot: FeedSnapshot? = null,
    val refreshing: Boolean = false,
    val query: String = "",
    val selectedTopic: String? = null,
    val selectedSource: String? = null,
    val watchlistOnly: Boolean = false,
    val clustersVisible: Boolean = false,
)

data class ReaderState(
    val story: Story? = null,
    val article: CachedArticle? = null,
    val loadingArticle: Boolean = false,
    val articleError: String = "",
    val bilingual: Boolean = false,
    val translating: Boolean = false,
    val translatedArticle: TranslatedArticle? = null,
    val translateError: String = "",
)

class NewsViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as ScoutApplication
    private val newsRepo = app.newsRepository
    private val researchRepo = app.researchRepository
    private val prefs = app.preferencesRepository
    private val translator = app.translator

    private val _spaceState = MutableStateFlow(DeskUiState())
    val spaceState: StateFlow<DeskUiState> = _spaceState

    private val _youtubeNewsState = MutableStateFlow(DeskUiState())
    val youtubeNewsState: StateFlow<DeskUiState> = _youtubeNewsState

    private val _translations = MutableStateFlow<Map<String, TranslatedStory>>(emptyMap())
    val translations: StateFlow<Map<String, TranslatedStory>> = _translations

    private val _bilingualIds = MutableStateFlow<Set<String>>(emptySet())
    val bilingualIds: StateFlow<Set<String>> = _bilingualIds

    private val _translatingIds = MutableStateFlow<Set<String>>(emptySet())
    val translatingIds: StateFlow<Set<String>> = _translatingIds

    private val _translateErrors = MutableStateFlow<Map<String, String>>(emptyMap())
    val translateErrors: StateFlow<Map<String, String>> = _translateErrors

    private val _readerState = MutableStateFlow(ReaderState())
    val readerState: StateFlow<ReaderState> = _readerState

    val watchlist: StateFlow<List<String>> = researchRepo.watchlist
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val customSources = researchRepo.customSources
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val disabledSources = prefs.disabledSources
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptySet())

    val savedStoryIds = researchRepo.savedStories
        .combine(MutableStateFlow(Unit)) { list, _ -> list.map { it.id }.toSet() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptySet())

    init {
        viewModelScope.launch {
            newsRepo.loadCachedSnapshot(Desk.SPACE)?.let { snap ->
                _spaceState.update { it.copy(snapshot = snap) }
            }
            newsRepo.loadCachedSnapshot(Desk.YOUTUBE)?.let { snap ->
                _youtubeNewsState.update { it.copy(snapshot = snap) }
            }
            refreshDesk(Desk.SPACE)
            refreshDesk(Desk.YOUTUBE)
        }
    }

    fun stateFor(desk: Desk): StateFlow<DeskUiState> =
        if (desk == Desk.SPACE) spaceState else youtubeNewsState

    private fun updateDesk(desk: Desk, block: (DeskUiState) -> DeskUiState) {
        if (desk == Desk.SPACE) _spaceState.update(block) else _youtubeNewsState.update(block)
    }

    fun refreshDesk(desk: Desk) {
        val current = if (desk == Desk.SPACE) _spaceState.value else _youtubeNewsState.value
        if (current.refreshing) return
        viewModelScope.launch {
            updateDesk(desk) { it.copy(refreshing = true) }
            val disabled = prefs.disabledSources.first()
            val custom = researchRepo.customSources.first()
            runCatching { newsRepo.refreshDesk(desk, disabled, custom) }
                .onSuccess { snap ->
                    updateDesk(desk) { it.copy(snapshot = snap, refreshing = false) }
                    preloadCachedTranslations(snap.stories)
                }
                .onFailure { err ->
                    updateDesk(desk) {
                        it.copy(
                            refreshing = false,
                            snapshot = (it.snapshot ?: FeedSnapshot(desk = desk)).copy(
                                notice = err.message ?: "Could not refresh feeds."
                            )
                        )
                    }
                }
        }
    }

    private fun preloadCachedTranslations(stories: List<Story>) {
        viewModelScope.launch {
            val loaded = HashMap<String, TranslatedStory>()
            stories.take(40).forEach { story ->
                translator.getCachedStoryTranslation(story)?.let { loaded[story.id] = it }
            }
            if (loaded.isNotEmpty()) {
                _translations.update { it + loaded }
            }
        }
    }

    fun setQuery(desk: Desk, query: String) = updateDesk(desk) { it.copy(query = query) }
    fun selectTopic(desk: Desk, topic: String?) = updateDesk(desk) {
        it.copy(selectedTopic = if (it.selectedTopic == topic) null else topic)
    }
    fun selectSource(desk: Desk, source: String?) = updateDesk(desk) {
        it.copy(selectedSource = if (it.selectedSource == source) null else source)
    }
    fun toggleWatchlistOnly(desk: Desk) = updateDesk(desk) { it.copy(watchlistOnly = !it.watchlistOnly) }
    fun setClustersVisible(desk: Desk, visible: Boolean) = updateDesk(desk) { it.copy(clustersVisible = visible) }

    fun toggleStoryBilingual(story: Story) {
        if (story.id in _bilingualIds.value) {
            _bilingualIds.update { it - story.id }
            return
        }
        val cached = _translations.value[story.id]
        if (cached != null) {
            _bilingualIds.update { it + story.id }
            return
        }
        viewModelScope.launch {
            _translatingIds.update { it + story.id }
            _translateErrors.update { it - story.id }
            runCatching { translator.translateStory(story) }
                .onSuccess { translated ->
                    _translations.update { it + (story.id to translated) }
                    _bilingualIds.update { it + story.id }
                }
                .onFailure { err ->
                    _translateErrors.update {
                        it + (story.id to (err.message ?: "Translation failed."))
                    }
                }
            _translatingIds.update { it - story.id }
        }
    }

    fun toggleSaveStory(story: Story) {
        viewModelScope.launch {
            researchRepo.toggleSaveStory(story, savedStoryIds.value)
        }
    }

    fun openStoryReader(story: Story) {
        viewModelScope.launch { researchRepo.recordStoryHistory(story) }
        _readerState.value = ReaderState(story = story, loadingArticle = true)
        viewModelScope.launch {
            runCatching { newsRepo.getOrFetchArticle(story, forceRefresh = false) }
                .onSuccess { article ->
                    if (_readerState.value.story?.id == story.id) {
                        _readerState.update { it.copy(article = article, loadingArticle = false, articleError = "") }
                    }
                }
                .onFailure { err ->
                    if (_readerState.value.story?.id == story.id) {
                        _readerState.update {
                            it.copy(loadingArticle = false, articleError = err.message ?: "Could not load full article.")
                        }
                    }
                }
        }
    }

    fun refreshReaderArticle() {
        val story = _readerState.value.story ?: return
        _readerState.update { it.copy(loadingArticle = true, articleError = "") }
        viewModelScope.launch {
            runCatching { newsRepo.getOrFetchArticle(story, forceRefresh = true) }
                .onSuccess { article ->
                    _readerState.update { it.copy(article = article, loadingArticle = false) }
                }
                .onFailure { err ->
                    _readerState.update {
                        it.copy(loadingArticle = false, articleError = err.message ?: "Refresh failed.")
                    }
                }
        }
    }

    fun toggleReaderBilingual() {
        val cur = _readerState.value
        val story = cur.story ?: return
        if (cur.bilingual) {
            _readerState.update { it.copy(bilingual = false) }
            return
        }
        if (cur.translatedArticle != null) {
            _readerState.update { it.copy(bilingual = true) }
            return
        }
        val paragraphs = cur.article?.paragraphs?.takeIf { it.isNotEmpty() }
            ?: listOf(story.body.ifBlank { story.summary })
        val title = cur.article?.title?.takeIf { it.isNotBlank() } ?: story.title
        _readerState.update { it.copy(translating = true, translateError = "") }
        viewModelScope.launch {
            runCatching { translator.translateArticle(story.id, title, paragraphs) }
                .onSuccess { tr ->
                    if (_readerState.value.story?.id == story.id) {
                        _readerState.update { it.copy(translatedArticle = tr, translating = false, bilingual = true) }
                    }
                }
                .onFailure { err ->
                    if (_readerState.value.story?.id == story.id) {
                        _readerState.update { it.copy(translating = false, translateError = err.message ?: "Could not translate article.") }
                    }
                }
        }
    }

    fun closeReader() {
        _readerState.value = ReaderState()
    }

    fun filterStories(
        desk: Desk,
        state: DeskUiState,
        watchlistTerms: List<String>,
    ): List<Story> {
        val raw = state.snapshot?.stories.orEmpty()
        val topicRegex = state.selectedTopic?.let { SourcesCatalog.topicsFor(desk)[it] }
        val q = state.query.trim().lowercase()
        return raw.filter { s ->
            if (state.selectedSource != null && s.source != state.selectedSource) return@filter false
            if (topicRegex != null && !topicRegex.containsMatchIn("${s.title} ${s.summary} ${s.body}")) return@filter false
            if (state.watchlistOnly && ResearchRepository.matchingKeywords(s, watchlistTerms).isEmpty()) return@filter false
            if (q.isNotEmpty()) {
                val hay = "${s.title} ${s.summary} ${s.source}".lowercase()
                if (!hay.contains(q)) return@filter false
            }
            true
        }
    }

    fun computeBriefing(stories: List<Story>, watchlistTerms: List<String>): DailyBriefingSummary =
        NewsRepository.buildDailyBriefing(stories, watchlistTerms)

    fun computeClusters(stories: List<Story>): List<ClusteredStory> =
        NewsRepository.clusterStories(stories).filter { it.related.isNotEmpty() }

    fun storyBriefText(story: Story): String =
        researchRepo.formatStoryBrief(story, _translations.value[story.id])

    fun clearArticleCacheAndReload() {
        viewModelScope.launch {
            refreshDesk(Desk.SPACE)
            refreshDesk(Desk.YOUTUBE)
        }
    }

    fun feedFreshLabel(fetchedAt: Long): String {
        if (fetchedAt <= 0L) return "Not synced yet"
        val mins = ((System.currentTimeMillis() - fetchedAt) / 60_000L).coerceAtLeast(0L)
        return when {
            mins < 1L -> "Updated just now"
            mins < 60L -> "Updated ${mins}m ago"
            mins < 24L * 60L -> "Updated ${mins / 60L}h ago"
            else -> FeedParserCore.relativeTime(fetchedAt)
        }
    }
}
