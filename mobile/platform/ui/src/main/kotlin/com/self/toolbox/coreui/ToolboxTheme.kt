package com.self.toolbox.coreui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.self.toolbox.pluginapi.ToolboxThemeMode

@Immutable
data class ToolboxExtendedColors(
    val rail: Color,
    val surfaceSubtle: Color,
    val segmentTrack: Color,
    val segmentActive: Color,
    val border: Color,
    val borderStrong: Color,
    val controlBorder: Color,
    val warm: Color,
    val warmSurface: Color,
    val success: Color,
    val successSurface: Color,
    val warning: Color,
    val warningSurface: Color,
    val danger: Color,
    val dangerSurface: Color,
    val overlay: Color,
)

private val ToolboxLightExtendedColors = ToolboxExtendedColors(
    rail = Color(0xFFF3F2EE),
    surfaceSubtle = Color(0xFFF5F3EE),
    segmentTrack = Color(0xFFEAE8E1),
    segmentActive = Color(0xFFFFFFFF),
    border = Color(0x141C1917),
    borderStrong = Color(0x241C1917),
    controlBorder = Color(0x1C1C1917),
    warm = Color(0xFFC4613C),
    warmSurface = Color(0x18C4613C),
    success = Color(0xFF227854),
    successSurface = Color(0xFFEBF5F0),
    warning = Color(0xFFA45C17),
    warningSurface = Color(0xFFFCF6EB),
    danger = Color(0xFFBC3A3A),
    dangerSurface = Color(0xFFFCEFEF),
    overlay = Color(0x57181614),
)

private val ToolboxDarkExtendedColors = ToolboxExtendedColors(
    rail = Color(0xFF151513),
    surfaceSubtle = Color(0xFF1F1F1C),
    segmentTrack = Color(0xFF141412),
    segmentActive = Color(0xFF2F2E2A),
    border = Color(0x15FAF7F0),
    borderStrong = Color(0x26FAF7F0),
    controlBorder = Color(0x1EFAF7F0),
    warm = Color(0xFFDE7E57),
    warmSurface = Color(0x24DE7E57),
    success = Color(0xFF4DC58D),
    successSurface = Color(0x244DC58D),
    warning = Color(0xFFE6A454),
    warningSurface = Color(0x24E6A454),
    danger = Color(0xFFE86B6B),
    dangerSurface = Color(0x24E86B6B),
    overlay = Color(0x99000000),
)

private val ToolboxAmoledExtendedColors = ToolboxDarkExtendedColors.copy(
    rail = Color(0xFF0A0A09),
    surfaceSubtle = Color(0xFF0D0D0B),
    segmentTrack = Color(0xFF141412),
    segmentActive = Color(0xFF262522),
    border = Color(0x18FAF7F0),
    borderStrong = Color(0x28FAF7F0),
    controlBorder = Color(0x20FAF7F0),
)

val LocalToolboxExtendedColors = staticCompositionLocalOf { ToolboxLightExtendedColors }

private val ToolboxLightColors = lightColorScheme(
    primary = Color(0xFF1F1E1C),
    onPrimary = Color(0xFFFAF9F6),
    primaryContainer = Color(0xFFECEAE3),
    onPrimaryContainer = Color(0xFF1A1918),
    secondary = Color(0xFFA45C17),
    onSecondary = Color(0xFFFAF9F6),
    secondaryContainer = Color(0xFFFCF6EB),
    onSecondaryContainer = Color(0xFF6A3B0E),
    tertiary = Color(0xFFC4613C),
    onTertiary = Color(0xFFFAF9F6),
    tertiaryContainer = Color(0x18C4613C),
    onTertiaryContainer = Color(0xFF7A351B),
    background = Color(0xFFFAF9F6),
    onBackground = Color(0xFF1A1918),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1A1918),
    surfaceVariant = Color(0xFFEBE9E2),
    onSurfaceVariant = Color(0xFF64615A),
    surfaceTint = Color.Transparent,
    inverseSurface = Color(0xFF1F1E1C),
    inverseOnSurface = Color(0xFFFAF9F6),
    inversePrimary = Color(0xFFDE7E57),
    outline = Color(0xFF7A766E),
    outlineVariant = Color(0x141C1917),
    scrim = Color(0x57181614),
    error = Color(0xFFBC3A3A),
    onError = Color(0xFFFAF9F6),
    errorContainer = Color(0xFFFCEFEF),
    onErrorContainer = Color(0xFF7A1F1F),
    surfaceBright = Color(0xFFFFFFFF),
    surfaceDim = Color(0xFFEAE8E1),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF5F3EE),
    surfaceContainer = Color(0xFFEBE9E2),
    surfaceContainerHigh = Color(0xFFE4E1D9),
    surfaceContainerHighest = Color(0xFFDDD9CE),
)

private val ToolboxDarkColors = darkColorScheme(
    primary = Color(0xFFE8E4DC),
    onPrimary = Color(0xFF171715),
    primaryContainer = Color(0x1AF2F0EA),
    onPrimaryContainer = Color(0xFFF2F0EA),
    secondary = Color(0xFFE6A454),
    onSecondary = Color(0xFF231707),
    secondaryContainer = Color(0x24E6A454),
    onSecondaryContainer = Color(0xFFF5CFA0),
    tertiary = Color(0xFFDE7E57),
    onTertiary = Color(0xFF1F120C),
    tertiaryContainer = Color(0x24DE7E57),
    onTertiaryContainer = Color(0xFFF5C1AB),
    background = Color(0xFF1B1B19),
    onBackground = Color(0xFFF2F0EA),
    surface = Color(0xFF232320),
    onSurface = Color(0xFFF2F0EA),
    surfaceVariant = Color(0xFF2D2C28),
    onSurfaceVariant = Color(0xFFA39F96),
    surfaceTint = Color.Transparent,
    inverseSurface = Color(0xFFF2F0EA),
    inverseOnSurface = Color(0xFF1A1918),
    inversePrimary = Color(0xFFC4613C),
    outline = Color(0xFF908C83),
    outlineVariant = Color(0x15FAF7F0),
    scrim = Color(0x99000000),
    error = Color(0xFFE86B6B),
    onError = Color(0xFF290B0B),
    errorContainer = Color(0x24E86B6B),
    onErrorContainer = Color(0xFFF7B4B4),
    surfaceBright = Color(0xFF34332E),
    surfaceDim = Color(0xFF151513),
    surfaceContainerLowest = Color(0xFF151513),
    surfaceContainerLow = Color(0xFF1F1F1C),
    surfaceContainer = Color(0xFF2D2C28),
    surfaceContainerHigh = Color(0xFF34332E),
    surfaceContainerHighest = Color(0xFF3D3C36),
)

private val ToolboxAmoledColors = ToolboxDarkColors.copy(
    background = Color(0xFF000000),
    surface = Color(0xFF121210),
    surfaceVariant = Color(0xFF1C1B18),
    outline = Color(0xFF8A867E),
    outlineVariant = Color(0x18FAF7F0),
    surfaceBright = Color(0xFF242320),
    surfaceDim = Color(0xFF000000),
    surfaceContainerLowest = Color(0xFF000000),
    surfaceContainerLow = Color(0xFF0D0D0B),
    surfaceContainer = Color(0xFF1C1B18),
    surfaceContainerHigh = Color(0xFF242320),
    surfaceContainerHighest = Color(0xFF2E2D29),
)

private val ToolboxTypography = Typography(
    displaySmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 28.sp,
        lineHeight = 34.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.5).sp,
        fontFeatureSettings = "tnum",
    ),
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.4).sp,
        fontFeatureSettings = "tnum",
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 20.sp,
        lineHeight = 26.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.3).sp,
        fontFeatureSettings = "tnum",
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 16.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = (-0.15).sp,
        fontFeatureSettings = "tnum",
    ),
    titleSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 13.5.sp,
        lineHeight = 19.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.1.sp,
        fontFeatureSettings = "tnum",
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 15.sp,
        lineHeight = 22.sp,
        fontWeight = FontWeight.Normal,
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.Normal,
    ),
    bodySmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 12.sp,
        lineHeight = 17.sp,
        fontWeight = FontWeight.Normal,
    ),
    labelLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        fontWeight = FontWeight.Medium,
        fontFeatureSettings = "tnum",
    ),
    labelMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 11.5.sp,
        lineHeight = 15.sp,
        fontWeight = FontWeight.Medium,
        fontFeatureSettings = "tnum",
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 10.5.sp,
        lineHeight = 14.sp,
        fontWeight = FontWeight.Medium,
        fontFeatureSettings = "tnum",
    ),
)

object ToolboxTheme {
    val colors: ToolboxExtendedColors
        @Composable
        @ReadOnlyComposable
        get() = LocalToolboxExtendedColors.current
}

@Composable
fun isToolboxDarkTheme(mode: ToolboxThemeMode): Boolean {
    val systemDark = isSystemInDarkTheme()
    return when (mode) {
        ToolboxThemeMode.SYSTEM -> systemDark
        ToolboxThemeMode.LIGHT -> false
        ToolboxThemeMode.DARK, ToolboxThemeMode.AMOLED -> true
    }
}

@Composable
fun resolveToolboxExtendedColors(themeMode: ToolboxThemeMode): ToolboxExtendedColors {
    val systemDark = isSystemInDarkTheme()
    return when (themeMode) {
        ToolboxThemeMode.SYSTEM -> if (systemDark) ToolboxDarkExtendedColors else ToolboxLightExtendedColors
        ToolboxThemeMode.LIGHT -> ToolboxLightExtendedColors
        ToolboxThemeMode.DARK -> ToolboxDarkExtendedColors
        ToolboxThemeMode.AMOLED -> ToolboxAmoledExtendedColors
    }
}

@Composable
fun ToolboxTheme(
    themeMode: ToolboxThemeMode,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val scheme = when (themeMode) {
        ToolboxThemeMode.SYSTEM -> if (systemDark) ToolboxDarkColors else ToolboxLightColors
        ToolboxThemeMode.LIGHT -> ToolboxLightColors
        ToolboxThemeMode.DARK -> ToolboxDarkColors
        ToolboxThemeMode.AMOLED -> ToolboxAmoledColors
    }
    val extended = resolveToolboxExtendedColors(themeMode)
    CompositionLocalProvider(LocalToolboxExtendedColors provides extended) {
        MaterialTheme(
            colorScheme = scheme,
            typography = ToolboxTypography,
        ) {
            CompositionLocalProvider(LocalContentColor provides scheme.onBackground) {
                content()
            }
        }
    }
}
