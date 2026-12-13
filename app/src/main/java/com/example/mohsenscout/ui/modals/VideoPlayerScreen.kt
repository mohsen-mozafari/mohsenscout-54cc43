package com.example.mohsenscout.ui.modals

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.ActivityInfo
import android.net.Uri
import android.view.Window
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ClosedCaption
import androidx.compose.material.icons.outlined.ClosedCaptionOff
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.FitScreen
import androidx.compose.material.icons.outlined.Forward10
import androidx.compose.material.icons.outlined.Fullscreen
import androidx.compose.material.icons.outlined.FullscreenExit
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Login
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Replay10
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.example.mohsenscout.data.local.ResearchRepository
import com.example.mohsenscout.data.translation.ScoutTranslator
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.screens.scoutFieldColors
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.ui.theme.VazirmatnFont
import com.example.mohsenscout.viewmodel.LibraryViewModel
import com.example.mohsenscout.viewmodel.YouTubeViewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private enum class PlayerTab(val label: String) { OVERVIEW("Overview"), NOTES("Timestamps"), UPNEXT("Up Next") }
private val SPEED_STEPS = listOf(1f, 1.25f, 1.5f, 2f, 0.75f)
private val QUALITY_LABELS = mapOf(
    "auto" to "Auto", "default" to "Auto", "highres" to "4K+", "hd2160" to "2160p",
    "hd1440" to "1440p", "hd1080" to "1080p", "hd720" to "720p", "large" to "480p",
    "medium" to "360p", "small" to "240p", "tiny" to "144p",
)

@Composable
fun VideoPlayerScreen(
    video: Video,
    queue: List<Video>,
    youTubeViewModel: YouTubeViewModel,
    libraryViewModel: LibraryViewModel,
    onOpenPhoto: (String, String?) -> Unit,
    onClose: () -> Unit,
) {
    val c = ScoutTheme.colors
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val view = LocalView.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()

    val savedVideoIds by youTubeViewModel.savedVideoIds.collectAsState()
    val videoTranslations by youTubeViewModel.videoTranslations.collectAsState()
    val timestampMap by libraryViewModel.timestampNotes.collectAsState()
    val projects by libraryViewModel.projects.collectAsState()
    val annotations by libraryViewModel.annotations.collectAsState()

    val isSaved = video.id in savedVideoIds
    val notes = timestampMap[video.id].orEmpty()
    val existingAnn = annotations["video:${video.id}"]

    var reloadNonce by remember(video.id) { mutableIntStateOf(0) }
    var resumeTime by remember(video.id) { mutableIntStateOf(0) }
    val controller = remember(video.id, reloadNonce) { CinemaPlayerController() }

    var loading by remember(video.id) { mutableStateOf(true) }
    var isPlaying by remember(video.id) { mutableStateOf(true) }
    var captionsOn by remember(video.id) { mutableStateOf(false) }
    var captionsToast by remember { mutableStateOf(false) }
    var speed by remember(video.id) { mutableFloatStateOf(1f) }
    var availableQualities by remember(video.id) { mutableStateOf(listOf("hd1080", "hd720", "large", "medium", "small")) }
    var selectedQuality by remember(video.id) { mutableStateOf("auto") }
    var showQualityStrip by remember { mutableStateOf(false) }
    var fitMode by remember(video.id) { mutableStateOf("contain") }
    var fullscreen by remember { mutableStateOf(false) }
    var fsHudVisible by remember { mutableStateOf(false) }
    var isVertical by remember(video.id) { mutableStateOf(false) }
    var playerError by remember(video.id) { mutableStateOf(false) }
    var signInRequired by remember(video.id) { mutableStateOf(false) }
    var showAuthDialog by remember { mutableStateOf(false) }
    var currentTime by remember(video.id) { mutableIntStateOf(0) }
    var durationSec by remember(video.id) { mutableIntStateOf(0) }

    var activeTab by remember { mutableStateOf(PlayerTab.OVERVIEW) }
    var expandedDesc by remember { mutableStateOf(false) }
    var noteInput by remember { mutableStateOf("") }
    var manualTimeInput by remember { mutableStateOf("") }
    var bilingual by remember { mutableStateOf(false) }
    var translating by remember { mutableStateOf(false) }
    var translateError by remember { mutableStateOf("") }
    var showProjectPicker by remember { mutableStateOf(false) }
    var showAnnotationEditor by remember { mutableStateOf(false) }
    var copiedNotice by remember { mutableStateOf("") }

    // Immersive mode & orientation management
    LaunchedEffect(fullscreen, isVertical) {
        val window: Window? = activity?.window
        if (fullscreen) {
            activity?.requestedOrientation = if (isVertical) {
                ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            } else {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            }
            window?.let { w ->
                WindowCompat.getInsetsController(w, view).apply {
                    systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsetsCompat.Type.systemBars())
                }
            }
        } else {
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            window?.let { w ->
                WindowCompat.getInsetsController(w, view).show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            activity?.window?.let { w ->
                WindowCompat.getInsetsController(w, view).show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    LaunchedEffect(fsHudVisible, fullscreen) {
        if (fullscreen && fsHudVisible) {
            delay(3600)
            fsHudVisible = false
            showQualityStrip = false
        }
    }

    LaunchedEffect(captionsToast) {
        if (captionsToast) {
            delay(2200)
            captionsToast = false
        }
    }

    BackHandler {
        when {
            showAuthDialog -> showAuthDialog = false
            showProjectPicker -> showProjectPicker = false
            showAnnotationEditor -> showAnnotationEditor = false
            showQualityStrip -> showQualityStrip = false
            fullscreen -> fullscreen = false
            else -> onClose()
        }
    }

    val currentIndex = queue.indexOfFirst { it.id == video.id }
    val nextVideo = if (currentIndex in 0 until queue.lastIndex) queue[currentIndex + 1] else null
    val upNext = remember(queue, video.id) { queue.filter { it.id != video.id }.take(12) }
    val thumbUrl = video.image ?: "https://i.ytimg.com/vi/${video.id}/hqdefault.jpg"
    val watchUrl = "https://www.youtube.com/watch?v=${video.id}"

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(c.bg)
            .let { if (fullscreen) it else it.statusBarsPadding().navigationBarsPadding() },
    ) {
        val stageHeight = if (fullscreen) maxHeight
        else if (isVertical) minOf(maxHeight * 0.54f, maxWidth * 1.15f)
        else minOf(maxWidth * 9f / 16f, maxHeight * 0.40f)

        Column(modifier = Modifier.fillMaxSize()) {
            if (!fullscreen) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(c.panel)
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(
                        text = video.channel,
                        style = MaterialTheme.typography.titleSmall,
                        color = c.accent,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    BadgePill(
                        label = ResearchRepository.formatTimestamp(currentTime) +
                            if (durationSec > 0) " / ${ResearchRepository.formatTimestamp(durationSec)}" else "",
                        tint = c.accent,
                        background = c.accentSoft,
                        border = c.accentBorder,
                    )
                    IconButton(
                        onClick = onClose,
                        modifier = Modifier.testTag("player_close_btn"),
                    ) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close video player", tint = c.text)
                    }
                }
            }

            // Video Stage
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(stageHeight)
                    .background(c.bg),
            ) {
                key(video.id, reloadNonce) {
                    YouTubeCinemaWebView(
                        videoId = video.id,
                        initialTime = resumeTime,
                        controller = controller,
                        onReady = { loading = false; playerError = false },
                        onError = { loading = false; playerError = true },
                        onSignInRequired = { loading = false; signInRequired = true },
                        onTimeUpdate = { sec -> loading = false; currentTime = sec },
                        onDurationChange = { dur -> durationSec = dur },
                        onPlaybackChange = { playing -> loading = false; isPlaying = playing },
                        onEnded = {
                            isPlaying = false
                            if (nextVideo != null) {
                                fullscreen = false
                                youTubeViewModel.openVideo(nextVideo, queue)
                            }
                        },
                        onCaptionsChange = { captionsOn = it },
                        onCaptionsUnavailable = { captionsToast = true },
                        onSpeedChange = { speed = it },
                        onQualitiesChange = { avail, _ -> if (avail.isNotEmpty()) availableQualities = avail },
                        onDimensions = { w, h -> if (w > 0 && h > 0) isVertical = h > w * 1.05f },
                        onRequestFullscreenToggle = { fullscreen = !fullscreen; fsHudVisible = true },
                        onUserActivity = { if (fullscreen) fsHudVisible = true },
                        modifier = Modifier.fillMaxSize(),
                    )
                }

                if (loading) {
                    Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                        CircularProgressIndicator(color = c.accent)
                    }
                }

                if (captionsToast) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = c.panelFade,
                        border = BorderStroke(1.dp, c.lineStrong),
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(bottom = 14.dp),
                    ) {
                        Text(
                            "No captions available for this video",
                            style = MaterialTheme.typography.labelMedium,
                            color = c.text,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                }

                if (fullscreen && fsHudVisible) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .statusBarsPadding()
                            .padding(12.dp),
                    ) {
                        Surface(
                            onClick = {
                                fitMode = if (fitMode == "contain") "cover" else "contain"
                                controller.setFitMode(fitMode)
                            },
                            shape = RoundedCornerShape(999.dp),
                            color = c.panelFade,
                            border = BorderStroke(1.dp, c.lineStrong),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                            ) {
                                Icon(Icons.Outlined.FitScreen, contentDescription = "Toggle Fill/Fit", tint = c.text, modifier = Modifier.size(16.dp))
                                Text(if (fitMode == "contain") "Fill" else "Fit", style = MaterialTheme.typography.labelMedium, color = c.text)
                            }
                        }
                        Surface(
                            onClick = { fullscreen = false },
                            shape = RoundedCornerShape(999.dp),
                            color = c.panelFade,
                            border = BorderStroke(1.dp, c.accentBorder),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                            ) {
                                Icon(Icons.Outlined.FullscreenExit, contentDescription = "Exit fullscreen", tint = c.accent, modifier = Modifier.size(16.dp))
                                Text("Exit", style = MaterialTheme.typography.labelMedium, color = c.accent)
                            }
                        }
                    }
                }
            }

            if (!fullscreen) {
                // Transport Bar
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(c.panel)
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        IconButton(onClick = { controller.seekBy(-10) }) {
                            Icon(Icons.Outlined.Replay10, contentDescription = "Rewind 10s", tint = c.text)
                        }
                        Surface(
                            onClick = {
                                isPlaying = !isPlaying
                                controller.togglePlay()
                            },
                            shape = CircleShape,
                            color = c.accent,
                            modifier = Modifier.size(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    if (isPlaying) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                                    contentDescription = if (isPlaying) "Pause" else "Play",
                                    tint = c.onAccent,
                                )
                            }
                        }
                        IconButton(onClick = { controller.seekBy(10) }) {
                            Icon(Icons.Outlined.Forward10, contentDescription = "Forward 10s", tint = c.text)
                        }
                    }

                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        IconButton(onClick = { controller.toggleCaptions() }) {
                            Icon(
                                if (captionsOn) Icons.Outlined.ClosedCaption else Icons.Outlined.ClosedCaptionOff,
                                contentDescription = "Captions",
                                tint = if (captionsOn) c.accent else c.secondary,
                            )
                        }
                        Surface(
                            onClick = {
                                val next = SPEED_STEPS[(SPEED_STEPS.indexOf(speed) + 1) % SPEED_STEPS.size]
                                speed = next
                                controller.setSpeed(next)
                            },
                            shape = RoundedCornerShape(10.dp),
                            color = c.raised,
                            border = BorderStroke(1.dp, if (speed != 1f) c.accentBorder else c.line),
                        ) {
                            Text(
                                text = "${speed}x",
                                style = MaterialTheme.typography.labelMedium,
                                color = if (speed != 1f) c.accent else c.secondary,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                            )
                        }
                        Surface(
                            onClick = { showQualityStrip = !showQualityStrip },
                            shape = RoundedCornerShape(10.dp),
                            color = c.raised,
                            border = BorderStroke(1.dp, if (showQualityStrip) c.accentBorder else c.line),
                        ) {
                            Text(
                                text = QUALITY_LABELS[selectedQuality] ?: selectedQuality,
                                style = MaterialTheme.typography.labelMedium,
                                color = c.secondary,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                            )
                        }
                        IconButton(onClick = { fullscreen = true; fsHudVisible = true }) {
                            Icon(Icons.Outlined.Fullscreen, contentDescription = "Fullscreen", tint = c.text)
                        }
                    }
                }

                if (showQualityStrip) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(c.panel)
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        (listOf("auto") + availableQualities).distinct().forEach { q ->
                            ChoiceChipPill(
                                label = QUALITY_LABELS[q] ?: q,
                                selected = selectedQuality == q,
                                onClick = {
                                    selectedQuality = q
                                    controller.setQuality(q)
                                    showQualityStrip = false
                                },
                            )
                        }
                    }
                }

                // Body Scroll
                Column(
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(14.dp),
                ) {
                    if (signInRequired) {
                        StatusBanner(
                            message = "YouTube asked to verify your session for this video.",
                            tone = BannerTone.WARNING,
                            actionLabel = "Sign In",
                            onAction = { showAuthDialog = true },
                        )
                    }
                    if (playerError) {
                        StatusBanner(
                            message = "Embedded player hit a loading error.",
                            tone = BannerTone.ERROR,
                            actionLabel = "Retry",
                            onAction = {
                                playerError = false
                                loading = true
                                resumeTime = currentTime
                                reloadNonce++
                            },
                        )
                    }
                    if (copiedNotice.isNotBlank()) {
                        StatusBanner(copiedNotice, BannerTone.SUCCESS)
                    }

                    // Tabs row
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PlayerTab.entries.forEach { tab ->
                            val label = if (tab == PlayerTab.NOTES && notes.isNotEmpty()) "Timestamps (${notes.size})" else tab.label
                            ChoiceChipPill(
                                label = label,
                                selected = activeTab == tab,
                                onClick = { activeTab = tab },
                            )
                        }
                    }

                    when (activeTab) {
                        PlayerTab.OVERVIEW -> {
                            Text(video.title, style = MaterialTheme.typography.titleLarge, color = c.text)
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.horizontalScroll(rememberScrollState()),
                            ) {
                                Surface(
                                    onClick = {
                                        if (bilingual) {
                                            bilingual = false
                                        } else if (videoTranslations[video.id] != null) {
                                            bilingual = true
                                        } else {
                                            scope.launch {
                                                translating = true
                                                translateError = ""
                                                runCatching { youTubeViewModel.translateVideo(video) }
                                                    .onSuccess { bilingual = true }
                                                    .onFailure { translateError = it.message ?: "Translation failed." }
                                                translating = false
                                            }
                                        }
                                    },
                                    shape = RoundedCornerShape(999.dp),
                                    color = if (bilingual) c.nebulaSoft else c.panel,
                                    border = BorderStroke(1.dp, if (bilingual) c.nebulaBorder else c.line),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                    ) {
                                        if (translating) {
                                            CircularProgressIndicator(strokeWidth = 2.dp, color = c.nebula, modifier = Modifier.size(14.dp))
                                        } else {
                                            Icon(Icons.Outlined.Translate, contentDescription = null, tint = c.nebula, modifier = Modifier.size(15.dp))
                                        }
                                        Text(if (bilingual) "FA On" else "Translate FA", style = MaterialTheme.typography.labelMedium, color = c.nebula)
                                    }
                                }

                                IconButton(onClick = { youTubeViewModel.toggleSaveVideo(video) }) {
                                    Icon(
                                        if (isSaved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                                        contentDescription = "Save video",
                                        tint = if (isSaved) c.live else c.secondary,
                                    )
                                }
                                IconButton(onClick = { showProjectPicker = true }) {
                                    Icon(Icons.Outlined.CreateNewFolder, contentDescription = "Add to project", tint = c.accent)
                                }
                                IconButton(onClick = { showAnnotationEditor = true }) {
                                    Icon(Icons.Outlined.EditNote, contentDescription = "Add research note", tint = c.amber)
                                }
                                IconButton(onClick = { onOpenPhoto(thumbUrl, video.title) }) {
                                    Icon(Icons.Outlined.Image, contentDescription = "Inspect HD thumbnail", tint = c.blue)
                                }
                                IconButton(onClick = { showAuthDialog = true }) {
                                    Icon(Icons.Outlined.Login, contentDescription = "Sign in to YouTube", tint = c.secondary)
                                }
                                IconButton(onClick = { controller.openSettings() }) {
                                    Icon(Icons.Outlined.Settings, contentDescription = "YouTube Settings", tint = c.secondary)
                                }
                                IconButton(
                                    onClick = {
                                        clipboard.setText(AnnotatedString(watchUrl))
                                        copiedNotice = "Copied YouTube watch link."
                                    },
                                ) {
                                    Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy link", tint = c.secondary)
                                }
                                IconButton(
                                    onClick = {
                                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(watchUrl))) }
                                    },
                                ) {
                                    Icon(Icons.Outlined.OpenInNew, contentDescription = "Open in YouTube", tint = c.blue)
                                }
                                IconButton(
                                    onClick = {
                                        resumeTime = currentTime
                                        loading = true
                                        reloadNonce++
                                    },
                                ) {
                                    Icon(Icons.Outlined.Refresh, contentDescription = "Reload player", tint = c.secondary)
                                }
                            }

                            if (translateError.isNotBlank()) StatusBanner(translateError, BannerTone.ERROR)

                            val tr = videoTranslations[video.id]
                            if (bilingual && tr != null) {
                                Surface(
                                    shape = RoundedCornerShape(14.dp),
                                    color = c.nebulaSoft,
                                    border = BorderStroke(1.dp, c.nebulaBorder),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                                        Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(12.dp)) {
                                            Text(
                                                text = ScoutTranslator.asPersianLine(tr.title),
                                                style = TextStyle(fontFamily = VazirmatnFont, fontWeight = FontWeight.Bold, fontSize = 15.sp, lineHeight = 23.sp, color = c.faTitle),
                                            )
                                            if (tr.description.isNotBlank()) {
                                                Text(
                                                    text = ScoutTranslator.asPersianLine(tr.description),
                                                    style = TextStyle(fontFamily = VazirmatnFont, fontSize = 13.5.sp, lineHeight = 21.sp, color = c.faText),
                                                )
                                            }
                                        }
                                    }
                                }
                            }

                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                                video.statValue("views")?.let { BadgePill("${OpenOutlierScorer.compactCount(it.toDouble())} views", c.secondary, c.surfaceSoft, c.line) }
                                OpenOutlierScorer.computeViewVelocityPerDay(video)?.let { BadgePill(it.first, c.live, c.liveSoft, c.liveBorder) }
                                video.statValue("likes")?.let { BadgePill("${OpenOutlierScorer.compactCount(it.toDouble())} likes", c.blue, c.blueSoft, c.blueBorder) }
                            }

                            if (video.description.isNotBlank()) {
                                Surface(
                                    onClick = { expandedDesc = !expandedDesc },
                                    shape = RoundedCornerShape(14.dp),
                                    color = c.panel,
                                    border = BorderStroke(1.dp, c.line),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        text = video.description,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = c.secondary,
                                        maxLines = if (expandedDesc) Int.MAX_VALUE else 4,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(12.dp),
                                    )
                                }
                            }
                        }

                        PlayerTab.NOTES -> {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedTextField(
                                    value = manualTimeInput,
                                    onValueChange = { manualTimeInput = it },
                                    placeholder = { Text(ResearchRepository.formatTimestamp(currentTime), style = MaterialTheme.typography.bodySmall) },
                                    singleLine = true,
                                    colors = scoutFieldColors(),
                                    modifier = Modifier.weight(0.32f),
                                )
                                OutlinedTextField(
                                    value = noteInput,
                                    onValueChange = { noteInput = it },
                                    placeholder = { Text("Timestamp note...", style = MaterialTheme.typography.bodySmall) },
                                    singleLine = true,
                                    colors = scoutFieldColors(),
                                    modifier = Modifier.weight(0.68f),
                                )
                            }
                            Button(
                                onClick = {
                                    if (noteInput.isNotBlank()) {
                                        val sec = parseTimestamp(manualTimeInput) ?: currentTime
                                        libraryViewModel.addTimestampNote(video.id, sec, noteInput)
                                        noteInput = ""
                                        manualTimeInput = ""
                                    }
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = c.amber, contentColor = c.onAccent),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text("Add Timestamp Note")
                            }

                            notes.forEach { n ->
                                Surface(
                                    onClick = { controller.seekTo(n.seconds) },
                                    shape = RoundedCornerShape(12.dp),
                                    color = c.panel,
                                    border = BorderStroke(1.dp, c.line),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        modifier = Modifier.padding(10.dp),
                                    ) {
                                        BadgePill(ResearchRepository.formatTimestamp(n.seconds), c.accent, c.accentSoft, c.accentBorder)
                                        Text(n.text, style = MaterialTheme.typography.bodySmall, color = c.text, modifier = Modifier.weight(1f))
                                        IconButton(onClick = { libraryViewModel.deleteTimestampNote(n.id) }) {
                                            Icon(Icons.Outlined.DeleteOutline, contentDescription = "Delete timestamp", tint = c.danger, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            }
                        }

                        PlayerTab.UPNEXT -> {
                            if (upNext.isEmpty()) {
                                Text("No queued videos.", style = MaterialTheme.typography.bodySmall, color = c.quiet)
                            } else {
                                upNext.forEach { nextItem ->
                                    Surface(
                                        onClick = { youTubeViewModel.openVideo(nextItem, queue) },
                                        shape = RoundedCornerShape(14.dp),
                                        color = c.panel,
                                        border = BorderStroke(1.dp, c.line),
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(
                                            verticalArrangement = Arrangement.spacedBy(4.dp),
                                            modifier = Modifier.padding(12.dp),
                                        ) {
                                            Text(nextItem.title, style = MaterialTheme.typography.titleSmall, color = c.text, maxLines = 2)
                                            Text(
                                                "${nextItem.channel}${nextItem.duration?.let { " · $it" } ?: ""}",
                                                style = MaterialTheme.typography.labelSmall,
                                                color = c.accent,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))
                }
            }
        }
    }

    if (showAuthDialog) {
        YouTubeAuthDialog(
            onSignedIn = {
                signInRequired = false
                resumeTime = currentTime
                loading = true
                reloadNonce++
            },
            onDismiss = { showAuthDialog = false },
        )
    }

    if (showProjectPicker) {
        ProjectPickerDialog(
            itemKind = "video",
            itemId = video.id,
            projects = projects,
            onToggleProject = { pid -> libraryViewModel.toggleItemInProject(pid, "video", video.id) },
            onCreateProject = { name -> libraryViewModel.createProject(name, "") },
            onDismiss = { showProjectPicker = false },
        )
    }

    if (showAnnotationEditor) {
        AnnotationEditorDialog(
            existing = existingAnn,
            onSave = { tag, note, quotes -> libraryViewModel.saveAnnotation("video:${video.id}", tag, note, quotes) },
            onDismiss = { showAnnotationEditor = false },
        )
    }
}

private fun parseTimestamp(raw: String): Int? {
    val clean = raw.trim()
    if (clean.isEmpty()) return null
    val parts = clean.split(':').map { it.toIntOrNull() ?: return null }
    return when (parts.size) {
        1 -> parts[0]
        2 -> parts[0] * 60 + parts[1]
        3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
        else -> null
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
