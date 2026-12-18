package com.self.zai.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import com.self.toolbox.coreui.LocalToolboxExtendedColors
import com.self.toolbox.coreui.resolveToolboxExtendedColors
import com.self.toolbox.pluginapi.ToolboxThemeMode
import com.self.zai.model.ThemeMode

private val LightColors = lightColorScheme(
    primary = TerracottaLight,
    onPrimary = PorcelainGround,
    primaryContainer = TerracottaContainerLight,
    onPrimaryContainer = TerracottaOnContainerLight,
    secondary = StudioSuccessLight,
    onSecondary = PorcelainGround,
    secondaryContainer = StudioSuccessContainerLight,
    onSecondaryContainer = StudioSuccessOnContainerLight,
    tertiary = StudioWarningLight,
    onTertiary = PorcelainGround,
    tertiaryContainer = StudioWarningContainerLight,
    onTertiaryContainer = StudioWarningOnContainerLight,
    background = PorcelainGround,
    onBackground = CharcoalInk,
    surface = PurePorcelainSheet,
    onSurface = CharcoalInk,
    surfaceVariant = WarmTonal,
    onSurfaceVariant = WarmStoneMuted,
    surfaceTint = Color.Transparent,
    surfaceBright = PurePorcelainSheet,
    surfaceDim = WarmSurfaceDim,
    surfaceContainerLowest = PurePorcelainSheet,
    surfaceContainerLow = WarmTonalSoft,
    surfaceContainer = WarmTonal,
    surfaceContainerHigh = WarmTonalHigh,
    surfaceContainerHighest = WarmTonalHighest,
    inverseSurface = MonochromeInk,
    inverseOnSurface = PorcelainGround,
    inversePrimary = TerracottaDark,
    outline = WarmStoneOutline,
    outlineVariant = WarmHairlineLight,
    scrim = WarmScrimLight,
    error = StudioDangerLight,
    onError = PorcelainGround,
    errorContainer = StudioDangerContainerLight,
    onErrorContainer = StudioDangerOnContainerLight,
)

private val DarkColors = darkColorScheme(
    primary = TerracottaDark,
    onPrimary = WarmObsidianOnCta,
    primaryContainer = TerracottaContainerDark,
    onPrimaryContainer = TerracottaOnContainerDark,
    secondary = StudioSuccessDark,
    onSecondary = Color(0xFF0A2619),
    secondaryContainer = StudioSuccessContainerDark,
    onSecondaryContainer = StudioSuccessOnContainerDark,
    tertiary = StudioWarningDark,
    onTertiary = Color(0xFF261806),
    tertiaryContainer = StudioWarningContainerDark,
    onTertiaryContainer = StudioWarningOnContainerDark,
    background = ObsidianGround,
    onBackground = WarmIvoryInk,
    surface = ObsidianSheet,
    onSurface = WarmIvoryInk,
    surfaceVariant = ObsidianTonal,
    onSurfaceVariant = WarmIvoryMuted,
    surfaceTint = Color.Transparent,
    surfaceBright = ObsidianTonalHigh,
    surfaceDim = ObsidianLowest,
    surfaceContainerLowest = ObsidianLowest,
    surfaceContainerLow = ObsidianTonalSoft,
    surfaceContainer = ObsidianTonal,
    surfaceContainerHigh = ObsidianTonalHigh,
    surfaceContainerHighest = ObsidianTonalHighest,
    inverseSurface = WarmIvoryCta,
    inverseOnSurface = WarmObsidianOnCta,
    inversePrimary = TerracottaLight,
    outline = ObsidianOutline,
    outlineVariant = WarmHairlineDark,
    scrim = WarmScrimDark,
    error = StudioDangerDark,
    onError = Color(0xFF290B0B),
    errorContainer = StudioDangerContainerDark,
    onErrorContainer = StudioDangerOnContainerDark,
)

private val AmoledColors = DarkColors.copy(
    background = OledGround,
    surface = OledSheet,
    surfaceVariant = OledTonal,
    surfaceBright = OledTonalHigh,
    surfaceDim = OledGround,
    surfaceContainerLowest = OledGround,
    surfaceContainerLow = OledTonalSoft,
    surfaceContainer = OledTonal,
    surfaceContainerHigh = OledTonalHigh,
    surfaceContainerHighest = OledTonalHighest,
    outline = OledOutline,
    outlineVariant = OledHairline,
)

@Composable
fun ZaiTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val scheme = when (themeMode) {
        ThemeMode.LIGHT -> LightColors
        ThemeMode.DARK -> DarkColors
        ThemeMode.AMOLED -> AmoledColors
        ThemeMode.SYSTEM -> if (systemDark) DarkColors else LightColors
    }
    val mappedToolboxMode = when (themeMode) {
        ThemeMode.SYSTEM -> ToolboxThemeMode.SYSTEM
        ThemeMode.LIGHT -> ToolboxThemeMode.LIGHT
        ThemeMode.DARK -> ToolboxThemeMode.DARK
        ThemeMode.AMOLED -> ToolboxThemeMode.AMOLED
    }
    val extendedColors = resolveToolboxExtendedColors(mappedToolboxMode)

    CompositionLocalProvider(LocalToolboxExtendedColors provides extendedColors) {
        MaterialTheme(
            colorScheme = scheme,
            typography = ZaiTypography,
        ) {
            CompositionLocalProvider(LocalContentColor provides scheme.onBackground) {
                content()
            }
        }
    }
}
