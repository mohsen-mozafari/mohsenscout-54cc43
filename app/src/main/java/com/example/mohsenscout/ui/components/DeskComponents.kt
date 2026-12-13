package com.example.mohsenscout.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ClosedCaption
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.HighQuality
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Translate
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImagePainter
import coil.compose.SubcomposeAsyncImage
import coil.compose.SubcomposeAsyncImageContent
import coil.request.ImageRequest
import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.NetworkClient
import com.example.mohsenscout.data.PhotoQualityHelper
import com.example.mohsenscout.data.translation.ScoutTranslator
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.model.ScoreBand
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.TranslatedStory
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.ui.theme.ScoutTheme
import com.example.mohsenscout.ui.theme.VazirmatnFont

@Composable
fun ScoutSearchBar(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    testTag: String,
    modifier: Modifier = Modifier,
    onSubmit: (() -> Unit)? = null,
    trailingAction: (@Composable () -> Unit)? = null,
) {
    val c = ScoutTheme.colors
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        placeholder = {
            Text(
                text = placeholder,
                style = MaterialTheme.typography.bodyMedium,
                color = c.quiet,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        leadingIcon = {
            Icon(
                imageVector = Icons.Outlined.Search,
                contentDescription = "Search",
                tint = c.quiet,
                modifier = Modifier.size(19.dp),
            )
        },
        trailingIcon = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (value.isNotEmpty()) {
                    IconButton(
                        onClick = { onValueChange("") },
                        modifier = Modifier.testTag("${testTag}_clear"),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Close,
                            contentDescription = "Clear search",
                            tint = c.secondary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                if (trailingAction != null) {
                    trailingAction()
                }
            }
        },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { onSubmit?.invoke() }),
        shape = RoundedCornerShape(16.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = c.panel,
            unfocusedContainerColor = c.panel,
            focusedBorderColor = c.accentBorder,
            unfocusedBorderColor = c.line,
            focusedTextColor = c.text,
            unfocusedTextColor = c.text,
            cursorColor = c.accent,
        ),
        textStyle = MaterialTheme.typography.bodyMedium,
        modifier = modifier
            .fillMaxWidth()
            .testTag(testTag),
    )
}

@Composable
fun ChoiceChipPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    accentColor: Color? = null,
    testTag: String? = null,
) {
    val c = ScoutTheme.colors
    val activeTint = accentColor ?: c.accent
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(999.dp),
        color = if (selected) activeTint.copy(alpha = 0.16f) else c.panel,
        border = BorderStroke(
            width = 1.dp,
            color = if (selected) activeTint.copy(alpha = 0.55f) else c.line,
        ),
        modifier = modifier
            .defaultMinSize(minHeight = 40.dp)
            .let { if (testTag != null) it.testTag(testTag) else it },
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge,
                color = if (selected) activeTint else c.secondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
fun ChoicePillsRow(
    items: List<Pair<String, String>>,
    selectedKey: String?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    accentColor: Color? = null,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState()),
    ) {
        items.forEach { (key, label) ->
            ChoiceChipPill(
                label = label,
                selected = selectedKey == key,
                onClick = { onSelect(key) },
                accentColor = accentColor,
            )
        }
    }
}

@Composable
fun FilterToggleButton(
    expanded: Boolean,
    activeCount: Int,
    onClick: () -> Unit,
    testTag: String,
    modifier: Modifier = Modifier,
    label: String = "Filters",
) {
    val c = ScoutTheme.colors
    val highlighted = expanded || activeCount > 0
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(999.dp),
        color = if (highlighted) c.accentSoft else c.panel,
        border = BorderStroke(1.dp, if (highlighted) c.accentBorder else c.lineStrong),
        modifier = modifier
            .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
            .testTag(testTag),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Icon(
                imageVector = Icons.Outlined.Tune,
                contentDescription = if (expanded) "Hide filters" else "Show filters",
                tint = if (highlighted) c.accent else c.secondary,
                modifier = Modifier.size(18.dp),
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge,
                color = if (highlighted) c.accent else c.text,
                maxLines = 1,
                softWrap = false,
            )
            if (activeCount > 0) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .defaultMinSize(minWidth = 22.dp, minHeight = 22.dp)
                        .clip(CircleShape)
                        .background(c.accent)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                        .testTag("${testTag}_badge"),
                ) {
                    Text(
                        text = activeCount.toString(),
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = c.onAccent,
                        maxLines = 1,
                        softWrap = false,
                    )
                }
            }
        }
    }
}

enum class BannerTone { INFO, WARNING, ERROR, SUCCESS }

@Composable
fun StatusBanner(
    message: String,
    tone: BannerTone = BannerTone.INFO,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    if (message.isBlank()) return
    val c = ScoutTheme.colors
    val (bg, border, fg) = when (tone) {
        BannerTone.INFO -> Triple(c.blueSoft, c.blueBorder, c.blue)
        BannerTone.WARNING -> Triple(c.amberSoft, c.amberBorder, c.amber)
        BannerTone.ERROR -> Triple(c.dangerSoft, c.dangerBorder, c.danger)
        BannerTone.SUCCESS -> Triple(c.liveSoft, c.liveBorder, c.live)
    }
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
        ) {
            Icon(
                imageVector = if (tone == BannerTone.ERROR || tone == BannerTone.WARNING) {
                    Icons.Outlined.ErrorOutline
                } else {
                    Icons.Outlined.Info
                },
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(18.dp),
            )
            Text(
                text = message,
                style = MaterialTheme.typography.bodySmall,
                color = c.text,
                modifier = Modifier.weight(1f),
            )
            if (actionLabel != null && onAction != null) {
                Surface(
                    onClick = onAction,
                    shape = RoundedCornerShape(999.dp),
                    color = fg.copy(alpha = 0.2f),
                    border = BorderStroke(1.dp, fg.copy(alpha = 0.5f)),
                ) {
                    Text(
                        text = actionLabel,
                        style = MaterialTheme.typography.labelMedium,
                        color = fg,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun EmptyStateCard(
    title: String,
    subtitle: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val c = ScoutTheme.colors
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = c.panel,
        border = BorderStroke(1.dp, c.line),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.padding(24.dp),
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                color = c.text,
            )
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = c.quiet,
            )
            if (actionLabel != null && onAction != null) {
                Spacer(modifier = Modifier.height(4.dp))
                Button(
                    onClick = onAction,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = c.accent,
                        contentColor = c.onAccent,
                    ),
                    shape = RoundedCornerShape(14.dp),
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 10.dp),
                ) {
                    Text(text = actionLabel, style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

@Composable
fun StoryPhoto(
    uris: List<String>,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    articleUrl: String? = null,
    aspectRatio: Float = 16f / 9f,
    onClick: (() -> Unit)? = null,
) {
    val c = ScoutTheme.colors
    val context = LocalContext.current
    var recoveredUri by remember(uris, articleUrl) { mutableStateOf<String?>(null) }
    val baseCandidates = remember(uris, recoveredUri) {
        val merged = buildList {
            recoveredUri?.let { add(it) }
            addAll(uris)
        }.filter { it.isNotBlank() && !PhotoQualityHelper.isImageRecentlyFailed(it) }
        PhotoQualityHelper.cardPhotoCandidates(merged)
    }
    var candidateIdx by remember(baseCandidates) { mutableIntStateOf(0) }
    var exhausted by remember(baseCandidates) { mutableStateOf(baseCandidates.isEmpty()) }

    LaunchedEffect(exhausted, articleUrl) {
        if (exhausted && !articleUrl.isNullOrBlank() && recoveredUri == null) {
            val og = NetworkClient.recoverOpenGraphImage(articleUrl)
            if (!og.isNullOrBlank()) {
                recoveredUri = og
                candidateIdx = 0
                exhausted = false
            }
        }
    }

    val activeUrl = baseCandidates.getOrNull(candidateIdx)

    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .fillMaxWidth()
            .aspectRatio(aspectRatio)
            .clip(RoundedCornerShape(14.dp))
            .background(c.raised)
            .let { mod ->
                if (onClick != null && activeUrl != null && !exhausted) {
                    mod.clickable(onClick = onClick)
                } else mod
            },
    ) {
        if (activeUrl != null && !exhausted) {
            SubcomposeAsyncImage(
                model = ImageRequest.Builder(context)
                    .data(activeUrl)
                    .crossfade(true)
                    .build(),
                contentDescription = contentDescription,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            ) {
                val state = painter.state
                when (state) {
                    is AsyncImagePainter.State.Success -> {
                        val size = state.painter.intrinsicSize
                        val invalidReason = PhotoQualityHelper.validateLoadedPhoto(
                            activeUrl,
                            size.width.toInt(),
                            size.height.toInt(),
                        )
                        if (invalidReason != null) {
                            LaunchedEffect(activeUrl, invalidReason) {
                                PhotoQualityHelper.recordImageFailure(activeUrl, invalidReason)
                                if (candidateIdx + 1 < baseCandidates.size) {
                                    candidateIdx++
                                } else {
                                    exhausted = true
                                }
                            }
                        } else {
                            SubcomposeAsyncImageContent()
                        }
                    }
                    is AsyncImagePainter.State.Error -> {
                        LaunchedEffect(activeUrl) {
                            PhotoQualityHelper.recordImageFailure(activeUrl, "load_error")
                            if (candidateIdx + 1 < baseCandidates.size) {
                                candidateIdx++
                            } else {
                                exhausted = true
                            }
                        }
                    }
                    else -> {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(c.raised),
                        )
                    }
                }
            }
        } else {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(
                    imageVector = Icons.Outlined.Image,
                    contentDescription = null,
                    tint = c.quiet.copy(alpha = 0.55f),
                    modifier = Modifier.size(24.dp),
                )
            }
        }
    }
}

@Composable
fun BadgePill(
    label: String,
    tint: Color,
    background: Color,
    border: Color,
    modifier: Modifier = Modifier,
) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = background,
        border = BorderStroke(1.dp, border),
        modifier = modifier,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = tint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
        )
    }
}

@Composable
fun StoryCard(
    story: Story,
    saved: Boolean,
    bilingual: Boolean,
    translating: Boolean,
    translation: TranslatedStory?,
    translateError: String?,
    watchlistHits: List<String>,
    onOpenReader: () -> Unit,
    onToggleSave: () -> Unit,
    onToggleTranslate: () -> Unit,
    onShare: () -> Unit,
    onOpenPhoto: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = ScoutTheme.colors
    val photoCandidates = remember(story.image, story.images) {
        (listOfNotNull(story.image) + story.images).distinct()
    }
    val showFa = bilingual && translation != null

    Surface(
        onClick = onOpenReader,
        shape = RoundedCornerShape(20.dp),
        color = c.panel,
        border = BorderStroke(1.dp, if (showFa) c.nebulaBorder else c.line),
        modifier = modifier
            .fillMaxWidth()
            .testTag("story_card_${story.id.hashCode()}"),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(14.dp),
        ) {
            if (photoCandidates.isNotEmpty()) {
                StoryPhoto(
                    uris = photoCandidates,
                    articleUrl = story.url,
                    contentDescription = story.title,
                    onClick = {
                        photoCandidates.firstOrNull()?.let(onOpenPhoto)
                    },
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = story.source,
                    style = MaterialTheme.typography.labelLarge,
                    color = c.accent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (story.official) {
                    Icon(
                        imageVector = Icons.Outlined.Verified,
                        contentDescription = "Official source",
                        tint = c.live,
                        modifier = Modifier.size(14.dp),
                    )
                }
                if (story.archive) {
                    BadgePill("Archive", c.amber, c.amberSoft, c.amberBorder)
                }
                Spacer(modifier = Modifier.weight(1f))
                Text(
                    text = FeedParserCore.relativeTime(story.date),
                    style = MaterialTheme.typography.labelSmall,
                    color = c.quiet,
                )
            }

            if (watchlistHits.isNotEmpty()) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    watchlistHits.take(4).forEach { hit ->
                        BadgePill(hit, c.amber, c.amberSoft, c.amberBorder)
                    }
                }
            }

            Text(
                text = story.title,
                style = MaterialTheme.typography.titleMedium,
                color = c.text,
            )

            if (story.summary.isNotBlank()) {
                Text(
                    text = story.summary,
                    style = MaterialTheme.typography.bodySmall,
                    color = c.secondary,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            if (showFa && translation != null) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = c.nebulaSoft,
                    border = BorderStroke(1.dp, c.nebulaBorder),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.padding(12.dp),
                        ) {
                            Text(
                                text = ScoutTranslator.asPersianLine(translation.title),
                                style = TextStyle(
                                    fontFamily = VazirmatnFont,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 15.sp,
                                    lineHeight = 23.sp,
                                    color = c.faTitle,
                                ),
                            )
                            if (translation.summary.isNotBlank()) {
                                Text(
                                    text = ScoutTranslator.asPersianLine(translation.summary),
                                    style = TextStyle(
                                        fontFamily = VazirmatnFont,
                                        fontWeight = FontWeight.Normal,
                                        fontSize = 13.5.sp,
                                        lineHeight = 21.sp,
                                        color = c.faText,
                                    ),
                                )
                            }
                        }
                    }
                }
            }

            if (!translateError.isNullOrBlank()) {
                Text(
                    text = translateError,
                    style = MaterialTheme.typography.labelSmall,
                    color = c.danger,
                )
            }

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Surface(
                    onClick = onToggleTranslate,
                    shape = RoundedCornerShape(999.dp),
                    color = if (showFa) c.nebulaSoft else c.surfaceSoft,
                    border = BorderStroke(1.dp, if (showFa) c.nebulaBorder else c.line),
                    modifier = Modifier
                        .defaultMinSize(minHeight = 40.dp)
                        .testTag("story_translate_${story.id.hashCode()}"),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        if (translating) {
                            CircularProgressIndicator(
                                strokeWidth = 2.dp,
                                color = c.nebula,
                                modifier = Modifier.size(14.dp),
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Outlined.Translate,
                                contentDescription = "Translate to Persian",
                                tint = if (showFa) c.nebula else c.secondary,
                                modifier = Modifier.size(15.dp),
                            )
                        }
                        Text(
                            text = if (showFa) "EN + FA" else "فارسی",
                            style = MaterialTheme.typography.labelMedium,
                            color = if (showFa) c.nebula else c.secondary,
                        )
                    }
                }

                Spacer(modifier = Modifier.weight(1f))

                IconButton(
                    onClick = onShare,
                    modifier = Modifier
                        .size(48.dp)
                        .testTag("story_share_${story.id.hashCode()}"),
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Share,
                        contentDescription = "Share story",
                        tint = c.secondary,
                        modifier = Modifier.size(19.dp),
                    )
                }

                IconButton(
                    onClick = onToggleSave,
                    modifier = Modifier
                        .size(48.dp)
                        .testTag("story_save_${story.id.hashCode()}"),
                ) {
                    Icon(
                        imageVector = if (saved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                        contentDescription = if (saved) "Remove bookmark" else "Save bookmark",
                        tint = if (saved) c.live else c.secondary,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun VideoCard(
    video: Video,
    saved: Boolean,
    onPlay: () -> Unit,
    onToggleSave: () -> Unit,
    modifier: Modifier = Modifier,
    momentumScore: Double? = null,
    band: ScoreBand? = null,
    relativeToMedian: Double? = null,
) {
    val c = ScoutTheme.colors
    val velocity = remember(video) { OpenOutlierScorer.computeViewVelocityPerDay(video)?.first }
    val views = video.statValue("views")
    val likes = video.statValue("likes")
    val thumb = video.image ?: "https://i.ytimg.com/vi/${video.id}/hqdefault.jpg"

    Surface(
        onClick = onPlay,
        shape = RoundedCornerShape(20.dp),
        color = c.panel,
        border = BorderStroke(
            width = 1.dp,
            color = when (band) {
                ScoreBand.FIRE -> c.amberBorder
                ScoreBand.HOT -> c.accentBorder
                else -> c.line
            },
        ),
        modifier = modifier
            .fillMaxWidth()
            .testTag("video_card_${video.id}"),
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.padding(14.dp),
        ) {
            Box(modifier = Modifier.fillMaxWidth()) {
                StoryPhoto(
                    uris = listOf(
                        thumb,
                        "https://i.ytimg.com/vi/${video.id}/sddefault.jpg",
                        "https://i.ytimg.com/vi/${video.id}/hqdefault.jpg",
                    ),
                    contentDescription = video.title,
                )
                Box(
                    modifier = Modifier
                        .matchParentSize()
                        .background(
                            Brush.verticalGradient(
                                listOf(Color.Transparent, c.bg.copy(alpha = 0.65f))
                            )
                        )
                )
                Surface(
                    shape = CircleShape,
                    color = c.panelFade,
                    border = BorderStroke(1.dp, c.accentBorder),
                    modifier = Modifier
                        .size(44.dp)
                        .align(Alignment.Center),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Outlined.PlayArrow,
                            contentDescription = "Play video",
                            tint = c.accent,
                            modifier = Modifier.size(24.dp),
                        )
                    }
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(8.dp),
                ) {
                    if (video.liveStatus == "live") {
                        BadgePill("LIVE", c.onAccent, c.danger, c.dangerBorder)
                    } else if (!video.duration.isNullOrBlank()) {
                        BadgePill(video.duration, c.text, c.panelFade, c.lineStrong)
                    }
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(8.dp),
                ) {
                    if (band != null && momentumScore != null) {
                        val (fg, bg, br) = when (band) {
                            ScoreBand.FIRE -> Triple(c.amber, c.panelFade, c.amberBorder)
                            ScoreBand.HOT -> Triple(c.accent, c.panelFade, c.accentBorder)
                            ScoreBand.WARM -> Triple(c.live, c.panelFade, c.liveBorder)
                        }
                        BadgePill(
                            label = "${band.label} · ${String.format(java.util.Locale.US, "%.1f", momentumScore)}",
                            tint = fg,
                            background = bg,
                            border = br,
                        )
                    }
                    if (relativeToMedian != null && relativeToMedian >= 2.0) {
                        BadgePill(
                            label = "${String.format(java.util.Locale.US, "%.1f", relativeToMedian)}x median",
                            tint = c.amber,
                            background = c.panelFade,
                            border = c.amberBorder,
                        )
                    }
                }
            }

            Text(
                text = video.title,
                style = MaterialTheme.typography.titleMedium,
                color = c.text,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = video.channel,
                    style = MaterialTheme.typography.labelLarge,
                    color = c.accent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (video.isHd == true) {
                    Icon(
                        imageVector = Icons.Outlined.HighQuality,
                        contentDescription = "HD",
                        tint = c.quiet,
                        modifier = Modifier.size(16.dp),
                    )
                }
                if (video.hasCaptions == true) {
                    Icon(
                        imageVector = Icons.Outlined.ClosedCaption,
                        contentDescription = "Captions",
                        tint = c.quiet,
                        modifier = Modifier.size(16.dp),
                    )
                }
                IconButton(
                    onClick = onToggleSave,
                    modifier = Modifier
                        .size(48.dp)
                        .testTag("video_save_${video.id}"),
                ) {
                    Icon(
                        imageVector = if (saved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                        contentDescription = if (saved) "Remove video bookmark" else "Bookmark video",
                        tint = if (saved) c.live else c.secondary,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.horizontalScroll(rememberScrollState()),
            ) {
                if (views != null) {
                    BadgePill("${OpenOutlierScorer.compactCount(views.toDouble())} views", c.secondary, c.surfaceSoft, c.line)
                }
                if (velocity != null) {
                    BadgePill(velocity, c.live, c.liveSoft, c.liveBorder)
                }
                if (likes != null) {
                    BadgePill("${OpenOutlierScorer.compactCount(likes.toDouble())} likes", c.blue, c.blueSoft, c.blueBorder)
                }
            }
        }
    }
}
