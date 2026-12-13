package com.example.mohsenscout.ui.screens

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.data.notifications.DailyBriefingWorker
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.ThemeMode
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.viewmodel.LibraryViewModel
import com.example.mohsenscout.viewmodel.NewsViewModel
import com.example.mohsenscout.viewmodel.YouTubeViewModel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

@Composable
fun LibraryScreen(
    libraryViewModel: LibraryViewModel,
    newsViewModel: NewsViewModel,
    youTubeViewModel: YouTubeViewModel,
    onOpenApiKeyDialog: () -> Unit,
    onOpenStory: (Story) -> Unit,
    onOpenVideo: (Video) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = ScoutTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val json = remember { Json { ignoreUnknownKeys = true } }

    val themeMode by libraryViewModel.themeMode.collectAsState()
    val translationMode by libraryViewModel.translationMode.collectAsState()
    val disabledSources by libraryViewModel.disabledSources.collectAsState()
    val apiKey by libraryViewModel.apiKey.collectAsState()
    val quota by libraryViewModel.quotaTracker.collectAsState()
    val briefingEnabled by libraryViewModel.briefingEnabled.collectAsState()
    val briefingTime by libraryViewModel.briefingTime.collectAsState()
    val savedStories by libraryViewModel.savedStories.collectAsState()
    val savedVideos by libraryViewModel.savedVideos.collectAsState()
    val projects by libraryViewModel.projects.collectAsState()
    val annotations by libraryViewModel.annotations.collectAsState()
    val watchlist by libraryViewModel.watchlist.collectAsState()
    val glossary by libraryViewModel.glossary.collectAsState()
    val customSources by libraryViewModel.customSources.collectAsState()
    val history by libraryViewModel.history.collectAsState()
    val diagnostics by libraryViewModel.diagnostics.collectAsState()
    val modelStatus by libraryViewModel.modelStatus.collectAsState()
    val modelProblem by libraryViewModel.modelProblem.collectAsState()
    val status by libraryViewModel.status.collectAsState()

    val spaceState by newsViewModel.spaceState.collectAsState()
    val ytNewsState by newsViewModel.youtubeNewsState.collectAsState()
    val ytSearchState by youTubeViewModel.searchState.collectAsState()

    var newProjectName by remember { mutableStateOf("") }
    var newProjectDesc by remember { mutableStateOf("") }
    var copiedNotice by remember { mutableStateOf("") }

    var pendingBriefing by remember { mutableStateOf<Pair<Int, Int>?>(null) }
    val notificationLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            val slot = pendingBriefing ?: briefingTime
            libraryViewModel.setDailyBriefing(true, slot.first, slot.second)
        }
        pendingBriefing = null
    }

    fun handleBriefingChange(enabled: Boolean, hour: Int, minute: Int) {
        if (enabled && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !DailyBriefingWorker.hasNotificationPermission(context)
        ) {
            pendingBriefing = hour to minute
            notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            libraryViewModel.setDailyBriefing(enabled, hour, minute)
        }
    }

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
            item(key = "lib_header") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            Text("Research Library", style = MaterialTheme.typography.headlineSmall, color = c.text)
                            Text(
                                "${savedStories.size} stories · ${savedVideos.size} videos · ${projects.size} projects",
                                style = MaterialTheme.typography.labelMedium,
                                color = c.quiet,
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            ThemeMode.entries.forEach { mode ->
                                ChoiceChipPill(
                                    label = if (mode == ThemeMode.COSMIC) "Cosmic" else "Obsidian",
                                    selected = themeMode == mode,
                                    onClick = { libraryViewModel.setThemeMode(mode) },
                                )
                            }
                        }
                    }

                    if (copiedNotice.isNotBlank()) {
                        StatusBanner(copiedNotice, BannerTone.SUCCESS)
                    }

                    // YouTube Data API v3 Key & Quota Card
                    Surface(
                        shape = RoundedCornerShape(20.dp),
                        color = c.panel,
                        border = BorderStroke(1.dp, if (apiKey.isBlank()) c.amberBorder else c.liveBorder),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.padding(14.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(Icons.Outlined.Key, contentDescription = null, tint = if (apiKey.isBlank()) c.amber else c.live)
                                    Column {
                                        Text("YouTube Data API v3 Key", style = MaterialTheme.typography.titleSmall, color = c.text)
                                        Text(
                                            if (apiKey.isBlank()) "Not configured — fallback mode active" else "Encrypted on-device (${apiKey.take(6)}••••)",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = if (apiKey.isBlank()) c.amber else c.live,
                                        )
                                    }
                                }
                                Button(
                                    onClick = onOpenApiKeyDialog,
                                    colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                                    shape = RoundedCornerShape(12.dp),
                                    modifier = Modifier.testTag("lib_open_api_key"),
                                ) {
                                    Text(if (apiKey.isBlank()) "Configure" else "Manage")
                                }
                            }

                            quota?.let { q ->
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        text = "Quota (${q.date} PT): ${q.used}/${PreferencesRepository.DAILY_YOUTUBE_QUOTA_LIMIT} units · ${q.searchCalls}/${PreferencesRepository.DAILY_YOUTUBE_SEARCH_LIMIT} searches",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = c.secondary,
                                        modifier = Modifier.weight(1f),
                                    )
                                    OutlinedButton(
                                        onClick = { libraryViewModel.resetQuotaCounter() },
                                        border = BorderStroke(1.dp, c.line),
                                    ) {
                                        Text("Reset", style = MaterialTheme.typography.labelSmall, color = c.quiet)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item(key = "projects_sec") {
                AccordionSection(
                    title = "Research Projects & Markdown Export",
                    subtitle = "${projects.size} active briefs",
                    testTag = "lib_projects_acc",
                    initiallyExpanded = projects.isNotEmpty(),
                ) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = newProjectName,
                            onValueChange = { newProjectName = it },
                            placeholder = { Text("Project title (e.g. Starship Ep 4)", style = MaterialTheme.typography.bodySmall) },
                            singleLine = true,
                            colors = scoutFieldColors(),
                            modifier = Modifier
                                .weight(1f)
                                .testTag("lib_new_project_input"),
                        )
                        Button(
                            onClick = {
                                if (newProjectName.isNotBlank()) {
                                    libraryViewModel.createProject(newProjectName, newProjectDesc)
                                    newProjectName = ""
                                    newProjectDesc = ""
                                }
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.height(48.dp),
                        ) {
                            Icon(Icons.Outlined.Add, contentDescription = "Create project")
                        }
                    }
                    projects.forEach { proj ->
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = c.raised,
                            border = BorderStroke(1.dp, c.line),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.padding(12.dp),
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(proj.name, style = MaterialTheme.typography.titleSmall, color = c.text)
                                    Text(
                                        "${proj.storyIds.size} stories · ${proj.videoIds.size} videos",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = c.quiet,
                                    )
                                }
                                IconButton(
                                    onClick = {
                                        val md = libraryViewModel.exportProjectMarkdown(
                                            project = proj,
                                            allSpaceStories = spaceState.snapshot?.stories.orEmpty(),
                                            allYtStories = ytNewsState.snapshot?.stories.orEmpty(),
                                            videoPool = ytSearchState.videos,
                                        )
                                        clipboard.setText(AnnotatedString(md))
                                        copiedNotice = "Copied Markdown brief for \"${proj.name}\"."
                                    },
                                ) {
                                    Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy Markdown", tint = c.accent)
                                }
                                IconButton(onClick = { libraryViewModel.deleteProject(proj.id) }) {
                                    Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete project", tint = c.danger)
                                }
                            }
                        }
                    }
                }
            }

            item(key = "bookmarks_sec") {
                AccordionSection(
                    title = "Bookmarks, Notes & History",
                    subtitle = "${savedStories.size + savedVideos.size} saved · ${annotations.size} notes · ${history.size} viewed",
                    testTag = "lib_bookmarks_acc",
                    initiallyExpanded = true,
                ) {
                    if (savedStories.isNotEmpty()) {
                        Text("Saved Stories (${savedStories.size})", style = MaterialTheme.typography.labelLarge, color = c.live)
                        savedStories.forEach { story ->
                            Surface(
                                onClick = { onOpenStory(story) },
                                shape = RoundedCornerShape(12.dp),
                                color = c.raised,
                                border = BorderStroke(1.dp, c.line),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(story.title, style = MaterialTheme.typography.bodySmall, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(story.source, style = MaterialTheme.typography.labelSmall, color = c.accent)
                                    }
                                    IconButton(onClick = { libraryViewModel.removeSavedStory(story) }) {
                                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove saved story", tint = c.danger, modifier = Modifier.size(18.dp))
                                    }
                                }
                            }
                        }
                    }

                    if (savedVideos.isNotEmpty()) {
                        Text("Saved Videos (${savedVideos.size})", style = MaterialTheme.typography.labelLarge, color = c.amber)
                        savedVideos.forEach { video ->
                            Surface(
                                onClick = { onOpenVideo(video) },
                                shape = RoundedCornerShape(12.dp),
                                color = c.raised,
                                border = BorderStroke(1.dp, c.line),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(video.title, style = MaterialTheme.typography.bodySmall, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(video.channel, style = MaterialTheme.typography.labelSmall, color = c.amber)
                                    }
                                    IconButton(onClick = { libraryViewModel.removeSavedVideo(video) }) {
                                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove saved video", tint = c.danger, modifier = Modifier.size(18.dp))
                                    }
                                }
                            }
                        }
                    }

                    if (annotations.isNotEmpty()) {
                        Text("Production Notes (${annotations.size})", style = MaterialTheme.typography.labelLarge, color = c.nebula)
                        annotations.values.take(10).forEach { ann ->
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
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        ann.tag?.let { BadgePill(it, c.nebula, c.nebulaSoft, c.nebulaBorder) }
                                        BadgePill(ann.key.substringBefore(':'), c.quiet, c.surfaceSoft, c.line)
                                    }
                                    if (ann.note.isNotBlank()) {
                                        Text(ann.note, style = MaterialTheme.typography.bodySmall, color = c.text, maxLines = 3)
                                    }
                                }
                            }
                        }
                    }

                    if (history.isNotEmpty()) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Recently Viewed (${history.size})", style = MaterialTheme.typography.labelLarge, color = c.blue)
                            OutlinedButton(onClick = { libraryViewModel.clearUnpinnedHistory() }) {
                                Text("Clear Unpinned", style = MaterialTheme.typography.labelSmall)
                            }
                        }
                        history.take(15).forEach { item ->
                            Surface(
                                onClick = {
                                    if (item.kind == "story") {
                                        runCatching { json.decodeFromString<Story>(item.payloadJson) }.getOrNull()?.let(onOpenStory)
                                    } else {
                                        runCatching { json.decodeFromString<Video>(item.payloadJson) }.getOrNull()?.let(onOpenVideo)
                                    }
                                },
                                shape = RoundedCornerShape(12.dp),
                                color = c.raised,
                                border = BorderStroke(1.dp, if (item.pinned) c.amberBorder else c.line),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(item.title, style = MaterialTheme.typography.bodySmall, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(item.subtitle, style = MaterialTheme.typography.labelSmall, color = c.quiet)
                                    }
                                    IconButton(onClick = { libraryViewModel.togglePinHistory(item) }) {
                                        Icon(
                                            imageVector = Icons.Outlined.PushPin,
                                            contentDescription = if (item.pinned) "Unpin" else "Pin",
                                            tint = if (item.pinned) c.amber else c.quiet,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item(key = "watchlist_glossary_sec") {
                WatchlistGlossarySection(
                    watchlist = watchlist,
                    glossary = glossary,
                    onAddWatchlist = libraryViewModel::addWatchlistTerm,
                    onRemoveWatchlist = libraryViewModel::removeWatchlistTerm,
                    onAddGlossary = libraryViewModel::addGlossaryEntry,
                    onRemoveGlossary = libraryViewModel::removeGlossaryEntry,
                )
            }

            item(key = "sources_sec") {
                SourcesManagerSection(
                    disabledSources = disabledSources,
                    customSources = customSources,
                    sourceError = status.sourceError,
                    onToggleSource = libraryViewModel::toggleSourceEnabled,
                    onAddCustomSource = libraryViewModel::addCustomSource,
                    onRemoveCustomSource = libraryViewModel::removeCustomSource,
                )
            }

            item(key = "translation_sec") {
                TranslationAndRemindersSection(
                    translationMode = translationMode,
                    modelStatus = modelStatus,
                    modelProblem = modelProblem,
                    briefingEnabled = briefingEnabled,
                    briefingTime = briefingTime,
                    onSelectTranslationMode = libraryViewModel::setTranslationMode,
                    onDownloadPack = { libraryViewModel.downloadOrRepairTranslationPack(repair = false) },
                    onRepairPack = { libraryViewModel.downloadOrRepairTranslationPack(repair = true) },
                    onToggleBriefing = ::handleBriefingChange,
                )
            }

            item(key = "storage_sec") {
                StorageAndDiagnosticsSection(
                    storageStats = status.storageStats,
                    offlinePackRunning = status.offlinePackRunning,
                    offlinePackProgress = status.offlinePackProgress,
                    diagnostics = diagnostics,
                    onDownloadSpacePack = { libraryViewModel.downloadOfflineReadingPack(Desk.SPACE) },
                    onDownloadYouTubePack = { libraryViewModel.downloadOfflineReadingPack(Desk.YOUTUBE) },
                    onPruneCaches = libraryViewModel::pruneUnprotectedCaches,
                    onCopyDiagnostics = {
                        scope.launch {
                            clipboard.setText(AnnotatedString(libraryViewModel.getDiagnosticsText()))
                            copiedNotice = "Copied diagnostics log to clipboard."
                        }
                    },
                    onClearDiagnostics = libraryViewModel::clearDiagnostics,
                )
            }

            item(key = "bottom_pad") { Spacer(modifier = Modifier.height(16.dp)) }
        }
    }
}
