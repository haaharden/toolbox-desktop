package com.self.phonetodo.ui.components

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Shared geometry measured from the bottom of the compact top bar. */
internal object TodoPageLayout {
    val top = 4.dp
    val toolbarHeight = 40.dp
    val gap = 8.dp
    val firstCardTop = top

    fun padding(bottom: Dp, top: Dp = firstCardTop) =
        PaddingValues(start = 14.dp, top = top, end = 14.dp, bottom = bottom)
}
