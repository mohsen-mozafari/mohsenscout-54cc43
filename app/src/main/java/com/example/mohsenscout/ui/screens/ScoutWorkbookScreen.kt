package com.example.mohsenscout.ui.screens

import android.content.Intent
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
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Share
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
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
fun ScoutWorkbookScreen(
    toolsViewModel: ToolsViewModel,
    onBack: () -> Unit,
    onPlayVideo: (Video, List<Video>) -> Unit,
) {
    val c = ScoutTheme.colors
    val context = LocalContext.current
    val state by toolsViewModel.workbookState.collectAsState()
    val activeFilterCount = state.activeFilterCount()

    fun launchIntentSafe(intent: Intent) {
        runCatching { context.startActivity(Intent.createChooser(intent, "Scout Workbook (.xlsx)")) }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        CosmicBackdrop()
        Scaffold(
            containerColor = Color.Transparent,
            topBar = {
                TopAppBar(
                    title = {
                        Text(
                            text = "Scout Workbook",
                            style = MaterialTheme.typography.titleLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    navigationIcon = {
                        IconButton(onClick = onBack, modifier = Modifier.testTag("scout_workbook_back")) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back", tint = c.text)
                        }
                    },
                    actions = {
                        FilterToggleButton(
                            expanded = state.filtersExpanded,
                            activeCount = activeFilterCount,
                            onClick = toolsViewModel::toggleWorkbookFilters,
                            testTag = "scout_filter_toggle",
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
                    item(key = "scout_form") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            ScoutSearchBar(
                                value = state.topic,
                                onValueChange = toolsViewModel::setTopic,
                                placeholder = "Topic or niche to export to Excel...",
                                testTag = "scout_topic_input",
                                onSubmit = { toolsViewModel.runScoutWorkbook() },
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
                                            Text("Workbook Parameters", style = MaterialTheme.typography.titleSmall, color = c.text)
                                            if (activeFilterCount > 0) {
                                                TextButton(
                                                    onClick = toolsViewModel::resetWorkbookFilters,
                                                    modifier = Modifier.testTag("scout_filters_reset"),
                                                ) {
                                                    Text("Reset", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                                }
                                            }
                                        }

                                        Text("Timeframe", style = MaterialTheme.typography.labelLarge, color = c.amber)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            listOf(
                                                "hour" to "1h",
                                                "today" to "Today",
                                                "week" to "Week",
                                                "month" to "Month",
                                                "year" to "Year",
                                                "any" to "Any",
                                            ).forEach { (k, lbl) ->
                                                ChoiceChipPill(
                                                    label = lbl,
                                                    selected = state.since == k,
                                                    onClick = { toolsViewModel.setSince(k) },
                                                    accentColor = c.amber,
                                                    testTag = "scout_since_$k",
                                                )
                                            }
                                        }

                                        Text("Length Filter", style = MaterialTheme.typography.labelLarge, color = c.accent)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            listOf(
                                                "any" to "All Lengths",
                                                "short" to "Shorts ≤3m",
                                                "medium" to "4–20m",
                                                "long" to "20m+",
                                            ).forEach { (k, lbl) ->
                                                ChoiceChipPill(
                                                    label = lbl,
                                                    selected = state.length == k,
                                                    onClick = { toolsViewModel.setLength(k) },
                                                    testTag = "scout_length_$k",
                                                )
                                            }
                                        }

                                        Text("Sort By", style = MaterialTheme.typography.labelLarge, color = c.live)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            listOf(
                                                "breakout" to "Breakout",
                                                "momentum" to "Momentum",
                                                "views" to "Views",
                                                "engagement" to "Engagement",
                                                "recent" to "Recent",
                                            ).forEach { (k, lbl) ->
                                                ChoiceChipPill(
                                                    label = lbl,
                                                    selected = state.sort == k,
                                                    onClick = { toolsViewModel.setSort(k) },
                                                    accentColor = c.live,
                                                    testTag = "scout_sort_$k",
                                                )
                                            }
                                        }

                                        Text("Sample Size", style = MaterialTheme.typography.labelLarge, color = c.blue)
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                                        ) {
                                            listOf(10, 20, 35, 50).forEach { count ->
                                                ChoiceChipPill(
                                                    label = "$count videos",
                                                    selected = state.maxResults == count,
                                                    onClick = { toolsViewModel.setMaxResults(count) },
                                                    accentColor = c.blue,
                                                    testTag = "scout_size_$count",
                                                )
                                            }
                                        }
                                    }
                                }
                            }

                            Button(
                                onClick = { toolsViewModel.runScoutWorkbook() },
                                enabled = !state.running,
                                colors = ButtonDefaults.buttonColors(containerColor = c.live, contentColor = c.onAccent),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(48.dp)
                                    .testTag("scout_run_button"),
                            ) {
                                if (state.running) {
                                    CircularProgressIndicator(strokeWidth = 2.dp, color = c.onAccent, modifier = Modifier.size(18.dp))
                                    Spacer(modifier = Modifier.size(8.dp))
                                    Text(state.progress.ifBlank { "Generating Excel..." })
                                } else {
                                    Text("Generate Scout Excel Workbook")
                                }
                            }

                            if (state.error.isNotBlank()) {
                                StatusBanner(message = state.error, tone = BannerTone.ERROR)
                            }
                        }
                    }

                    val res = state.result
                    if (res != null) {
                        item(key = "scout_result_summary") {
                            val topMetricPill = when (res.sort) {
                                "momentum" -> String.format(
                                    Locale.US,
                                    "Top Momentum %.1f",
                                    res.videos.maxOfOrNull { it.momentumScore } ?: 0.0,
                                )
                                "engagement" -> String.format(
                                    Locale.US,
                                    "Top Eng %.2f%%",
                                    res.videos.maxOfOrNull { it.engagementRatePct } ?: 0.0,
                                )
                                "views" -> "Top ${OpenOutlierScorer.compactCount((res.videos.maxOfOrNull { it.views } ?: 0L).toDouble())} views"
                                "recent" -> "Latest ${res.videos.firstOrNull()?.publishedDate.orEmpty()}"
                                else -> String.format(Locale.US, "Top %.1fx breakout", res.topBreakout)
                            }
                            Surface(
                                shape = RoundedCornerShape(20.dp),
                                color = c.panel,
                                border = BorderStroke(1.dp, c.liveBorder),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    verticalArrangement = Arrangement.spacedBy(10.dp),
                                    modifier = Modifier.padding(14.dp),
                                ) {
                                    Text(res.excelFilename, style = MaterialTheme.typography.titleMedium, color = c.live)
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                                    ) {
                                        BadgePill("${res.videoCount} videos", c.accent, c.accentSoft, c.accentBorder)
                                        BadgePill("${res.channelCount} channels", c.blue, c.blueSoft, c.blueBorder)
                                        BadgePill("${res.breakoutCount} breakouts", c.amber, c.amberSoft, c.amberBorder)
                                        BadgePill(topMetricPill, c.live, c.liveSoft, c.liveBorder)
                                    }
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Button(
                                            onClick = { launchIntentSafe(toolsViewModel.buildOpenReportIntent(res.excelPath)) },
                                            colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                                            shape = RoundedCornerShape(12.dp),
                                            modifier = Modifier
                                                .weight(1f)
                                                .testTag("scout_open_xlsx"),
                                        ) {
                                            Icon(Icons.Outlined.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                                            Spacer(modifier = Modifier.size(6.dp))
                                            Text("Open .xlsx")
                                        }
                                        OutlinedButton(
                                            onClick = { launchIntentSafe(toolsViewModel.buildShareReportIntent(res.excelPath, res.topic)) },
                                            border = BorderStroke(1.dp, c.lineStrong),
                                            shape = RoundedCornerShape(12.dp),
                                            modifier = Modifier
                                                .weight(1f)
                                                .testTag("scout_share_xlsx"),
                                        ) {
                                            Icon(Icons.Outlined.Share, contentDescription = null, tint = c.text, modifier = Modifier.size(16.dp))
                                            Spacer(modifier = Modifier.size(6.dp))
                                            Text("Share", color = c.text)
                                        }
                                    }
                                }
                            }
                        }

                        val queue = res.videos.map { row ->
                            Video(
                                id = row.videoId,
                                title = row.title,
                                description = row.descriptionSnippet,
                                channel = row.channelTitle,
                                channelId = row.channelId,
                                date = row.publishedAt,
                                image = row.thumbnailUrl,
                                duration = row.durationFormatted,
                                durationSeconds = row.durationSec.takeIf { it > 0 },
                                isHd = row.definition == "HD",
                                hasCaptions = row.caption,
                                stats = listOf(
                                    VideoStat("views", row.views.toString()),
                                    VideoStat("likes", row.likes.toString()),
                                    VideoStat("comments", row.comments.toString()),
                                ),
                            )
                        }

                        items(res.videos, key = { it.videoId }) { row ->
                            val videoObj = queue.first { it.id == row.videoId }
                            val primaryRankPill = when (res.sort) {
                                "momentum" -> "#${row.rank} · Momentum ${String.format(Locale.US, "%.1f", row.momentumScore)}"
                                "engagement" -> "#${row.rank} · Eng ${String.format(Locale.US, "%.2f%%", row.engagementRatePct)}"
                                "views" -> "#${row.rank} · ${row.viewsFormatted} views"
                                "recent" -> "#${row.rank} · ${row.publishedDate}"
                                else -> "#${row.rank} · ${row.band} ${String.format(Locale.US, "%.1f", row.breakoutScore)}"
                            }
                            Surface(
                                onClick = { onPlayVideo(videoObj, queue) },
                                shape = RoundedCornerShape(16.dp),
                                color = c.panel,
                                border = BorderStroke(1.dp, if (row.breakoutScore >= 10.0) c.amberBorder else c.line),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.padding(12.dp),
                                ) {
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                                    ) {
                                        BadgePill(primaryRankPill, c.amber, c.amberSoft, c.amberBorder)
                                        BadgePill(row.contentFormat, c.nebula, c.nebulaSoft, c.nebulaBorder)
                                        BadgePill("${row.viewsFormatted} views", c.secondary, c.surfaceSoft, c.line)
                                        BadgePill("${row.viewsPerDayFormatted}/day", c.live, c.liveSoft, c.liveBorder)
                                    }
                                    Text(
                                        text = row.title,
                                        style = MaterialTheme.typography.titleSmall,
                                        color = c.text,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text = "${row.channelTitle} (${row.subscribersFormatted} subs) · ${String.format(Locale.US, "%.1fx", row.channelOutlierRatio)} baseline",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = c.quiet,
                                    )
                                }
                            }
                        }
                    } else if (!state.running) {
                        item(key = "scout_empty") {
                            EmptyStateCard(
                                title = "3-Sheet Excel Workbook Generator",
                                subtitle = "Produces native .xlsx workbooks (Videos, Channels, and Summary tabs) with breakout & momentum scoring directly on device.",
                            )
                        }
                    }

                    if (state.reports.isNotEmpty()) {
                        item(key = "saved_reports_header") {
                            Text("Saved .xlsx Reports (${state.reports.size})", style = MaterialTheme.typography.titleMedium, color = c.text)
                        }
                        items(state.reports, key = { it.path }) { rep ->
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = c.panel,
                                border = BorderStroke(1.dp, c.line),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(rep.name, style = MaterialTheme.typography.labelLarge, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("${rep.sizeBytes / 1024} KB", style = MaterialTheme.typography.labelSmall, color = c.quiet)
                                    }
                                    IconButton(onClick = { launchIntentSafe(toolsViewModel.buildOpenReportIntent(rep.path)) }) {
                                        Icon(Icons.Outlined.OpenInNew, contentDescription = "Open report", tint = c.accent)
                                    }
                                    IconButton(onClick = { launchIntentSafe(toolsViewModel.buildShareReportIntent(rep.path, rep.name)) }) {
                                        Icon(Icons.Outlined.Share, contentDescription = "Share report", tint = c.secondary)
                                    }
                                    IconButton(onClick = { toolsViewModel.deleteReport(rep.path) }) {
                                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete report", tint = c.danger)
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
