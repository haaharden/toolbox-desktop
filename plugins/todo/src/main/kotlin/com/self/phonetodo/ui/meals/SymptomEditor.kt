package com.self.phonetodo.ui.meals

import android.app.TimePickerDialog
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MonitorHeart
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.self.phonetodo.model.Symptom
import com.self.phonetodo.ui.components.DaySelector
import com.self.phonetodo.ui.theme.studioColors
import java.time.LocalDate
import java.util.Locale

@Composable
internal fun SymptomRow(row: Symptom, open: () -> Unit) {
    Surface(onClick = open, modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Icons.Rounded.MonitorHeart, "症状", tint = MaterialTheme.studioColors.success, modifier = Modifier.size(34.dp))
            Column(Modifier.weight(1f)) {
                Text(row.labels.joinToString("、"), style = MaterialTheme.typography.titleMedium)
                if (row.note.isNotBlank()) Text(row.note, maxLines = 2, style = MaterialTheme.typography.bodyMedium)
            }
            if (row.severity.isNotBlank()) Text(row.severity + "度", style = MaterialTheme.typography.labelMedium)
            Text(row.occurredAt.takeLast(5), style = MaterialTheme.typography.titleSmall)
        }
    }
}

@Composable
internal fun SymptomEditor(initial: Symptom, save: (Symptom, Boolean) -> Unit, close: () -> Unit) {
    val common = listOf("腹胀", "腹痛", "排气", "腹泻", "便秘", "恶心", "反酸", "嗳气")
    var selected by rememberSaveable { mutableStateOf(initial.labels.filter { it in common }) }
    var custom by rememberSaveable { mutableStateOf(initial.labels.filterNot { it in common }.joinToString("、")) }
    var day by rememberSaveable { mutableStateOf(initial.occurredAt.take(10)) }
    var time by rememberSaveable { mutableStateOf(initial.occurredAt.takeLast(5)) }
    var severity by rememberSaveable { mutableStateOf(initial.severity) }
    var note by rememberSaveable { mutableStateOf(initial.note) }
    var deleting by remember { mutableStateOf(false) }
    var discarding by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }
    val labels = (selected + custom.split("、", ",", "，").map { it.trim() }.filter { it.isNotEmpty() }).distinct()
    val context = LocalContext.current
    val draft = initial.copy(labels = labels, occurredAt = day + "T" + time, severity = severity, note = note.trim())
    val dirty = draft.labels.toSet() != initial.labels.toSet() ||
        draft.occurredAt != initial.occurredAt ||
        draft.severity != initial.severity ||
        draft.note != initial.note
    fun dismiss() {
        if (deleting) deleting = false
        else if (dirty) discarding = true
        else close()
    }
    if (discarding) {
        AlertDialog(
            onDismissRequest = { discarding = false },
            title = { Text("放弃未保存的修改？") },
            confirmButton = { TextButton(onClick = close) { Text("放弃") } },
            dismissButton = { TextButton(onClick = { discarding = false }) { Text("继续编辑") } },
        )
        return
    }
    AlertDialog(
        onDismissRequest = { dismiss() },
        title = { Text(if (deleting) "确认删除这条记录？" else if (initial.updatedAt > 0) "编辑症状" else "记症状") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (deleting) {
                    Text(initial.occurredAt.replace('T', ' ') + " · " + initial.labels.joinToString("、"))
                } else {
                    DaySelector(day = LocalDate.parse(day), onChange = { day = it.toString() }, maxDay = LocalDate.now())
                    TextButton(onClick = {
                        TimePickerDialog(context, { _, hour, minute ->
                            time = String.format(Locale.ROOT, "%02d:%02d", hour, minute)
                        }, time.take(2).toInt(), time.takeLast(2).toInt(), true).show()
                    }) { Text("发生时间  $time") }
                    Text("症状 · 可多选")
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        common.forEach { item ->
                            FilterChip(item in selected, { selected = if (item in selected) selected - item else selected + item }, { Text(item) })
                        }
                    }
                    OutlinedTextField(custom, { custom = it }, label = { Text("其他症状，可用顿号分隔") }, singleLine = true)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        listOf("", "轻", "中", "重").forEach { v ->
                            FilterChip(severity == v, { severity = v }, { Text(if (v.isBlank()) "不选" else v + "度") })
                        }
                    }
                    OutlinedTextField(note, { note = it }, label = { Text("备注（选填）") }, maxLines = 4)
                    if (initial.updatedAt > 0) TextButton(onClick = { deleting = true }) { Text("删除", color = MaterialTheme.colorScheme.error) }
                }
                if (error) Text("未能保存，请检查记录是否已变更。", color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            Button(enabled = !busy && (deleting || labels.isNotEmpty()), onClick = {
                if (!busy) {
                    busy = true
                    try {
                        save(draft, deleting)
                    } catch (_: Exception) { error = true; busy = false }
                }
            }) { Text(if (deleting) "确认删除" else "保存") }
        },
        dismissButton = { TextButton(onClick = { dismiss() }) { Text("取消") } },
    )
}
