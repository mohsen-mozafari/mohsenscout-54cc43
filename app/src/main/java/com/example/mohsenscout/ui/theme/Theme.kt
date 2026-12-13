package com.example.mohsenscout.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.dp
import com.example.mohsenscout.model.ThemeMode

val LocalScoutColors = staticCompositionLocalOf { ScoutPalette.CosmicColors }

private val ScoutShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

object ScoutTheme {
    val colors: ScoutColors
        @Composable
        @ReadOnlyComposable
        get() = LocalScoutColors.current
}

@Composable
fun ScoutTheme(
    mode: ThemeMode = ThemeMode.COSMIC,
    content: @Composable () -> Unit,
) {
    val scoutColors = if (mode == ThemeMode.OBSIDIAN) {
        ScoutPalette.ObsidianColors
    } else {
        ScoutPalette.CosmicColors
    }

    val colorScheme = darkColorScheme(
        primary = scoutColors.accent,
        onPrimary = scoutColors.onAccent,
        primaryContainer = scoutColors.accentSoft,
        onPrimaryContainer = scoutColors.accent,
        secondary = scoutColors.nebula,
        onSecondary = scoutColors.onAccent,
        secondaryContainer = scoutColors.nebulaSoft,
        onSecondaryContainer = scoutColors.nebula,
        tertiary = scoutColors.amber,
        onTertiary = scoutColors.onAccent,
        tertiaryContainer = scoutColors.amberSoft,
        onTertiaryContainer = scoutColors.amber,
        background = scoutColors.bg,
        onBackground = scoutColors.text,
        surface = scoutColors.panel,
        onSurface = scoutColors.text,
        surfaceVariant = scoutColors.raised,
        onSurfaceVariant = scoutColors.secondary,
        outline = scoutColors.lineStrong,
        outlineVariant = scoutColors.line,
        error = scoutColors.danger,
        onError = scoutColors.onAccent,
        errorContainer = scoutColors.dangerSoft,
        onErrorContainer = scoutColors.danger,
    )

    CompositionLocalProvider(LocalScoutColors provides scoutColors) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = ScoutTypography,
            shapes = ScoutShapes,
            content = content,
        )
    }
}
