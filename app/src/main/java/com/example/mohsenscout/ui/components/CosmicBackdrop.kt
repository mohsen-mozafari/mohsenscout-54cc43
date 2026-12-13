package com.example.mohsenscout.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import com.example.R
import com.example.mohsenscout.ui.theme.ScoutTheme

@Composable
fun CosmicBackdrop(
    modifier: Modifier = Modifier,
) {
    val c = ScoutTheme.colors
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(c.bg)
    ) {
        if (!c.isObsidian) {
            Image(
                painter = painterResource(id = R.drawable.img_cosmic_backdrop),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                alpha = 0.28f,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(
                                c.bg.copy(alpha = 0.45f),
                                c.bg.copy(alpha = 0.72f),
                                c.bg.copy(alpha = 0.94f),
                            )
                        )
                    )
            )
        }
    }
}
