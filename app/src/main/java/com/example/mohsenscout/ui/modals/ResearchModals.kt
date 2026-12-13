package com.example.mohsenscout.ui.modals

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.ImageLoader
import coil.compose.AsyncImage
import coil.request.ImageRequest
import coil.request.SuccessResult
import com.example.mohsenscout.data.PhotoQualityHelper
import com.example.mohsenscout.model.ItemAnnotation
import com.example.mohsenscout.model.ProductionTag
import com.example.mohsenscout.model.ResearchProject
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.screens.scoutFieldColors
import com.example.mohsenscout.ui.theme.ScoutTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun StoryPhotoViewer(
    imageUrl: String,
    caption: String?,
    onDismiss: () -> Unit,
) {
    val c = ScoutTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val candidates = remember(imageUrl) { PhotoQualityHelper.highResPhotoVariants(imageUrl) }
    val activeUrl = candidates.firstOrNull() ?: imageUrl

    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var saving by remember { mutableStateOf(false) }
    var statusText by remember { mutableStateOf("") }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(c.bg)
        ) {
            AsyncImage(
                model = ImageRequest.Builder(context)
                    .data(activeUrl)
                    .crossfade(true)
                    .build(),
                contentDescription = caption ?: "Full resolution photo",
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            val nextScale = (scale * zoom).coerceIn(1f, 5f)
                            scale = nextScale
                            offset = if (nextScale > 1.05f) offset + pan else Offset.Zero
                        }
                    }
                    .pointerInput(Unit) {
                        detectTapGestures(
                            onDoubleTap = {
                                if (scale > 1.2f) {
                                    scale = 1f
                                    offset = Offset.Zero
                                } else {
                                    scale = 2.4f
                                }
                            }
                        )
                    }
                    .graphicsLayer(
                        scaleX = scale,
                        scaleY = scale,
                        translationX = offset.x,
                        translationY = offset.y,
                    ),
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                Surface(
                    onClick = onDismiss,
                    shape = CircleShape,
                    color = c.panelFade,
                    border = BorderStroke(1.dp, c.lineStrong),
                    modifier = Modifier.size(48.dp),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.Close, contentDescription = "Close viewer", tint = c.text)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Surface(
                        onClick = {
                            if (!saving) {
                                scope.launch {
                                    saving = true
                                    val saved = savePhotoToGallery(context, activeUrl)
                                    saving = false
                                    statusText = if (saved) "Saved to Pictures/MohsenScout" else "Could not save photo"
                                }
                            }
                        },
                        shape = CircleShape,
                        color = c.panelFade,
                        border = BorderStroke(1.dp, c.accentBorder),
                        modifier = Modifier
                            .size(48.dp)
                            .testTag("photo_save_btn"),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            if (saving) {
                                CircularProgressIndicator(strokeWidth = 2.dp, color = c.accent, modifier = Modifier.size(18.dp))
                            } else {
                                Icon(Icons.Outlined.Download, contentDescription = "Save to gallery", tint = c.accent)
                            }
                        }
                    }
                    Surface(
                        onClick = {
                            val share = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, activeUrl)
                                caption?.let { putExtra(Intent.EXTRA_SUBJECT, it) }
                            }
                            runCatching { context.startActivity(Intent.createChooser(share, "Share Photo")) }
                        },
                        shape = CircleShape,
                        color = c.panelFade,
                        border = BorderStroke(1.dp, c.lineStrong),
                        modifier = Modifier.size(48.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(Icons.Outlined.Share, contentDescription = "Share photo URL", tint = c.text)
                        }
                    }
                }
            }

            Column(
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(c.panelFade.copy(alpha = 0.85f))
                    .navigationBarsPadding()
                    .padding(16.dp),
            ) {
                if (statusText.isNotBlank()) {
                    Text(statusText, style = MaterialTheme.typography.labelMedium, color = c.live)
                }
                if (!caption.isNullOrBlank()) {
                    Text(
                        text = caption,
                        style = MaterialTheme.typography.bodySmall,
                        color = c.secondary,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

private suspend fun savePhotoToGallery(context: Context, url: String): Boolean = withContext(Dispatchers.IO) {
    runCatching {
        val loader = ImageLoader(context)
        val req = ImageRequest.Builder(context)
            .data(url)
            .allowHardware(false)
            .build()
        val result = loader.execute(req) as? SuccessResult ?: return@runCatching false
        val bmp = (result.drawable as? BitmapDrawable)?.bitmap ?: return@runCatching false

        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "scout_${System.currentTimeMillis()}.jpg")
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/MohsenScout")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return@runCatching false
        resolver.openOutputStream(uri)?.use { out ->
            bmp.compress(Bitmap.CompressFormat.JPEG, 92, out)
        } ?: return@runCatching false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            values.clear()
            values.put(MediaStore.Images.Media.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        }
        true
    }.getOrDefault(false)
}

@Composable
fun ProjectPickerDialog(
    itemKind: String,
    itemId: String,
    projects: List<ResearchProject>,
    onToggleProject: (String) -> Unit,
    onCreateProject: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val c = ScoutTheme.colors
    var newName by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = c.panel,
        titleContentColor = c.text,
        textContentColor = c.secondary,
        title = { Text("Add to Research Project") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedTextField(
                        value = newName,
                        onValueChange = { newName = it },
                        placeholder = { Text("New project name", style = MaterialTheme.typography.bodySmall) },
                        singleLine = true,
                        colors = scoutFieldColors(),
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(
                        onClick = {
                            if (newName.isNotBlank()) {
                                onCreateProject(newName.trim())
                                newName = ""
                            }
                        },
                    ) {
                        Icon(Icons.Outlined.Add, contentDescription = "Create project", tint = c.accent)
                    }
                }
                if (projects.isEmpty()) {
                    Text("No projects yet. Create one above.", style = MaterialTheme.typography.bodySmall, color = c.quiet)
                } else {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier.verticalScroll(rememberScrollState()),
                    ) {
                        projects.forEach { proj ->
                            val checked = if (itemKind == "story") itemId in proj.storyIds else itemId in proj.videoIds
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Checkbox(
                                    checked = checked,
                                    onCheckedChange = { onToggleProject(proj.id) },
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(proj.name, style = MaterialTheme.typography.bodyMedium, color = c.text)
                                    Text("${proj.storyIds.size} stories · ${proj.videoIds.size} videos", style = MaterialTheme.typography.labelSmall, color = c.quiet)
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Done", color = c.accent) }
        },
    )
}

@Composable
fun AnnotationEditorDialog(
    existing: ItemAnnotation?,
    onSave: (ProductionTag?, String, List<String>) -> Unit,
    onDismiss: () -> Unit,
) {
    val c = ScoutTheme.colors
    var selectedTag by remember(existing) {
        mutableStateOf(ProductionTag.entries.firstOrNull { it.label == existing?.tag })
    }
    var note by remember(existing) { mutableStateOf(existing?.note.orEmpty()) }
    var quotesRaw by remember(existing) { mutableStateOf(existing?.quotes?.joinToString("\n").orEmpty()) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = c.panel,
        titleContentColor = c.text,
        title = { Text("Research Note & Production Tag") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    ProductionTag.entries.forEach { tag ->
                        ChoiceChipPill(
                            label = tag.label,
                            selected = selectedTag == tag,
                            onClick = { selectedTag = if (selectedTag == tag) null else tag },
                            accentColor = c.nebula,
                        )
                    }
                }
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it },
                    label = { Text("Editorial Note") },
                    minLines = 3,
                    colors = scoutFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = quotesRaw,
                    onValueChange = { quotesRaw = it },
                    label = { Text("Saved Quotes (one per line)") },
                    minLines = 2,
                    colors = scoutFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val quotes = quotesRaw.lines().map { it.trim() }.filter { it.isNotEmpty() }
                    onSave(selectedTag, note, quotes)
                    onDismiss()
                },
                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = c.secondary) }
        },
    )
}

@Composable
fun ApiKeyDialog(
    currentKey: String,
    testing: Boolean,
    message: String,
    error: String,
    onTestAndSave: (String) -> Unit,
    onClear: () -> Unit,
    onDismiss: () -> Unit,
) {
    val c = ScoutTheme.colors
    var keyInput by remember(currentKey) { mutableStateOf(currentKey) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = c.panel,
        titleContentColor = c.text,
        title = { Text("YouTube Data API v3 Key") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "Stored encrypted on-device using Android KeyStore AES-GCM and sent only via X-Goog-Api-Key header.",
                    style = MaterialTheme.typography.bodySmall,
                    color = c.quiet,
                )
                OutlinedTextField(
                    value = keyInput,
                    onValueChange = { keyInput = it },
                    label = { Text("AIza...") },
                    singleLine = true,
                    colors = scoutFieldColors(),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("api_key_dialog_input"),
                )
                if (message.isNotBlank()) StatusBanner(message, BannerTone.SUCCESS)
                if (error.isNotBlank()) StatusBanner(error, BannerTone.ERROR)
            }
        },
        confirmButton = {
            Button(
                onClick = { onTestAndSave(keyInput) },
                enabled = !testing,
                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                modifier = Modifier.testTag("api_key_dialog_save"),
            ) {
                if (testing) {
                    CircularProgressIndicator(strokeWidth = 2.dp, color = c.onAccent, modifier = Modifier.size(16.dp))
                } else {
                    Icon(Icons.Outlined.Check, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Verify & Save")
                }
            }
        },
        dismissButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (currentKey.isNotBlank()) {
                    OutlinedButton(onClick = { onClear(); keyInput = "" }) {
                        Text("Clear", color = c.danger)
                    }
                }
                TextButton(onClick = onDismiss) { Text("Close", color = c.secondary) }
            }
        },
    )
}
