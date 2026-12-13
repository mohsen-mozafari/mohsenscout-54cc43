package com.example.mohsenscout.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.model.ChannelFormatFilter
import com.example.mohsenscout.model.ChannelSortMode
import com.example.mohsenscout.model.ChannelTimeframeFilter
import com.example.mohsenscout.model.ScoreBand
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.model.VideoStat
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.CosmicBackdrop
import com.example.mohsenscout.ui.components.EmptyStateCard
import com.example.mohsenscout.ui.components.FilterToggleButton
import com.example.mohsenscout.ui.components.ScoutSearchBar
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.viewmodel.ToolsViewModel
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChannelAnalyzerScreen(
    toolsViewModel: ToolsViewModel,
    onBack: () -> Unit,
    onPlayVideo: (Video, List<Video>) -> Unit,
) {
    val c = ScoutTheme.colors
    val state by toolsViewModel.channelState.collectAsState()
    val activeFilterCount = state.activeFilterCount()
    var showAllVideos by remember(state.analysis?.channelId, state.formatFilter, state.timeframeFilter) {
        mutableStateOf(false)
    }

    Box(modifier = Modifier.fillMaxSize()) {
        CosmicBackdrop()
        Scaffold(
            containerColor = Color.Transparent,
            topBar = {
                TopAppBar(
                    title = {
                        Text(
                            text = "Channel Analyzer",
                            style = MaterialTheme.typography.titleLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    navigationIcon = {
                        IconButton(onClick = onBack, modifier = Modifier.testTag("channel_analyzer_back")) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back", tint = c.text)
                        }
                    },
                    actions = {
                        FilterToggleButton(
                            expanded = state.filtersExpanded,
                            activeCount = activeFilterCount,
                            onClick = toolsViewModel::toggleChannelFilters,
                            testTag = "channel_filter_toggle",
                            modifier = Modifier.padding(end = 8.dp),
                        )
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = c.panelFade,
                        titleContentColor = c.text,
                    ),
                )
            },
        ) { innerPadding ->
            Box(
                contentAlignment = Alignment.TopCenter,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
            ) {
                LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier
                        .widthIn(max = 840.dp)
                        .fillMaxSize(),
                ) {
                    item(key = "input") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            ScoutSearchBar(
                                value = state.input,
                                onValueChange = toolsViewModel::setChannelInput,
                                placeholder = "Enter @handle, /channel/UC..., /user/, or UC... ID",
                                testTag = "channel_input",
                                onSubmit = { toolsViewModel.analyzeChannel() },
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
                                            Text("Audit Filters & Baseline", style = MaterialTheme.typography.titleSmall, color = c.text)
                                            if (activeFilterCount > 0) {
                                                TextButton(
                                                    onClick = toolsViewModel::resetChannelFilters,
                                                    modifier = Modifier.testTag("channel_filters_reset"),
                                                ) {
                                                    Text("Reset", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                                }
                                            }
                                        }

                                        Text("Format (Separated Baseline)", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            ChannelFormatFilter.entries.forEach { fmt ->
                                                ChoiceChipPill(
                                                    label = fmt.label,
                                                    selected = state.formatFilter == fmt,
                                                    onClick = { toolsViewModel.setChannelFormat(fmt) },
                                                    testTag = "channel_format_${fmt.name.lowercase(Locale.US)}",
                                                )
                                            }
                                        }

                                        Text("Upload Timeframe", style = MaterialTheme.typography.labelLarge, color = c.amber)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            ChannelTimeframeFilter.entries.forEach { tf ->
                                                ChoiceChipPill(
                                                    label = tf.label,
                                                    selected = state.timeframeFilter == tf,
                                                    onClick = { toolsViewModel.setChannelTimeframe(tf) },
                                                    accentColor = c.amber,
                                                    testTag = "channel_tf_${tf.name.lowercase(Locale.US)}",
                                                )
                                            }
                                        }

                                        Text("Sort By", style = MaterialTheme.typography.labelLarge, color = c.nebula)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            ChannelSortMode.entries.forEach { sort ->
                                                ChoiceChipPill(
                                                    label = sort.label,
                                                    selected = state.sortMode == sort,
                                                    onClick = { toolsViewModel.setChannelSort(sort) },
                                                    accentColor = c.nebula,
                                                    testTag = "channel_sort_${sort.name.lowercase(Locale.US)}",
                                                )
                                            }
                                        }
                                    }
                                }
                            }

                            Button(
                                onClick = { toolsViewModel.analyzeChannel() },
                                enabled = !state.loading,
                                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp)
                                    .testTag("channel_analyze_button"),
                            ) {
                                if (state.loading) {
                                    CircularProgressIndicator(strokeWidth = 2.dp, color = c.onAccent, modifier = Modifier.size(18.dp))
                                    Spacer(modifier = Modifier.size(8.dp))
                                    Text(state.progress.ifBlank { "Analyzing..." })
                                } else {
                                    Text("Analyze Last 200 Uploads")
                                }
                            }
                            if (state.error.isNotBlank()) {
                                StatusBanner(message = state.error, tone = BannerTone.ERROR)
                            }
                        }
                    }

                    val analysis = state.analysis
                    if (analysis == null && !state.loading) {
                        item(key = "empty") {
                            EmptyStateCard(
                                title = "Deep Channel Intelligence",
                                subtitle = "Audits up to 200 recent uploads: view skew, Shorts vs Long format baselines, best publish UTC hours, winning title words, and outlier hits.",
                            )
                        }
                    } else if (analysis != null) {
                        val ch = analysis.dataset.channel
                        val sum = analysis.dataset.summary
                        item(key = "summary") {
                            Surface(
                                shape = RoundedCornerShape(20.dp),
                                color = c.panel,
                                border = BorderStroke(1.dp, c.accentBorder),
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
                                        Text(
                                            text = ch.title,
                                            style = MaterialTheme.typography.titleLarge,
                                            color = c.text,
                                            modifier = Modifier.weight(1f),
                                        )
                                        Text(
                                            text = state.sortMode.label,
                                            style = MaterialTheme.typography.labelMedium,
                                            color = c.nebula,
                                        )
                                    }
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                                    ) {
                                        if (ch.subscriberCountAvailable) {
                                            BadgePill("${OpenOutlierScorer.compactCount(ch.subscriberCount.toDouble())} subs", c.accent, c.accentSoft, c.accentBorder)
                                        }
                                        val countLabel = if (analysis.filteredVideoCount != sum.videoCount) {
                                            "${analysis.filteredVideoCount}/${sum.videoCount} matching"
                                        } else {
                                            "${sum.videoCount} uploads sampled"
                                        }
                                        BadgePill(countLabel, c.blue, c.blueSoft, c.blueBorder)
                                        BadgePill(
                                            "Baseline ${OpenOutlierScorer.compactCount(analysis.activeBaselineMedian)}",
                                            c.live,
                                            c.liveSoft,
                                            c.liveBorder,
                                        )
                                        analysis.viewsSkew?.let {
                                            BadgePill(String.format(Locale.US, "Skew %.1fx", it), c.amber, c.amberSoft, c.amberBorder)
                                        }
                                        analysis.consistencyCV?.let {
                                            BadgePill(String.format(Locale.US, "CV %.2f", it), c.secondary, c.surfaceSoft, c.line)
                                        }
                                        analysis.uploadsPerMonth?.let {
                                            BadgePill(String.format(Locale.US, "%.1f/mo", it), c.nebula, c.nebulaSoft, c.nebulaBorder)
                                        }
                                    }

                                    Text(
                                        text = "Shorts (${analysis.durationSplit.shortsCount}, med ${OpenOutlierScorer.compactCount(analysis.durationSplit.shortsMedianViews)}) · Long-form (${analysis.durationSplit.longCount}, med ${OpenOutlierScorer.compactCount(analysis.durationSplit.longMedianViews)})",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = c.secondary,
                                    )

                                    if (sum.bestDayOfWeek != null && sum.bestHourUtc != null) {
                                        Text(
                                            text = "Overall Peak Window: ${sum.bestDayOfWeek} ${String.format(Locale.US, "%02d:00", sum.bestHourUtc)} UTC",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = c.live,
                                        )
                                    }

                                    if (analysis.winningTitleWords.isNotEmpty()) {
                                        Text(
                                            text = "Winning Title Words: " + analysis.winningTitleWords.take(10).joinToString(" · ") { "${it.word} (${it.count})" },
                                            style = MaterialTheme.typography.bodySmall,
                                            color = c.accent,
                                        )
                                    }
                                    if (analysis.topTags.isNotEmpty()) {
                                        Text(
                                            text = "Top Tags: " + analysis.topTags.take(8).joinToString(", ") { it.tag },
                                            style = MaterialTheme.typography.labelSmall,
                                            color = c.quiet,
                                        )
                                    }
                                }
                            }
                        }

                        if (analysis.distribution.isNotEmpty()) {
                            item(key = "distribution") {
                                val maxBucket = analysis.distribution.maxOfOrNull { it.count }?.coerceAtLeast(1) ?: 1
                                Surface(
                                    shape = RoundedCornerShape(18.dp),
                                    color = c.panel,
                                    border = BorderStroke(1.dp, c.line),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.padding(14.dp),
                                    ) {
                                        Text("Views Distribution", style = MaterialTheme.typography.titleMedium, color = c.text)
                                        analysis.distribution.forEach { b ->
                                            val frac = b.count.toFloat() / maxBucket.toFloat()
                                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                                Row(
                                                    horizontalArrangement = Arrangement.SpaceBetween,
                                                    modifier = Modifier.fillMaxWidth(),
                                                ) {
                                                    Text(b.label, style = MaterialTheme.typography.labelSmall, color = c.secondary)
                                                    Text("${b.count}", style = MaterialTheme.typography.labelSmall, color = c.accent)
                                                }
                                                Box(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .height(7.dp)
                                                        .clip(RoundedCornerShape(999.dp))
                                                        .background(c.raised),
                                                ) {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxWidth(frac.coerceIn(0.03f, 1f))
                                                            .height(7.dp)
                                                            .clip(RoundedCornerShape(999.dp))
                                                            .background(c.accent),
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        if (analysis.bestTimes.isNotEmpty()) {
                            item(key = "best_times") {
                                Surface(
                                    shape = RoundedCornerShape(18.dp),
                                    color = c.panel,
                                    border = BorderStroke(1.dp, c.line),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.padding(14.dp),
                                    ) {
                                        Text("Best Publish Windows (UTC)", style = MaterialTheme.typography.titleMedium, color = c.text)
                                        analysis.bestTimes.forEach { slot ->
                                            Text(
                                                text = "• ${slot.day} ${String.format(Locale.US, "%02d:00", slot.hourUtc)} UTC — ${OpenOutlierScorer.compactCount(slot.averageViews)} avg views (${slot.uploadCount} uploads)",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = c.secondary,
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        if (analysis.relatedTitlePairs.isNotEmpty()) {
                            item(key = "related_titles") {
                                Surface(
                                    shape = RoundedCornerShape(18.dp),
                                    color = c.panel,
                                    border = BorderStroke(1.dp, c.nebulaBorder),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.padding(14.dp),
                                    ) {
                                        Text("Winning Title Angles", style = MaterialTheme.typography.titleMedium, color = c.nebula)
                                        analysis.relatedTitlePairs.take(4).forEach { p ->
                                            Text(
                                                text = "• ${p.firstTitle} ↔ ${p.secondTitle}",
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

                        if (analysis.candidates.isEmpty()) {
                            item(key = "filtered_empty") {
                                EmptyStateCard(
                                    title = "No matching channel videos",
                                    subtitle = "No sampled uploads matched the active Format or Timeframe filters.",
                                    actionLabel = if (activeFilterCount > 0) "Reset Filters" else null,
                                    onAction = if (activeFilterCount > 0) toolsViewModel::resetChannelFilters else null,
                                )
                            }
                        } else {
                            val playerQueue = analysis.candidates.map { ranked ->
                                val r = ranked.row
                                Video(
                                    id = r.videoId,
                                    title = r.title,
                                    description = r.description,
                                    channel = ch.title,
                                    channelId = ch.id,
                                    date = r.publishedAt,
                                    image = r.thumbnail,
                                    durationSeconds = r.durationSeconds.takeIf { it > 0 },
                                    isHd = r.definition == "hd",
                                    hasCaptions = r.caption,
                                    stats = listOf(
                                        VideoStat("views", r.viewCount.toString()),
                                        VideoStat("likes", r.likeCount.toString()),
                                        VideoStat("comments", r.commentCount.toString()),
                                    ),
                                )
                            }

                            val visibleCandidates = if (showAllVideos) analysis.candidates else analysis.candidates.take(40)
                            items(visibleCandidates, key = { it.row.videoId }) { ranked ->
                                val r = ranked.row
                                val videoObj = playerQueue.first { it.id == r.videoId }
                                val baselineTag = when (ranked.contentType) {
                                    "short" -> "Shorts med"
                                    "long" -> "Long med"
                                    else -> "channel med"
                                }
                                Surface(
                                    onClick = { onPlayVideo(videoObj, playerQueue) },
                                    shape = RoundedCornerShape(16.dp),
                                    color = c.panel,
                                    border = BorderStroke(
                                        1.dp,
                                        when (ranked.band) {
                                            ScoreBand.FIRE -> c.amberBorder
                                            ScoreBand.HOT -> c.accentBorder
                                            else -> c.line
                                        },
                                    ),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.padding(12.dp),
                                    ) {
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            ranked.band?.let { b ->
                                                val col = when (b) {
                                                    ScoreBand.FIRE -> c.amber
                                                    ScoreBand.HOT -> c.accent
                                                    ScoreBand.WARM -> c.live
                                                }
                                                BadgePill("${b.label} ${String.format(Locale.US, "%.1f", ranked.momentumScore ?: 0.0)}", col, c.raised, col.copy(alpha = 0.5f))
                                            }
                                            if (ranked.contentType != "unknown") {
                                                BadgePill(
                                                    label = if (ranked.contentType == "short") "Short" else "Long",
                                                    tint = c.nebula,
                                                    background = c.nebulaSoft,
                                                    border = c.nebulaBorder,
                                                )
                                            }
                                            BadgePill("${OpenOutlierScorer.compactCount(r.viewCount.toDouble())} views", c.secondary, c.surfaceSoft, c.line)
                                            BadgePill("${OpenOutlierScorer.compactCount(r.viewsPerDay)}/day", c.live, c.liveSoft, c.liveBorder)
                                        }
                                        Text(
                                            text = r.title,
                                            style = MaterialTheme.typography.titleSmall,
                                            color = c.text,
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = "${r.publishedDateFallback()} · ${String.format(Locale.US, "%.1fx %s", r.outlierScore, baselineTag)}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = c.quiet,
                                        )
                                    }
                                }
                            }

                            if (analysis.candidates.size > 40) {
                                item(key = "show_all_videos") {
                                    OutlinedButton(
                                        onClick = { showAllVideos = !showAllVideos },
                                        border = BorderStroke(1.dp, c.accentBorder),
                                        shape = RoundedCornerShape(14.dp),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(48.dp)
                                            .testTag("channel_show_all_button"),
                                    ) {
                                        Text(
                                            text = if (showAllVideos) "Show Top 40" else "Show All ${analysis.candidates.size} Videos",
                                            color = c.accent,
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
}

private fun com.example.mohsenscout.model.VideoRow.publishedDateFallback(): String =
    publishedAt.take(10)
