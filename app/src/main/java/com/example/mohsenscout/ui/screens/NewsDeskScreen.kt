package com.example.mohsenscout.ui.screens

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
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.SourcesCatalog
import com.example.mohsenscout.data.local.ResearchRepository
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.EmptyStateCard
import com.example.mohsenscout.ui.components.ScoutSearchBar
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.components.StoryCard
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.viewmodel.NewsViewModel

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewsDeskScreen(
    desk: Desk,
    newsViewModel: NewsViewModel,
    onShareStory: (Story, String) -> Unit,
    onOpenPhoto: (String, String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = ScoutTheme.colors
    val deskState by newsViewModel.stateFor(desk).collectAsState()
    val translations by newsViewModel.translations.collectAsState()
    val bilingualIds by newsViewModel.bilingualIds.collectAsState()
    val translatingIds by newsViewModel.translatingIds.collectAsState()
    val translateErrors by newsViewModel.translateErrors.collectAsState()
    val watchlist by newsViewModel.watchlist.collectAsState()
    val savedIds by newsViewModel.savedStoryIds.collectAsState()

    val allStories = deskState.snapshot?.stories.orEmpty()
    val filteredStories = remember(
        allStories, deskState.query, deskState.selectedTopic,
        deskState.selectedSource, deskState.watchlistOnly, watchlist,
    ) {
        newsViewModel.filterStories(desk, deskState, watchlist)
    }

    val briefing = remember(allStories, watchlist) {
        newsViewModel.computeBriefing(allStories, watchlist)
    }
    val clusters = remember(allStories) {
        newsViewModel.computeClusters(allStories)
    }
    val topicKeys = remember(desk) { SourcesCatalog.topicsFor(desk).keys.toList() }
    val sourceNames = remember(allStories) {
        allStories.map { it.source }.distinct().sorted()
    }

    Box(
        contentAlignment = Alignment.TopCenter,
        modifier = modifier.fillMaxSize(),
    ) {
        PullToRefreshBox(
            isRefreshing = deskState.refreshing,
            onRefresh = { newsViewModel.refreshDesk(desk) },
            modifier = Modifier
                .widthIn(max = 840.dp)
                .fillMaxSize(),
        ) {
            LazyColumn(
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                item(key = "header") {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = desk.label,
                                    style = MaterialTheme.typography.headlineSmall,
                                    color = c.text,
                                )
                                Text(
                                    text = "${filteredStories.size} stories · ${newsViewModel.feedFreshLabel(deskState.snapshot?.fetchedAt ?: 0L)}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = c.quiet,
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (clusters.isNotEmpty()) {
                                    Surface(
                                        onClick = { newsViewModel.setClustersVisible(desk, true) },
                                        shape = RoundedCornerShape(14.dp),
                                        color = c.nebulaSoft,
                                        border = BorderStroke(1.dp, c.nebulaBorder),
                                        modifier = Modifier.testTag("desk_clusters_${desk.id}"),
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                                        ) {
                                            Icon(
                                                imageVector = Icons.Outlined.Hub,
                                                contentDescription = "Clustered headlines",
                                                tint = c.nebula,
                                                modifier = Modifier.size(16.dp),
                                            )
                                            Text(
                                                text = "${clusters.size}",
                                                style = MaterialTheme.typography.labelLarge,
                                                color = c.nebula,
                                            )
                                        }
                                    }
                                }
                                IconButton(
                                    onClick = { newsViewModel.refreshDesk(desk) },
                                    modifier = Modifier
                                        .size(48.dp)
                                        .testTag("desk_refresh_${desk.id}"),
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Refresh,
                                        contentDescription = "Refresh ${desk.label}",
                                        tint = c.accent,
                                    )
                                }
                            }
                        }

                        // Daily briefing summary card
                        Surface(
                            shape = RoundedCornerShape(18.dp),
                            color = c.panel,
                            border = BorderStroke(1.dp, c.accentBorder.copy(alpha = 0.45f)),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.padding(14.dp),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.AutoAwesome,
                                        contentDescription = null,
                                        tint = c.accent,
                                        modifier = Modifier.size(17.dp),
                                    )
                                    Text(
                                        text = "24h Briefing",
                                        style = MaterialTheme.typography.titleSmall,
                                        color = c.accent,
                                    )
                                    Spacer(modifier = Modifier.weight(1f))
                                    BadgePill("${briefing.recentCount} today", c.live, c.liveSoft, c.liveBorder)
                                    if (briefing.watchlistHitCount > 0) {
                                        BadgePill("${briefing.watchlistHitCount} watchlist", c.amber, c.amberSoft, c.amberBorder)
                                    }
                                }
                                if (!briefing.topHeadline.isNullOrBlank()) {
                                    Text(
                                        text = briefing.topHeadline,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = c.secondary,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }

                        ScoutSearchBar(
                            value = deskState.query,
                            onValueChange = { newsViewModel.setQuery(desk, it) },
                            placeholder = "Search ${desk.label.lowercase()} headlines or sources...",
                            testTag = "desk_search_${desk.id}",
                        )

                        // Watchlist & Topics horizontal strip
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                        ) {
                            if (watchlist.isNotEmpty()) {
                                Surface(
                                    onClick = { newsViewModel.toggleWatchlistOnly(desk) },
                                    shape = RoundedCornerShape(999.dp),
                                    color = if (deskState.watchlistOnly) c.amberSoft else c.panel,
                                    border = BorderStroke(1.dp, if (deskState.watchlistOnly) c.amberBorder else c.line),
                                    modifier = Modifier.testTag("desk_watchlist_filter_${desk.id}"),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Outlined.StarOutline,
                                            contentDescription = null,
                                            tint = if (deskState.watchlistOnly) c.amber else c.secondary,
                                            modifier = Modifier.size(15.dp),
                                        )
                                        Text(
                                            text = "Watchlist",
                                            style = MaterialTheme.typography.labelLarge,
                                            color = if (deskState.watchlistOnly) c.amber else c.secondary,
                                        )
                                    }
                                }
                            }

                            topicKeys.forEach { topic ->
                                ChoiceChipPill(
                                    label = topic,
                                    selected = deskState.selectedTopic == topic,
                                    onClick = { newsViewModel.selectTopic(desk, topic) },
                                )
                            }
                        }

                        if (sourceNames.size > 1) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState()),
                            ) {
                                ChoiceChipPill(
                                    label = "All Sources",
                                    selected = deskState.selectedSource == null,
                                    onClick = { newsViewModel.selectSource(desk, null) },
                                    accentColor = c.blue,
                                )
                                sourceNames.forEach { src ->
                                    ChoiceChipPill(
                                        label = src,
                                        selected = deskState.selectedSource == src,
                                        onClick = { newsViewModel.selectSource(desk, src) },
                                        accentColor = c.blue,
                                    )
                                }
                            }
                        }

                        val notice = deskState.snapshot?.notice
                        if (!notice.isNullOrBlank()) {
                            StatusBanner(
                                message = notice,
                                tone = if (deskState.snapshot?.fromCache == true) BannerTone.WARNING else BannerTone.INFO,
                            )
                        }
                    }
                }

                if (filteredStories.isEmpty()) {
                    item(key = "empty") {
                        EmptyStateCard(
                            title = if (deskState.refreshing) "Syncing ${desk.label}..." else "No matching stories",
                            subtitle = if (deskState.query.isNotBlank() || deskState.selectedTopic != null || deskState.selectedSource != null || deskState.watchlistOnly) {
                                "Try clearing your active search or topic filters."
                            } else {
                                "Pull down to refresh live feeds or check sources in Library."
                            },
                            actionLabel = if (deskState.query.isNotBlank() || deskState.selectedTopic != null || deskState.selectedSource != null || deskState.watchlistOnly) {
                                "Clear Filters"
                            } else "Refresh Now",
                            onAction = {
                                if (deskState.query.isNotBlank() || deskState.selectedTopic != null || deskState.selectedSource != null || deskState.watchlistOnly) {
                                    newsViewModel.setQuery(desk, "")
                                    if (deskState.selectedTopic != null) newsViewModel.selectTopic(desk, null)
                                    if (deskState.selectedSource != null) newsViewModel.selectSource(desk, null)
                                    if (deskState.watchlistOnly) newsViewModel.toggleWatchlistOnly(desk)
                                } else {
                                    newsViewModel.refreshDesk(desk)
                                }
                            },
                        )
                    }
                } else {
                    items(filteredStories, key = { it.id }) { story ->
                        val hits = remember(story.id, watchlist) {
                            ResearchRepository.matchingKeywords(story, watchlist)
                        }
                        StoryCard(
                            story = story,
                            saved = story.id in savedIds,
                            bilingual = story.id in bilingualIds,
                            translating = story.id in translatingIds,
                            translation = translations[story.id],
                            translateError = translateErrors[story.id],
                            watchlistHits = hits,
                            onOpenReader = { newsViewModel.openStoryReader(story) },
                            onToggleSave = { newsViewModel.toggleSaveStory(story) },
                            onToggleTranslate = { newsViewModel.toggleStoryBilingual(story) },
                            onShare = { onShareStory(story, newsViewModel.storyBriefText(story)) },
                            onOpenPhoto = { url -> onOpenPhoto(url, story.title) },
                        )
                    }
                }

                item(key = "bottom_pad") {
                    Spacer(modifier = Modifier.height(16.dp))
                }
            }
        }
    }

    if (deskState.clustersVisible) {
        ModalBottomSheet(
            onDismissRequest = { newsViewModel.setClustersVisible(desk, false) },
            containerColor = c.panel,
            contentColor = c.text,
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = "Cross-Source Clusters (${clusters.size})",
                        style = MaterialTheme.typography.titleLarge,
                        color = c.text,
                    )
                    IconButton(onClick = { newsViewModel.setClustersVisible(desk, false) }) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close clusters", tint = c.secondary)
                    }
                }
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
                    modifier = Modifier.height(420.dp),
                ) {
                    items(clusters, key = { it.story.id }) { cluster ->
                        Surface(
                            onClick = {
                                newsViewModel.setClustersVisible(desk, false)
                                newsViewModel.openStoryReader(cluster.story)
                            },
                            shape = RoundedCornerShape(16.dp),
                            color = c.raised,
                            border = BorderStroke(1.dp, c.nebulaBorder),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                modifier = Modifier.padding(12.dp),
                            ) {
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    BadgePill("${cluster.related.size + 1} outlets", c.nebula, c.nebulaSoft, c.nebulaBorder)
                                    BadgePill(cluster.story.source, c.accent, c.accentSoft, c.accentBorder)
                                }
                                Text(
                                    text = cluster.story.title,
                                    style = MaterialTheme.typography.titleSmall,
                                    color = c.text,
                                )
                                cluster.related.take(3).forEach { rel ->
                                    Text(
                                        text = "• ${rel.source}: ${rel.title}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = c.quiet,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
