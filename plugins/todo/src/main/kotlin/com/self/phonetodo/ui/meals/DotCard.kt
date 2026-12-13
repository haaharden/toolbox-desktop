package com.self.phonetodo.ui.meals

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.model.MealRecord
import com.self.phonetodo.sync.DotProtocol
import com.self.phonetodo.ui.theme.WarmStudioAlertDialog
import com.self.phonetodo.ui.theme.studioColors
import com.self.phonetodo.ui.theme.warmStudioTextFieldColors
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

internal val LocalDot = compositionLocalOf<MealRepository?> { null }

@Composable
internal fun DotSettings(repo: MealRepository, owner: String?, refresh: () -> Unit) {
    val data by repo.data.collectAsState()
    val active = owner != null && data.dotOwner == owner
    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors

    MealCardSurface(corner = 14.dp, color = studio.surfaceSubtle) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Dot 餐照分析", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = colors.onSurface)
            Text(
                text = if (owner == null) "请先在全局设置中开启“饮食与照片”，完成首次同步。" else
                    "仅投递本机开启后新记的餐。所连接的 AI 将读取照片和备注。需另行设置 Dot 任务，可能需要你批准写回。关闭后联网撤回，已读取的内容无法收回。",
                style = MaterialTheme.typography.bodySmall,
                color = colors.onSurfaceVariant,
            )
            Button(enabled = owner != null, onClick = { repo.consent(if (active) null else owner); refresh() }) {
                Text(if (active) "关闭并撤回待处理项" else "同意交给 Dot 处理新餐")
            }
            if (active && data.handoff.isNotEmpty()) {
                SelectionContainer {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        data.handoff.forEachIndexed { i, id ->
                            Text(
                                text = (if (i == 0) "待分析" else "分析结果") + "\nhttps://docs.google.com/spreadsheets/d/$id/edit",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun DotCard(repo: MealRepository, meal: MealRecord) {
    val data by repo.data.collectAsState()
    val job = data.jobs[meal.id] ?: return
    if (job.owner != repo.activeOwner()) return
    val canResubmit = job.revoked && meal.analysis?.confirmed != true && data.dotOwner == job.owner
    if (job.revoked && !canResubmit) return

    val colors = MaterialTheme.colorScheme
    val studio = MaterialTheme.studioColors
    var message by remember(job.task) { mutableStateOf("") }
    var showImport by remember(job.task) { mutableStateOf(false) }

    fun act(block: () -> Unit) {
        message = try {
            block()
            repo.onDataMutated?.invoke(meal, true)
            ""
        } catch (_: Exception) {
            "未保存，请核对账号、版本和回执格式"
        }
    }

    val statusTint = when {
        job.status.startsWith("需重试") -> studio.warning
        job.revoked -> colors.onSurfaceVariant
        else -> colors.primary
    }

    MealCardSurface(corner = 12.dp, color = studio.surfaceSubtle) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(Icons.Rounded.AutoAwesome, null, tint = statusTint, modifier = Modifier.size(14.dp))
                    Text(
                        text = formatDotStatus(job.status),
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Medium,
                        color = statusTint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (job.checked > 0) {
                    Text(
                        text = formatCheckedClock(job.checked),
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
            }

            if (!job.revoked) {
                for (candidate in job.candidates) {
                    var correction by remember(candidate) { mutableStateOf(candidate.summary) }
                    Text(candidate.detailMarkdown, style = MaterialTheme.typography.bodySmall, color = colors.onSurface)
                    OutlinedTextField(
                        value = correction,
                        onValueChange = { correction = it.take(500) },
                        label = { Text("食物与更正") },
                        shape = RoundedCornerShape(12.dp),
                        colors = warmStudioTextFieldColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(onClick = { act { repo.decide(meal.id, "confirm", candidate, correction) } }) {
                        Text("确认这份结果")
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (job.revoked) {
                    MealChip(
                        label = "重新投递",
                        containerColor = colors.surface,
                        contentColor = colors.primary,
                        onClick = { act { repo.decide(meal.id, "retry") } },
                    )
                } else {
                    MealChip(
                        label = "重试",
                        containerColor = colors.surface,
                        contentColor = colors.onSurface,
                        onClick = { act { repo.decide(meal.id, "retry") } },
                    )
                    if (job.task.isNotBlank() && job.status != "待上传") {
                        MealChip(
                            label = "导入回执",
                            containerColor = colors.surface,
                            contentColor = colors.onSurface,
                            onClick = { showImport = true },
                        )
                    }
                    MealChip(
                        label = "撤回",
                        containerColor = colors.surface,
                        contentColor = colors.onSurfaceVariant,
                        onClick = { act { repo.decide(meal.id, "cancel") } },
                    )
                }
            }

            if (message.isNotBlank()) {
                Text(message, style = MaterialTheme.typography.bodySmall, color = colors.error)
            }
        }
    }

    if (showImport) {
        var raw by remember(job.task) { mutableStateOf("") }
        WarmStudioAlertDialog(
            onDismissRequest = { showImport = false },
            title = { Text("交给 Dot 的任务标识") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SelectionContainer {
                        Text(
                            text = listOf(job.task, job.version, meal.id, DotProtocol.digest(job.owner, job.task)).joinToString("\n"),
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.onSurfaceVariant,
                        )
                    }
                    OutlinedTextField(
                        value = raw,
                        onValueChange = { raw = it.take(16001) },
                        label = { Text("粘贴 13 列 JSON 数组") },
                        maxLines = 4,
                        shape = RoundedCornerShape(12.dp),
                        colors = warmStudioTextFieldColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = { showImport = false; act { repo.importResult(meal.id, raw) } }) {
                    Text("核对", color = colors.primary, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showImport = false }) { Text("取消", color = colors.onSurfaceVariant) }
            },
        )
    }
}

private fun formatDotStatus(status: String): String = when {
    status == "等待 Dot" -> "等待 Dot 分析"
    status.contains("Dot") -> status
    else -> "Dot · $status"
}

private fun formatCheckedClock(epochMs: Long): String = runCatching {
    val zoned = Instant.ofEpochMilli(epochMs).atZone(ZoneId.systemDefault())
    val pattern = if (zoned.toLocalDate() == LocalDate.now()) "HH:mm" else "MM/dd HH:mm"
    zoned.format(DateTimeFormatter.ofPattern(pattern, Locale.ROOT))
}.getOrDefault("")
