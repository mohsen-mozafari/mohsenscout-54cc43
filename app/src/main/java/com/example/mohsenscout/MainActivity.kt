package com.example.mohsenscout

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Bookmarks
import androidx.compose.material.icons.outlined.PlayCircleOutline
import androidx.compose.material.icons.outlined.Radar
import androidx.compose.material.icons.outlined.RocketLaunch
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.ui.components.CosmicBackdrop
import com.example.mohsenscout.ui.modals.ApiKeyDialog
import com.example.mohsenscout.ui.modals.ArticleReaderSheet
import com.example.mohsenscout.ui.modals.StoryPhotoViewer
import com.example.mohsenscout.ui.modals.VideoPlayerScreen
import com.example.mohsenscout.ui.screens.ChannelAnalyzerScreen
import com.example.mohsenscout.ui.screens.LibraryScreen
import com.example.mohsenscout.ui.screens.NewsDeskScreen
import com.example.mohsenscout.ui.screens.RadarScreen
import com.example.mohsenscout.ui.screens.ScoutWorkbookScreen
import com.example.mohsenscout.ui.screens.YouTubeSearchScreen
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.viewmodel.LibraryViewModel
import com.example.mohsenscout.viewmodel.NewsViewModel
import com.example.mohsenscout.viewmodel.ToolsViewModel
import com.example.mohsenscout.viewmodel.YouTubeViewModel
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

@Serializable
object MainTabsRoute

@Serializable
object ChannelAnalyzerRoute

@Serializable
object ScoutWorkbookRoute

private data class ScoutTab(
    val title: String,
    val icon: ImageVector,
    val tag: String,
)

private val SCOUT_TABS = listOf(
    ScoutTab("Space", Icons.Outlined.RocketLaunch, "tab_space"),
    ScoutTab("YT News", Icons.Outlined.AutoAwesome, "tab_yt_news"),
    ScoutTab("Radar", Icons.Outlined.Radar, "tab_radar"),
    ScoutTab("YouTube", Icons.Outlined.PlayCircleOutline, "tab_youtube"),
    ScoutTab("Library", Icons.Outlined.Bookmarks, "tab_library"),
)

class MainActivity : ComponentActivity() {
    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val widthSizeClass = calculateWindowSizeClass(this).widthSizeClass
            MohsenScoutApp(isCompact = widthSizeClass == WindowWidthSizeClass.Compact)
        }
    }
}

@Composable
fun MohsenScoutApp(isCompact: Boolean) {
    val newsViewModel: NewsViewModel = viewModel()
    val youTubeViewModel: YouTubeViewModel = viewModel()
    val toolsViewModel: ToolsViewModel = viewModel()
    val libraryViewModel: LibraryViewModel = viewModel()

    val themeMode by libraryViewModel.themeMode.collectAsState()
    val readerState by newsViewModel.readerState.collectAsState()
    val activeVideo by youTubeViewModel.activeVideo.collectAsState()
    val activeQueue by youTubeViewModel.activeQueue.collectAsState()
    val apiKey by libraryViewModel.apiKey.collectAsState()
    val libStatus by libraryViewModel.status.collectAsState()

    var photoPreview by remember { mutableStateOf<Pair<String, String?>?>(null) }
    var showApiKeyDialog by remember { mutableStateOf(false) }

    val navController = rememberNavController()
    val pagerState = rememberPagerState(initialPage = 0, pageCount = { SCOUT_TABS.size })
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    ScoutTheme(mode = themeMode) {
        val c = ScoutTheme.colors

        NavHost(
            navController = navController,
            startDestination = MainTabsRoute,
        ) {
            composable<MainTabsRoute> {
                Box(modifier = Modifier.fillMaxSize()) {
                    CosmicBackdrop()
                    Scaffold(
                        containerColor = Color.Transparent,
                        contentWindowInsets = WindowInsets(0, 0, 0, 0),
                        bottomBar = {
                            if (isCompact) {
                                NavigationBar(
                                    containerColor = c.glass,
                                    contentColor = c.text,
                                    modifier = Modifier.navigationBarsPadding(),
                                ) {
                                    SCOUT_TABS.forEachIndexed { idx, tab ->
                                        NavigationBarItem(
                                            selected = pagerState.currentPage == idx,
                                            onClick = { scope.launch { pagerState.animateScrollToPage(idx) } },
                                            icon = { Icon(tab.icon, contentDescription = tab.title) },
                                            label = { Text(tab.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                            colors = NavigationBarItemDefaults.colors(
                                                selectedIconColor = c.accent,
                                                selectedTextColor = c.accent,
                                                indicatorColor = c.accentSoft,
                                                unselectedIconColor = c.quiet,
                                                unselectedTextColor = c.quiet,
                                            ),
                                            modifier = Modifier.testTag(tab.tag),
                                        )
                                    }
                                }
                            }
                        },
                    ) { innerPadding ->
                        Row(
                            modifier = Modifier
                                .fillMaxSize()
                                .statusBarsPadding()
                                .padding(innerPadding),
                        ) {
                            if (!isCompact) {
                                NavigationRail(
                                    containerColor = c.glass,
                                    contentColor = c.text,
                                ) {
                                    SCOUT_TABS.forEachIndexed { idx, tab ->
                                        NavigationRailItem(
                                            selected = pagerState.currentPage == idx,
                                            onClick = { scope.launch { pagerState.animateScrollToPage(idx) } },
                                            icon = { Icon(tab.icon, contentDescription = tab.title) },
                                            label = { Text(tab.title) },
                                            colors = NavigationRailItemDefaults.colors(
                                                selectedIconColor = c.accent,
                                                selectedTextColor = c.accent,
                                                indicatorColor = c.accentSoft,
                                                unselectedIconColor = c.quiet,
                                                unselectedTextColor = c.quiet,
                                            ),
                                            modifier = Modifier.testTag(tab.tag),
                                        )
                                    }
                                }
                            }

                            HorizontalPager(
                                state = pagerState,
                                beyondViewportPageCount = 1,
                                modifier = Modifier.fillMaxSize(),
                            ) { page ->
                                when (page) {
                                    0 -> NewsDeskScreen(
                                        desk = Desk.SPACE,
                                        newsViewModel = newsViewModel,
                                        onShareStory = { story, brief ->
                                            val send = Intent(Intent.ACTION_SEND).apply {
                                                type = "text/plain"
                                                putExtra(Intent.EXTRA_SUBJECT, story.title)
                                                putExtra(Intent.EXTRA_TEXT, brief)
                                            }
                                            runCatching { context.startActivity(Intent.createChooser(send, "Share Story")) }
                                        },
                                        onOpenPhoto = { url, caption -> photoPreview = url to caption },
                                    )
                                    1 -> NewsDeskScreen(
                                        desk = Desk.YOUTUBE,
                                        newsViewModel = newsViewModel,
                                        onShareStory = { story, brief ->
                                            val send = Intent(Intent.ACTION_SEND).apply {
                                                type = "text/plain"
                                                putExtra(Intent.EXTRA_SUBJECT, story.title)
                                                putExtra(Intent.EXTRA_TEXT, brief)
                                            }
                                            runCatching { context.startActivity(Intent.createChooser(send, "Share Story")) }
                                        },
                                        onOpenPhoto = { url, caption -> photoPreview = url to caption },
                                    )
                                    2 -> RadarScreen(
                                        youTubeViewModel = youTubeViewModel,
                                        onOpenLibrary = { scope.launch { pagerState.animateScrollToPage(4) } },
                                    )
                                    3 -> YouTubeSearchScreen(
                                        youTubeViewModel = youTubeViewModel,
                                        onOpenChannelAnalyzer = { navController.navigate(ChannelAnalyzerRoute) },
                                        onOpenScoutWorkbook = { navController.navigate(ScoutWorkbookRoute) },
                                        onOpenLibrary = { scope.launch { pagerState.animateScrollToPage(4) } },
                                    )
                                    4 -> LibraryScreen(
                                        libraryViewModel = libraryViewModel,
                                        newsViewModel = newsViewModel,
                                        youTubeViewModel = youTubeViewModel,
                                        onOpenApiKeyDialog = { showApiKeyDialog = true },
                                        onOpenStory = { story -> newsViewModel.openStoryReader(story) },
                                        onOpenVideo = { video -> youTubeViewModel.openVideo(video, listOf(video)) },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            composable<ChannelAnalyzerRoute> {
                ChannelAnalyzerScreen(
                    toolsViewModel = toolsViewModel,
                    onBack = { navController.popBackStack() },
                    onPlayVideo = { video, queue -> youTubeViewModel.openVideo(video, queue) },
                )
            }

            composable<ScoutWorkbookRoute> {
                ScoutWorkbookScreen(
                    toolsViewModel = toolsViewModel,
                    onBack = { navController.popBackStack() },
                    onPlayVideo = { video, queue -> youTubeViewModel.openVideo(video, queue) },
                )
            }
        }

        // Global overlays
        if (readerState.story != null) {
            ArticleReaderSheet(
                newsViewModel = newsViewModel,
                libraryViewModel = libraryViewModel,
                onOpenPhoto = { url, caption -> photoPreview = url to caption },
            )
        }

        activeVideo?.let { vid ->
            VideoPlayerScreen(
                video = vid,
                queue = activeQueue,
                youTubeViewModel = youTubeViewModel,
                libraryViewModel = libraryViewModel,
                onOpenPhoto = { url, caption -> photoPreview = url to caption },
                onClose = { youTubeViewModel.closeVideo() },
            )
        }

        photoPreview?.let { (url, cap) ->
            StoryPhotoViewer(
                imageUrl = url,
                caption = cap,
                onDismiss = { photoPreview = null },
            )
        }

        if (showApiKeyDialog) {
            ApiKeyDialog(
                currentKey = apiKey,
                testing = libStatus.keyTesting,
                message = libStatus.keyMessage,
                error = libStatus.keyError,
                onTestAndSave = libraryViewModel::testAndSaveApiKey,
                onClear = { libraryViewModel.saveApiKey("") },
                onDismiss = { showApiKeyDialog = false },
            )
        }
    }
}
