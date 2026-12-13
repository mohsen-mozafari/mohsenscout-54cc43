package com.example.mohsenscout.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.data.SourcesCatalog
import com.example.mohsenscout.data.local.StorageStats
import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.DiagnosticEntry
import com.example.mohsenscout.model.GlossaryEntry
import com.example.mohsenscout.model.ModelStatus
import com.example.mohsenscout.model.Source
import com.example.mohsenscout.model.TranslationMode
import com.example.mohsenscout.ui.components.BadgePill
import com.example.mohsenscout.ui.components.BannerTone
import com.example.mohsenscout.ui.components.ChoiceChipPill
import com.example.mohsenscout.ui.components.StatusBanner
import com.example.mohsenscout.ui.theme.ScoutTheme
import java.util.Locale

@Composable
fun AccordionSection(
    title: String,
    subtitle: String,
    testTag: String,
    initiallyExpanded: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = ScoutTheme.colors
    var expanded by remember { mutableStateOf(initiallyExpanded) }

    Surface(
        shape = RoundedCornerShape(18.dp),
        color = c.panel,
        border = BorderStroke(1.dp, if (expanded) c.accentBorder else c.line),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Surface(
                onClick = { expanded = !expanded },
                color = c.panel,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag(testTag),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.padding(14.dp),
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(title, style = MaterialTheme.typography.titleMedium, color = c.text)
                        Text(subtitle, style = MaterialTheme.typography.labelSmall, color = c.quiet)
                    }
                    Icon(
                        imageVector = if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                        contentDescription = if (expanded) "Collapse $title" else "Expand $title",
                        tint = c.secondary,
                    )
                }
            }
            AnimatedVisibility(visible = expanded) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 14.dp, end = 14.dp, bottom = 14.dp),
                    content = content,
                )
            }
        }
    }
}

@Composable
fun WatchlistGlossarySection(
    watchlist: List<String>,
    glossary: List<GlossaryEntry>,
    onAddWatchlist: (String) -> Unit,
    onRemoveWatchlist: (String) -> Unit,
    onAddGlossary: (String, String) -> Unit,
    onRemoveGlossary: (String) -> Unit,
) {
    val c = ScoutTheme.colors
    var termInput by remember { mutableStateOf("") }
    var glSrc by remember { mutableStateOf("") }
    var glTarget by remember { mutableStateOf("") }

    AccordionSection(
        title = "Watchlist & Persian Glossary",
        subtitle = "${watchlist.size} keywords · ${glossary.size} protected EN→FA terms",
        testTag = "lib_watchlist_glossary_acc",
    ) {
        Text("Topic Watchlist", style = MaterialTheme.typography.labelLarge, color = c.amber)
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = termInput,
                onValueChange = { termInput = it },
                placeholder = { Text("Add keyword (e.g. Starship)", style = MaterialTheme.typography.bodySmall) },
                singleLine = true,
                colors = scoutFieldColors(),
                modifier = Modifier
                    .weight(1f)
                    .testTag("lib_watchlist_input"),
            )
            Button(
                onClick = {
                    if (termInput.isNotBlank()) {
                        onAddWatchlist(termInput)
                        termInput = ""
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = c.amber, contentColor = c.onAccent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.height(48.dp),
            ) {
                Icon(Icons.Outlined.Add, contentDescription = "Add watchlist keyword")
            }
        }
        if (watchlist.isNotEmpty()) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.horizontalScroll(rememberScrollState()),
            ) {
                watchlist.forEach { term ->
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        color = c.amberSoft,
                        border = BorderStroke(1.dp, c.amberBorder),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                        ) {
                            Text(term, style = MaterialTheme.typography.labelMedium, color = c.amber)
                            IconButton(
                                onClick = { onRemoveWatchlist(term) },
                                modifier = Modifier.size(28.dp),
                            ) {
                                Icon(Icons.Outlined.Close, contentDescription = "Remove $term", tint = c.amber, modifier = Modifier.size(14.dp))
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(4.dp))
        Text("Translation Glossary (EN → FA)", style = MaterialTheme.typography.labelLarge, color = c.nebula)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = glSrc,
                onValueChange = { glSrc = it },
                placeholder = { Text("English term", style = MaterialTheme.typography.bodySmall) },
                singleLine = true,
                colors = scoutFieldColors(),
                modifier = Modifier.weight(1f),
            )
            OutlinedTextField(
                value = glTarget,
                onValueChange = { glTarget = it },
                placeholder = { Text("معادل فارسی", style = MaterialTheme.typography.bodySmall) },
                singleLine = true,
                colors = scoutFieldColors(),
                modifier = Modifier.weight(1f),
            )
            Button(
                onClick = {
                    if (glSrc.isNotBlank() && glTarget.isNotBlank()) {
                        onAddGlossary(glSrc, glTarget)
                        glSrc = ""
                        glTarget = ""
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = c.nebula, contentColor = c.onAccent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.height(48.dp),
            ) {
                Icon(Icons.Outlined.Add, contentDescription = "Add glossary entry")
            }
        }
        glossary.forEach { entry ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = "${entry.source} → ${entry.target}",
                    style = MaterialTheme.typography.bodySmall,
                    color = c.secondary,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = { onRemoveGlossary(entry.id) }, modifier = Modifier.size(36.dp)) {
                    Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove glossary entry", tint = c.danger, modifier = Modifier.size(17.dp))
                }
            }
        }
    }
}

@Composable
fun SourcesManagerSection(
    disabledSources: Set<String>,
    customSources: List<Source>,
    sourceError: String,
    onToggleSource: (String) -> Unit,
    onAddCustomSource: (String, String, Desk) -> Unit,
    onRemoveCustomSource: (Source) -> Unit,
) {
    val c = ScoutTheme.colors
    var customName by remember { mutableStateOf("") }
    var customUrl by remember { mutableStateOf("") }
    var customDesk by remember { mutableStateOf(Desk.SPACE) }

    AccordionSection(
        title = "Feeds & Custom Sources",
        subtitle = "${SourcesCatalog.spaceSources.size + SourcesCatalog.youtubeSources.size + customSources.size} configured (${disabledSources.size} muted)",
        testTag = "lib_sources_acc",
    ) {
        Text("Add Custom RSS / Atom / YouTube Channel", style = MaterialTheme.typography.labelLarge, color = c.accent)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ChoiceChipPill("Space Desk", customDesk == Desk.SPACE, { customDesk = Desk.SPACE })
            ChoiceChipPill("YT News Desk", customDesk == Desk.YOUTUBE, { customDesk = Desk.YOUTUBE }, accentColor = c.amber)
        }
        OutlinedTextField(
            value = customName,
            onValueChange = { customName = it },
            placeholder = { Text("Label (optional)", style = MaterialTheme.typography.bodySmall) },
            singleLine = true,
            colors = scoutFieldColors(),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = customUrl,
            onValueChange = { customUrl = it },
            placeholder = { Text("https://... or UC... / @handle URL", style = MaterialTheme.typography.bodySmall) },
            singleLine = true,
            colors = scoutFieldColors(),
            modifier = Modifier
                .fillMaxWidth()
                .testTag("lib_custom_source_url"),
        )
        if (sourceError.isNotBlank()) {
            StatusBanner(sourceError, BannerTone.ERROR)
        }
        Button(
            onClick = {
                if (customUrl.isNotBlank()) {
                    onAddCustomSource(customName, customUrl, customDesk)
                    customName = ""
                    customUrl = ""
                }
            },
            colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Add Feed Source")
        }

        if (customSources.isNotEmpty()) {
            Text("Custom Sources", style = MaterialTheme.typography.labelLarge, color = c.live)
            customSources.forEach { src ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("${src.name} (${src.desk.label})", style = MaterialTheme.typography.bodySmall, color = c.text)
                        Text(src.feed ?: src.site, style = MaterialTheme.typography.labelSmall, color = c.quiet, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    IconButton(onClick = { onRemoveCustomSource(src) }) {
                        Icon(Icons.Outlined.DeleteOutline, contentDescription = "Remove source", tint = c.danger)
                    }
                }
            }
        }

        Text("Built-in Space & YouTube Sources", style = MaterialTheme.typography.labelLarge, color = c.secondary)
        (SourcesCatalog.spaceSources + SourcesCatalog.youtubeSources).filter { it.feed != null }.forEach { src ->
            val enabled = src.name !in disabledSources
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(src.name, style = MaterialTheme.typography.bodySmall, color = c.text)
                    Text(src.desk.label, style = MaterialTheme.typography.labelSmall, color = c.quiet)
                }
                Switch(
                    checked = enabled,
                    onCheckedChange = { onToggleSource(src.name) },
                    colors = SwitchDefaults.colors(checkedThumbColor = c.onAccent, checkedTrackColor = c.accent),
                )
            }
        }
    }
}

@Composable
fun TranslationAndRemindersSection(
    translationMode: TranslationMode,
    modelStatus: ModelStatus,
    modelProblem: String,
    briefingEnabled: Boolean,
    briefingTime: Pair<Int, Int>,
    onSelectTranslationMode: (TranslationMode) -> Unit,
    onDownloadPack: () -> Unit,
    onRepairPack: () -> Unit,
    onToggleBriefing: (Boolean, Int, Int) -> Unit,
) {
    val c = ScoutTheme.colors
    AccordionSection(
        title = "Translation Engine & Daily Briefing",
        subtitle = "Mode: ${translationMode.label} · Offline pack: ${modelStatus.label}",
        testTag = "lib_translation_acc",
    ) {
        Text("Translation Routing", style = MaterialTheme.typography.labelLarge, color = c.nebula)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TranslationMode.entries.forEach { mode ->
                ChoiceChipPill(
                    label = mode.label,
                    selected = translationMode == mode,
                    onClick = { onSelectTranslationMode(mode) },
                    accentColor = c.nebula,
                )
            }
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            BadgePill(
                label = "ML Kit EN→FA: ${modelStatus.label}",
                tint = if (modelStatus == ModelStatus.READY) c.live else c.amber,
                background = c.surfaceSoft,
                border = c.lineStrong,
            )
        }
        if (modelProblem.isNotBlank()) {
            StatusBanner(modelProblem, BannerTone.WARNING)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            Button(
                onClick = onDownloadPack,
                enabled = modelStatus != ModelStatus.DOWNLOADING,
                colors = ButtonDefaults.buttonColors(containerColor = c.nebula, contentColor = c.onAccent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f),
            ) {
                Text(if (modelStatus == ModelStatus.DOWNLOADING) "Downloading..." else "Download Pack")
            }
            OutlinedButton(
                onClick = onRepairPack,
                enabled = modelStatus != ModelStatus.DOWNLOADING,
                border = BorderStroke(1.dp, c.lineStrong),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f),
            ) {
                Text("Verify / Repair", color = c.text)
            }
        }

        Spacer(modifier = Modifier.height(6.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Daily Briefing Notification", style = MaterialTheme.typography.titleSmall, color = c.text)
                Text(
                    String.format(Locale.US, "Scheduled around %02d:%02d daily", briefingTime.first, briefingTime.second),
                    style = MaterialTheme.typography.labelSmall,
                    color = c.quiet,
                )
            }
            Switch(
                checked = briefingEnabled,
                onCheckedChange = { enabled -> onToggleBriefing(enabled, briefingTime.first, briefingTime.second) },
                colors = SwitchDefaults.colors(checkedThumbColor = c.onAccent, checkedTrackColor = c.live),
                modifier = Modifier.testTag("lib_briefing_switch"),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(7 to 30, 8 to 30, 12 to 0, 20 to 0).forEach { (h, m) ->
                val active = briefingTime.first == h && briefingTime.second == m
                ChoiceChipPill(
                    label = String.format(Locale.US, "%02d:%02d", h, m),
                    selected = active,
                    onClick = { onToggleBriefing(true, h, m) },
                    accentColor = c.live,
                )
            }
        }
    }
}

@Composable
fun StorageAndDiagnosticsSection(
    storageStats: StorageStats?,
    offlinePackRunning: Boolean,
    offlinePackProgress: String,
    diagnostics: List<DiagnosticEntry>,
    onDownloadSpacePack: () -> Unit,
    onDownloadYouTubePack: () -> Unit,
    onPruneCaches: () -> Unit,
    onCopyDiagnostics: () -> Unit,
    onClearDiagnostics: () -> Unit,
) {
    val c = ScoutTheme.colors
    AccordionSection(
        title = "Offline Packs, Storage & Diagnostics",
        subtitle = storageStats?.let {
            "${it.dbBytes / 1024} KB DB · ${it.cachedArticleCount} articles · ${it.cachedTranslationCount} translations"
        } ?: "Local storage & logs",
        testTag = "lib_storage_acc",
    ) {
        if (offlinePackProgress.isNotBlank()) {
            StatusBanner(offlinePackProgress, BannerTone.INFO)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            Button(
                onClick = onDownloadSpacePack,
                enabled = !offlinePackRunning,
                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f),
            ) {
                Text("Cache 12 Space", maxLines = 1)
            }
            Button(
                onClick = onDownloadYouTubePack,
                enabled = !offlinePackRunning,
                colors = ButtonDefaults.buttonColors(containerColor = c.blue, contentColor = c.onAccent),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f),
            ) {
                Text("Cache 12 YT News", maxLines = 1)
            }
        }
        OutlinedButton(
            onClick = onPruneCaches,
            border = BorderStroke(1.dp, c.dangerBorder),
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Prune Temporary Caches (Keeps Bookmarks)", color = c.danger)
        }

        if (diagnostics.isNotEmpty()) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Diagnostics (${diagnostics.size})", style = MaterialTheme.typography.labelLarge, color = c.secondary)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = onCopyDiagnostics) { Text("Copy") }
                    OutlinedButton(onClick = onClearDiagnostics) { Text("Clear", color = c.danger) }
                }
            }
            diagnostics.take(12).forEach { entry ->
                Text(
                    text = "[${entry.level}] ${entry.area}: ${entry.message}",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (entry.level == "error") c.danger else c.quiet,
                )
            }
        }
    }
}

@Composable
fun scoutFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedContainerColor = ScoutTheme.colors.raised,
    unfocusedContainerColor = ScoutTheme.colors.raised,
    focusedBorderColor = ScoutTheme.colors.accentBorder,
    unfocusedBorderColor = ScoutTheme.colors.line,
    focusedTextColor = ScoutTheme.colors.text,
    unfocusedTextColor = ScoutTheme.colors.text,
    cursorColor = ScoutTheme.colors.accent,
)
