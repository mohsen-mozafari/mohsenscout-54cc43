package com.example.mohsenscout.ui.modals

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.translation.ScoutTranslator
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.components.StoryPhoto
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.ui.theme.VazirmatnFont
import com.example.mohsenscout.viewmodel.LibraryViewModel
import com.example.mohsenscout.viewmodel.NewsViewModel

@Composable
fun ArticleReaderSheet(
    newsViewModel: NewsViewModel,
    libraryViewModel: LibraryViewModel,
    onOpenPhoto: (String, String?) -> Unit,
) {
    val c = ScoutTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val reader by newsViewModel.readerState.collectAsState()
    val story = reader.story ?: return

    val savedIds by newsViewModel.savedStoryIds.collectAsState()
    val projects by libraryViewModel.projects.collectAsState()
    val annotations by libraryViewModel.annotations.collectAsState()
    val isSaved = story.id in savedIds
    val existingAnn = annotations["story:${story.id}"]

    var showProjectPicker by remember { mutableStateOf(false) }
    var showAnnotationEditor by remember { mutableStateOf(false) }
    var copiedBanner by remember { mutableStateOf(false) }

    val photos = remember(story) { (listOfNotNull(story.image) + story.images).distinct() }
    val displayTitle = reader.article?.title?.takeIf { it.isNotBlank() } ?: story.title
    val paragraphs = remember(reader.article, story) {
        reader.article?.paragraphs?.takeIf { it.isNotEmpty() }
            ?: story.body.split(Regex("\\n{2,}")).map { it.trim() }.filter { it.isNotEmpty() }
                .ifEmpty { listOfNotNull(story.summary.takeIf { it.isNotBlank() }) }
    }

    Dialog(
        onDismissRequest = { newsViewModel.closeReader() },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(c.bg)
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            // Top bar
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(c.panel)
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            ) {
                IconButton(
                    onClick = { newsViewModel.closeReader() },
                    modifier = Modifier.testTag("reader_close"),
                ) {
                    Icon(Icons.Outlined.Close, contentDescription = "Close reader", tint = c.text)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(story.source, style = MaterialTheme.typography.titleSmall, color = c.accent, maxLines = 1)
                    Text(FeedParserCore.relativeTime(story.date), style = MaterialTheme.typography.labelSmall, color = c.quiet)
                }
                IconButton(onClick = { newsViewModel.refreshReaderArticle() }) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Reload full article", tint = c.secondary)
                }
                IconButton(onClick = { newsViewModel.toggleSaveStory(story) }) {
                    Icon(
                        if (isSaved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                        contentDescription = "Save bookmark",
                        tint = if (isSaved) c.live else c.secondary,
                    )
                }
                IconButton(
                    onClick = {
                        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(story.url))
                        runCatching { context.startActivity(intent) }
                    },
                ) {
                    Icon(Icons.Outlined.OpenInBrowser, contentDescription = "Open in browser", tint = c.blue)
                }
            }

            if (reader.loadingArticle) {
                LinearProgressIndicator(color = c.accent, trackColor = c.raised, modifier = Modifier.fillMaxWidth())
            }

            Column(
                verticalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
            ) {
                // Action strip
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    Surface(
                        onClick = { newsViewModel.toggleReaderBilingual() },
                        shape = RoundedCornerShape(999.dp),
                        color = if (reader.bilingual) c.nebulaSoft else c.panel,
                        border = BorderStroke(1.dp, if (reader.bilingual) c.nebulaBorder else c.line),
                        modifier = Modifier.testTag("reader_translate_btn"),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            if (reader.translating) {
                                CircularProgressIndicator(strokeWidth = 2.dp, color = c.nebula, modifier = Modifier.size(14.dp))
                            } else {
                                Icon(Icons.Outlined.Translate, contentDescription = null, tint = c.nebula, modifier = Modifier.size(15.dp))
                            }
                            Text(if (reader.bilingual) "Bilingual On" else "Translate FA", style = MaterialTheme.typography.labelMedium, color = c.nebula)
                        }
                    }

                    Surface(
                        onClick = { showProjectPicker = true },
                        shape = RoundedCornerShape(999.dp),
                        color = c.panel,
                        border = BorderStroke(1.dp, c.line),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            Icon(Icons.Outlined.CreateNewFolder, contentDescription = null, tint = c.accent, modifier = Modifier.size(15.dp))
                            Text("Project", style = MaterialTheme.typography.labelMedium, color = c.text)
                        }
                    }

                    Surface(
                        onClick = { showAnnotationEditor = true },
                        shape = RoundedCornerShape(999.dp),
                        color = if (existingAnn != null) c.amberSoft else c.panel,
                        border = BorderStroke(1.dp, if (existingAnn != null) c.amberBorder else c.line),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            Icon(Icons.Outlined.EditNote, contentDescription = null, tint = c.amber, modifier = Modifier.size(16.dp))
                            Text(existingAnn?.tag ?: "Note", style = MaterialTheme.typography.labelMedium, color = c.amber)
                        }
                    }

                    Surface(
                        onClick = {
                            clipboard.setText(AnnotatedString(newsViewModel.storyBriefText(story)))
                            copiedBanner = true
                        },
                        shape = RoundedCornerShape(999.dp),
                        color = c.panel,
                        border = BorderStroke(1.dp, c.line),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            Icon(Icons.Outlined.ContentCopy, contentDescription = null, tint = c.secondary, modifier = Modifier.size(15.dp))
                            Text("Copy Brief", style = MaterialTheme.typography.labelMedium, color = c.secondary)
                        }
                    }

                    Surface(
                        onClick = {
                            val send = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_SUBJECT, story.title)
                                putExtra(Intent.EXTRA_TEXT, newsViewModel.storyBriefText(story))
                            }
                            runCatching { context.startActivity(Intent.createChooser(send, "Share Story")) }
                        },
                        shape = RoundedCornerShape(999.dp),
                        color = c.panel,
                        border = BorderStroke(1.dp, c.line),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            Icon(Icons.Outlined.Share, contentDescription = null, tint = c.secondary, modifier = Modifier.size(15.dp))
                            Text("Share", style = MaterialTheme.typography.labelMedium, color = c.secondary)
                        }
                    }
                }

                if (copiedBanner) {
                    StatusBanner("Copied story brief to clipboard.", BannerTone.SUCCESS)
                }
                if (reader.translateError.isNotBlank()) {
                    StatusBanner(reader.translateError, BannerTone.ERROR)
                }
                if (reader.articleError.isNotBlank()) {
                    StatusBanner(reader.articleError, BannerTone.WARNING)
                }

                if (photos.isNotEmpty()) {
                    StoryPhoto(
                        uris = photos,
                        articleUrl = story.url,
                        contentDescription = displayTitle,
                        onClick = { photos.firstOrNull()?.let { onOpenPhoto(it, displayTitle) } },
                    )
                }

                Text(displayTitle, style = MaterialTheme.typography.headlineSmall, color = c.text)

                if (reader.bilingual && reader.translatedArticle != null) {
                    val tr = reader.translatedArticle!!
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = c.nebulaSoft,
                        border = BorderStroke(1.dp, c.nebulaBorder),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                            Text(
                                text = ScoutTranslator.asPersianLine(tr.title),
                                style = TextStyle(
                                    fontFamily = VazirmatnFont,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 18.sp,
                                    lineHeight = 27.sp,
                                    color = c.faTitle,
                                ),
                                modifier = Modifier.padding(12.dp),
                            )
                        }
                    }
                }

                if (existingAnn != null && existingAnn.note.isNotBlank()) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = c.amberSoft,
                        border = BorderStroke(1.dp, c.amberBorder),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            existingAnn.tag?.let { BadgePill(it, c.amber, c.panel, c.amberBorder) }
                            Text(existingAnn.note, style = MaterialTheme.typography.bodySmall, color = c.text)
                        }
                    }
                }

                val faParagraphs = if (reader.bilingual) reader.translatedArticle?.paragraphs.orEmpty() else emptyList()
                paragraphs.forEachIndexed { idx, para ->
                    Text(
                        text = para,
                        style = MaterialTheme.typography.bodyLarge,
                        color = c.secondary,
                    )
                    val faPara = faParagraphs.getOrNull(idx)
                    if (!faPara.isNullOrBlank()) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = c.nebulaSoft.copy(alpha = 0.7f),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                                Text(
                                    text = ScoutTranslator.asPersianLine(faPara),
                                    style = TextStyle(
                                        fontFamily = VazirmatnFont,
                                        fontSize = 15.sp,
                                        lineHeight = 24.sp,
                                        color = c.faText,
                                    ),
                                    modifier = Modifier.padding(10.dp),
                                )
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(24.dp))
            }
        }
    }

    if (showProjectPicker) {
        ProjectPickerDialog(
            itemKind = "story",
            itemId = story.id,
            projects = projects,
            onToggleProject = { pid -> libraryViewModel.toggleItemInProject(pid, "story", story.id) },
            onCreateProject = { name -> libraryViewModel.createProject(name, "") },
            onDismiss = { showProjectPicker = false },
        )
    }

    if (showAnnotationEditor) {
        AnnotationEditorDialog(
            existing = existingAnn,
            onSave = { tag, note, quotes -> libraryViewModel.saveAnnotation("story:${story.id}", tag, note, quotes) },
            onDismiss = { showAnnotationEditor = false },
        )
    }
}
