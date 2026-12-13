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
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Radar
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.model.OpportunityAnalysis
import com.example.mohsenscout.model.RadarSortMode
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.EmptyStateCard
import com.example.mohsenscout.ui.components.FilterToggleButton
import com.example.mohsenscout.ui.components.ScoutSearchBar
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.components.VideoCard
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.viewmodel.YouTubeViewModel
import java.util.Locale

@Composable
fun RadarScreen(
    youTubeViewModel: YouTubeViewModel,
    onOpenLibrary: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = ScoutTheme.colors
    val state by youTubeViewModel.radarState.collectAsState()
    val savedIds by youTubeViewModel.savedVideoIds.collectAsState()
    val hasApiKey by youTubeViewModel.hasApiKey.collectAsState()
    val clipboard = LocalClipboardManager.current

    val dayPresets = listOf(7 to "7d", 30 to "30d", 90 to "90d", 365 to "1y", 0 to "Any")
    val durationPresets = listOf("any" to "All Lengths", "short" to "Shorts ≤3m", "medium" to "4–20m", "long" to "20m+")
    val activeFilterCount = state.activeFilterCount()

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
            item(key = "radar_controls") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Radar,
                            contentDescription = null,
                            tint = c.amber,
                            modifier = Modifier.size(22.dp),
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Opportunity Radar", style = MaterialTheme.typography.headlineSmall, color = c.text)
                            Text(
                                "Outlier momentum, channel lift & velocity scoring",
                                style = MaterialTheme.typography.labelMedium,
                                color = c.quiet,
                            )
                        }
                        FilterToggleButton(
                            expanded = state.filtersExpanded,
                            activeCount = activeFilterCount,
                            onClick = youTubeViewModel::toggleRadarFilters,
                            testTag = "radar_filter_toggle",
                        )
                    }

                    ScoutSearchBar(
                        value = state.topic,
                        onValueChange = youTubeViewModel::setRadarTopic,
                        placeholder = "Topic or niche (e.g. Starship orbital refueling)...",
                        testTag = "radar_topic_input",
                        onSubmit = { youTubeViewModel.scanRadar() },
                    )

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
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text("Radar Filters", style = MaterialTheme.typography.titleSmall, color = c.text)
                                    if (activeFilterCount > 0) {
                                        TextButton(
                                            onClick = youTubeViewModel::resetRadarFilters,
                                            modifier = Modifier.testTag("radar_filters_reset"),
                                        ) {
                                            Text("Reset", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                        }
                                    }
                                }

                                Text("Published Within", style = MaterialTheme.typography.labelLarge, color = c.amber)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    dayPresets.forEach { (days, label) ->
                                        ChoiceChipPill(
                                            label = label,
                                            selected = state.days == days,
                                            onClick = { youTubeViewModel.setRadarDays(days) },
                                            accentColor = c.amber,
                                            testTag = "radar_days_$days",
                                        )
                                    }
                                }

                                Text("Format & Length", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    durationPresets.forEach { (key, label) ->
                                        ChoiceChipPill(
                                            label = label,
                                            selected = state.duration == key,
                                            onClick = { youTubeViewModel.setRadarDuration(key) },
                                            testTag = "radar_duration_$key",
                                        )
                                    }
                                }

                                Text("Sort By", style = MaterialTheme.typography.labelLarge, color = c.nebula)
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                ) {
                                    RadarSortMode.entries.forEach { mode ->
                                        ChoiceChipPill(
                                            label = mode.label,
                                            selected = state.sortMode == mode,
                                            onClick = { youTubeViewModel.setRadarSortMode(mode) },
                                            accentColor = c.nebula,
                                            testTag = "radar_sort_${mode.id}",
                                        )
                                    }
                                }
                            }
                        }
                    }

                    Button(
                        onClick = { youTubeViewModel.scanRadar() },
                        enabled = !state.loading,
                        colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .testTag("radar_scan_button"),
                    ) {
                        if (state.loading) {
                            CircularProgressIndicator(strokeWidth = 2.dp, color = c.onAccent, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.size(8.dp))
                            Text("Scanning Niche...")
                        } else {
                            Text("Scan Breakout Opportunities")
                        }
                    }

                    if (!hasApiKey) {
                        StatusBanner(
                            message = "Add a YouTube Data API v3 key in Library for live outlier scans (uses local cached/feed fallback meanwhile).",
                            tone = BannerTone.INFO,
                            actionLabel = "API Key",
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

            val analysis = state.analysis
            if (analysis != null) {
                item(key = "insights_panel") {
                    RadarInsightsCard(
                        analysis = analysis,
                        sortMode = state.sortMode,
                        onCopyCsv = {
                            clipboard.setText(AnnotatedString(youTubeViewModel.formatRadarBriefCsv(analysis, state.topic)))
                        },
                    )
                }

                if (analysis.candidates.isEmpty()) {
                    item(key = "radar_no_matches") {
                        EmptyStateCard(
                            title = "No matching videos",
                            subtitle = "No videos matched your active timeframe or duration filters. Adjust filters or reset to scan again.",
                            actionLabel = if (activeFilterCount > 0) "Reset Filters" else null,
                            onAction = if (activeFilterCount > 0) youTubeViewModel::resetRadarFilters else null,
                        )
                    }
                } else {
                    items(analysis.candidates, key = { it.video.id }) { candidate ->
                        val queue = analysis.candidates.map { it.video }
                        VideoCard(
                            video = candidate.video,
                            saved = candidate.video.id in savedIds,
                            onPlay = { youTubeViewModel.openVideo(candidate.video, queue) },
                            onToggleSave = { youTubeViewModel.toggleSaveVideo(candidate.video) },
                            momentumScore = candidate.momentumScore,
                            band = candidate.band,
                            relativeToMedian = candidate.relativeToMedian,
                        )
                    }
                }
            } else if (!state.loading) {
                item(key = "radar_empty") {
                    EmptyStateCard(
                        title = "Ready to scan a niche",
                        subtitle = "Compare views against sample medians and channel baselines, detect Breakout (>=10) and Momentum (>=5) videos, and surface winning title formulas.",
                        actionLabel = "Scan Now",
                        onAction = { youTubeViewModel.scanRadar() },
                    )
                }
            }

            item(key = "bottom_pad") { Spacer(modifier = Modifier.height(16.dp)) }
        }
    }
}

@Composable
private fun RadarInsightsCard(
    analysis: OpportunityAnalysis,
    sortMode: RadarSortMode,
    onCopyCsv: () -> Unit,
) {
    val c = ScoutTheme.colors
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = c.panel,
        border = BorderStroke(1.dp, c.amberBorder.copy(alpha = 0.55f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(14.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Sample Intelligence (${analysis.analyzedVideos} videos)",
                        style = MaterialTheme.typography.titleMedium,
                        color = c.text,
                    )
                    Text(
                        text = "Sorted by ${sortMode.label} · ${analysis.scoredVideos} scored",
                        style = MaterialTheme.typography.labelSmall,
                        color = c.quiet,
                    )
                }
                Surface(
                    onClick = onCopyCsv,
                    shape = RoundedCornerShape(999.dp),
                    color = c.surfaceSoft,
                    border = BorderStroke(1.dp, c.line),
                    modifier = Modifier.testTag("radar_copy_csv"),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy CSV", tint = c.accent, modifier = Modifier.size(14.dp))
                        Text("Copy CSV", style = MaterialTheme.typography.labelMedium, color = c.accent)
                    }
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.horizontalScroll(rememberScrollState()),
            ) {
                BadgePill("Breakout: ${analysis.bandCounts.fire}", c.amber, c.amberSoft, c.amberBorder)
                BadgePill("Momentum: ${analysis.bandCounts.hot}", c.accent, c.accentSoft, c.accentBorder)
                BadgePill("Baseline: ${analysis.bandCounts.warm}", c.live, c.liveSoft, c.liveBorder)
                analysis.medianViews?.let {
                    BadgePill("Median: ${OpenOutlierScorer.compactCount(it)}", c.blue, c.blueSoft, c.blueBorder)
                }
                analysis.medianViewsPerDay?.let {
                    BadgePill("Med Speed: ${OpenOutlierScorer.compactCount(it)}/day", c.live, c.liveSoft, c.liveBorder)
                }
                analysis.avgEngagementPct?.let {
                    BadgePill(String.format(Locale.US, "Avg Eng: %.2f%%", it), c.nebula, c.nebulaSoft, c.nebulaBorder)
                }
            }

            if (analysis.lengthSplit.shortCount > 0 || analysis.lengthSplit.longCount > 0) {
                Text(
                    text = "Format Split: ${analysis.lengthSplit.shortCount} Shorts" +
                        (analysis.lengthSplit.shortMedianViews?.let { " (${OpenOutlierScorer.compactCount(it)} med)" } ?: "") +
                        " · ${analysis.lengthSplit.longCount} Long-form" +
                        (analysis.lengthSplit.longMedianViews?.let { " (${OpenOutlierScorer.compactCount(it)} med)" } ?: ""),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.secondary,
                )
            }

            if (analysis.topPatterns.isNotEmpty()) {
                Text(
                    text = "Winning Keywords: ${analysis.topPatterns.joinToString(" · ")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = c.accent,
                )
            }

            val topFormats = analysis.titleFormats.entries.filter { it.value > 0 }.sortedByDescending { it.value }
            if (topFormats.isNotEmpty()) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    topFormats.forEach { (fmt, count) ->
                        BadgePill("${fmt.label}: $count", c.secondary, c.surfaceSoft, c.line)
                    }
                }
            }

            if (analysis.topChannels.isNotEmpty()) {
                Text(
                    text = "Top Channels: " + analysis.topChannels.joinToString(" · ") {
                        "${it.channel} (${it.count})"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = c.quiet,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (analysis.similarPairs.isNotEmpty()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = c.raised,
                    border = BorderStroke(1.dp, c.line),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier.padding(10.dp),
                    ) {
                        Text("Converging Angles", style = MaterialTheme.typography.labelLarge, color = c.nebula)
                        analysis.similarPairs.forEach { p ->
                            Text(
                                text = "• ${p.leftTitle} ↔ ${p.rightTitle}",
                                style = MaterialTheme.typography.labelSmall,
                                color = c.secondary,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}
