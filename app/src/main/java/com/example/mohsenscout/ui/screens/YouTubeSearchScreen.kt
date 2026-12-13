package com.example.mohsenscout.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Analytics
import androidx.compose.material.icons.outlined.BookmarkAdd
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.TableView
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.EmptyStateCard
import com.example.mohsenscout.ui.components.FilterToggleButton
import com.example.mohsenscout.ui.components.ScoutSearchBar
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.components.VideoCard
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.viewmodel.YouTubeViewModel

@Composable
fun YouTubeSearchScreen(
    youTubeViewModel: YouTubeViewModel,
    onOpenChannelAnalyzer: () -> Unit,
    onOpenScoutWorkbook: () -> Unit,
    onOpenLibrary: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = ScoutTheme.colors
    val state by youTubeViewModel.searchState.collectAsState()
    val savedSearches by youTubeViewModel.savedSearches.collectAsState()
    val savedIds by youTubeViewModel.savedVideoIds.collectAsState()
    val quota by youTubeViewModel.quotaTracker.collectAsState()
    val hasApiKey by youTubeViewModel.hasApiKey.collectAsState()

    Box(
        contentAlignment = Alignment.TopCenter,
        modifier = modifier.fillMaxSize(),
    ) {
        LazyColumn(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .widthIn(max = 840.dp)
                .fillMaxSize(),
        ) {
            item(key = "yt_header") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("YouTube Search", style = MaterialTheme.typography.headlineSmall, color = c.text)
                            val usedText = quota?.let {
                                "Quota: ${it.used}/${PreferencesRepository.DAILY_YOUTUBE_QUOTA_LIMIT} · Searches: ${it.searchCalls}/${PreferencesRepository.DAILY_YOUTUBE_SEARCH_LIMIT}"
                            } ?: "Search keywords or paste any YouTube video URL"
                            Text(usedText, style = MaterialTheme.typography.labelMedium, color = c.quiet)
                        }
                        IconButton(
                            onClick = { youTubeViewModel.saveCurrentSearch() },
                            modifier = Modifier
                                .size(48.dp)
                                .testTag("yt_save_search"),
                        ) {
                            Icon(Icons.Outlined.BookmarkAdd, contentDescription = "Save search preset", tint = c.amber)
                        }
                        FilterToggleButton(
                            expanded = state.filtersExpanded,
                            activeCount = state.options.activeFilterCount(),
                            onClick = { youTubeViewModel.toggleFilters() },
                            testTag = "yt_toggle_filters",
                        )
                    }

                    // Pro Creator Tool Launchers
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Surface(
                            onClick = onOpenChannelAnalyzer,
                            shape = RoundedCornerShape(16.dp),
                            color = c.panel,
                            border = BorderStroke(1.dp, c.accentBorder),
                            modifier = Modifier
                                .weight(1f)
                                .testTag("open_channel_analyzer_btn"),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.padding(12.dp),
                            ) {
                                Icon(Icons.Outlined.Analytics, contentDescription = null, tint = c.accent, modifier = Modifier.size(20.dp))
                                Column {
                                    Text("Channel Audit", style = MaterialTheme.typography.titleSmall, color = c.text)
                                    Text("200-upload skew & timing", style = MaterialTheme.typography.labelSmall, color = c.quiet)
                                }
                            }
                        }
                        Surface(
                            onClick = onOpenScoutWorkbook,
                            shape = RoundedCornerShape(16.dp),
                            color = c.panel,
                            border = BorderStroke(1.dp, c.liveBorder),
                            modifier = Modifier
                                .weight(1f)
                                .testTag("open_scout_workbook_btn"),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                modifier = Modifier.padding(12.dp),
                            ) {
                                Icon(Icons.Outlined.TableView, contentDescription = null, tint = c.live, modifier = Modifier.size(20.dp))
                                Column {
                                    Text("Scout Workbook", style = MaterialTheme.typography.titleSmall, color = c.text)
                                    Text("Export .xlsx report", style = MaterialTheme.typography.labelSmall, color = c.quiet)
                                }
                            }
                        }
                    }

                    ScoutSearchBar(
                        value = state.query,
                        onValueChange = youTubeViewModel::setQuery,
                        placeholder = "Keywords or YouTube URL / ID...",
                        testTag = "yt_search_input",
                        onSubmit = { youTubeViewModel.runSearch() },
                    )

                    Button(
                        onClick = { youTubeViewModel.runSearch() },
                        enabled = !state.loading,
                        colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .testTag("yt_search_submit"),
                    ) {
                        if (state.loading) {
                            CircularProgressIndicator(strokeWidth = 2.dp, color = c.onAccent, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(8.dp))
                            Text("Searching YouTube...")
                        } else {
                            Text("Search YouTube")
                        }
                    }

                    AnimatedVisibility(visible = state.filtersExpanded) {
                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = c.panel,
                            border = BorderStroke(1.dp, c.line),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.padding(12.dp),
                            ) {
                                Text("Sort Order", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    listOf("relevance" to "Relevance", "viewCount" to "Views", "date" to "Newest", "rating" to "Rating").forEach { (k, lbl) ->
                                        ChoiceChipPill(
                                            label = lbl,
                                            selected = state.options.order == k,
                                            onClick = { youTubeViewModel.setOptions(state.options.copy(order = k)) },
                                        )
                                    }
                                }
                                Text("Duration & Live", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    listOf("any" to "Any", "short" to "Shorts ≤3m", "medium" to "4–20m", "long" to "> 20m").forEach { (k, lbl) ->
                                        ChoiceChipPill(
                                            label = lbl,
                                            selected = state.options.duration == k && state.options.eventType == "any",
                                            onClick = { youTubeViewModel.setOptions(state.options.copy(duration = k, eventType = "any")) },
                                        )
                                    }
                                    ChoiceChipPill(
                                        label = "Live",
                                        selected = state.options.eventType == "live",
                                        onClick = {
                                            val next = if (state.options.eventType == "live") "any" else "live"
                                            youTubeViewModel.setOptions(state.options.copy(eventType = next, duration = "any"))
                                        },
                                        accentColor = c.danger,
                                    )
                                }
                                Text("Published Within", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    listOf(0 to "Any Time", 1 to "24h", 7 to "7d", 30 to "30d", 365 to "1y").forEach { (d, lbl) ->
                                        ChoiceChipPill(
                                            label = lbl,
                                            selected = state.options.days == d,
                                            onClick = { youTubeViewModel.setOptions(state.options.copy(days = d)) },
                                            accentColor = c.amber,
                                        )
                                    }
                                }
                                Text("Quality & Captions", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    ChoiceChipPill(
                                        label = "HD Only",
                                        selected = state.options.definition == "high",
                                        onClick = {
                                            val next = if (state.options.definition == "high") "any" else "high"
                                            youTubeViewModel.setOptions(state.options.copy(definition = next))
                                        },
                                    )
                                    ChoiceChipPill(
                                        label = "Has Captions",
                                        selected = state.options.caption == "closedCaption",
                                        onClick = {
                                            val next = if (state.options.caption == "closedCaption") "any" else "closedCaption"
                                            youTubeViewModel.setOptions(state.options.copy(caption = next))
                                        },
                                    )
                                    listOf("" to "Any Region", "US" to "US", "GB" to "GB", "IR" to "IR").forEach { (r, lbl) ->
                                        ChoiceChipPill(
                                            label = lbl,
                                            selected = state.options.regionCode == r,
                                            onClick = { youTubeViewModel.setOptions(state.options.copy(regionCode = r)) },
                                            accentColor = c.blue,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (savedSearches.isNotEmpty()) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                        ) {
                            savedSearches.forEach { preset ->
                                Surface(
                                    onClick = { youTubeViewModel.applySavedSearch(preset) },
                                    shape = RoundedCornerShape(999.dp),
                                    color = c.raised,
                                    border = BorderStroke(1.dp, c.lineStrong),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                        modifier = Modifier.padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                                    ) {
                                        Text(preset.query, style = MaterialTheme.typography.labelMedium, color = c.text)
                                        IconButton(
                                            onClick = { youTubeViewModel.deleteSavedSearch(preset.id) },
                                            modifier = Modifier.size(24.dp),
                                        ) {
                                            Icon(Icons.Outlined.Close, contentDescription = "Delete preset", tint = c.quiet, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (!hasApiKey) {
                        StatusBanner(
                            message = "No YouTube Data API v3 key set yet. Add yours in Library or search cached/feed videos below.",
                            tone = BannerTone.INFO,
                            actionLabel = "Add Key",
                            onAction = onOpenLibrary,
                        )
                    }
                    if (state.notice.isNotBlank()) {
                        StatusBanner(message = state.notice, tone = BannerTone.WARNING)
                    }
                    if (state.error.isNotBlank()) {
                        StatusBanner(message = state.error, tone = BannerTone.ERROR)
                    }
                }
            }

            if (state.videos.isEmpty() && !state.loading) {
                item(key = "yt_empty") {
                    EmptyStateCard(
                        title = "Search YouTube & inspect videos",
                        subtitle = "Search topics, paste any YouTube watch/shorts URL for 1-unit lookup, or launch Channel Audit & Excel Scout above.",
                        actionLabel = "Run Search",
                        onAction = { youTubeViewModel.runSearch() },
                    )
                }
            } else {
                items(state.videos, key = { it.id }) { video ->
                    VideoCard(
                        video = video,
                        saved = video.id in savedIds,
                        onPlay = { youTubeViewModel.openVideo(video, state.videos) },
                        onToggleSave = { youTubeViewModel.toggleSaveVideo(video) },
                    )
                }

                if (state.nextPageToken != null) {
                    item(key = "load_more") {
                        OutlinedButton(
                            onClick = { youTubeViewModel.loadMoreSearch() },
                            enabled = !state.loadingMore,
                            border = BorderStroke(1.dp, c.accentBorder),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp)
                                .testTag("yt_load_more"),
                        ) {
                            if (state.loadingMore) {
                                CircularProgressIndicator(strokeWidth = 2.dp, color = c.accent, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.size(8.dp))
                            }
                            Text("Load More Videos", color = c.accent)
                        }
                    }
                }
            }

            item(key = "bottom_pad") { Spacer(modifier = Modifier.height(16.dp)) }
        }
    }
}
