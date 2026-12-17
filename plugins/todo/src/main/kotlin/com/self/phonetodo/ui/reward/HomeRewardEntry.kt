package com.self.phonetodo.ui.reward

import com.self.phonetodo.ui.components.AddGlyph
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.RewardData
import com.self.phonetodo.model.RewardRule
import com.self.phonetodo.ui.components.TodoHaptics
import com.self.phonetodo.ui.components.applePress
import com.self.phonetodo.ui.theme.studioColors

@Composable
internal fun QuickScoreSection(
    data: RewardData,
    today: String,
    onManual: () -> Unit,
    onTrigger: (RewardRule) -> Unit,
    onOpenRewards: () -> Unit,
    manualOpen: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val balance = remember(data.ledger) { data.availableBalance() }
    val rules = remember(data.rules) {
        data.enabledManualRules().sortedBy { if (it.points < 0) 1 else 0 }
    }

    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        contentColor = colors.onSurface,
        border = BorderStroke(0.5.dp, colors.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    "快速记分",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onSurface,
                    modifier = Modifier.semantics { heading() },
                )
                Box(Modifier.weight(1f)) {
                    Surface(
                        shape = CircleShape,
                        color = studio.success.copy(alpha = if (studio.isDark) 0.16f else 0.10f),
                        contentColor = studio.success,
                        modifier = Modifier.applePress(onClick = onOpenRewards).semantics {
                            role = Role.Button
                            contentDescription = "余额 $balance 分，查看积分"
                        },
                    ) {
                        Row(
                            Modifier.padding(start = 8.dp, end = 4.dp, top = 3.dp, bottom = 3.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(1.dp),
                        ) {
                            RollingPoints(
                                balance,
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                suffix = " 分",
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(13.dp))
                        }
                    }
                }
                Surface(
                    shape = RoundedCornerShape(9.dp),
                    color = studio.terracotta.copy(alpha = if (studio.isDark) 0.18f else 0.10f),
                    contentColor = studio.terracotta,
                    border = BorderStroke(0.5.dp, studio.terracotta.copy(alpha = 0.35f)),
                    modifier = Modifier.applePress(onClick = onManual).semantics { role = Role.Button },
                ) {
                    Row(
                        Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        AddGlyph(manualOpen, null, Modifier.size(13.dp))
                        Text("自定义", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            if (rules.isEmpty()) {
                Text(
                    text = "暂无快捷规则，可点右上角「+ 自定义」直接记分。",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant,
                )
            } else {
                // Uniform 2-column fixed-height grid so tiles align cleanly regardless of label length.
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    rules.chunked(2).forEach { pair ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            pair.forEach { rule ->
                                key(rule.id) {
                                    val atLimit = remember(rule, data.ledger, today) {
                                        val limit = rule.dailyLimit ?: 0
                                        limit > 0 && data.todayTriggerCount(rule.id, today) >= limit
                                    }
                                    RuleScoreTile(
                                        rule = rule,
                                        atLimit = atLimit,
                                        onTrigger = onTrigger,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                            if (pair.size == 1) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RuleScoreTile(
    rule: RewardRule,
    atLimit: Boolean,
    onTrigger: (RewardRule) -> Unit,
    modifier: Modifier,
) {
    val view = LocalView.current
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    val positive = rule.points > 0
    val accent = if (positive) studio.success else studio.terracotta
    Surface(
        modifier = modifier
            .height(42.dp)
            .applePress(enabled = !atLimit, scaleDown = .945f, hapticTick = false) {
                TodoHaptics.confirm(view)
                onTrigger(rule)
            }
            .semantics { role = Role.Button },
        shape = RoundedCornerShape(11.dp),
        color = studio.surfaceSubtle,
        contentColor = colors.onSurface,
        border = BorderStroke(
            width = 0.5.dp,
            color = if (positive) colors.outlineVariant else studio.terracotta.copy(alpha = 0.30f),
        ),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = rule.name,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.labelLarge,
                color = if (atLimit) colors.onSurfaceVariant else colors.onSurface,
                modifier = Modifier.weight(1f),
            )
            Surface(
                shape = CircleShape,
                color = if (atLimit) colors.surfaceVariant else accent.copy(alpha = if (studio.isDark) 0.18f else 0.10f),
                contentColor = if (atLimit) colors.onSurfaceVariant else accent,
            ) {
                Text(
                    text = if (rule.points > 0) "+${rule.points}" else rule.points.toString(),
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}
