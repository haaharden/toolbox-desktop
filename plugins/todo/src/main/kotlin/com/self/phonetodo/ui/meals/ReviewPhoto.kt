package com.self.phonetodo.ui.meals

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.self.phonetodo.domain.MealRequest
import com.self.phonetodo.model.MealRecord
import com.self.phonetodo.model.MealType
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal data class CaptureReview(
    val type: MealType, val day: String, val camera: Boolean,
    val cards: List<MealRecord>, val notes: List<String>, val request: MealRequest?,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReviewPhoto(review: CaptureReview, close: () -> Unit, take: (String?) -> Unit) {
    var id by remember(review) { mutableStateOf(review.cards.singleOrNull()?.id) }
    val choose = review.cards.size > 1
    val verb = if (!review.camera) "从相册选择" else if (review.cards.isEmpty()) "拍照记录" else "补拍到原记录"
    AlertDialog(
        onDismissRequest = close,
        title = { Text(review.type.label + if (choose) " · 选择补照记录" else " · 拍照前看看") },
        text = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (review.notes.isNotEmpty()) {
                    item(key = "notes_pills") {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            review.notes.forEach { note ->
                                Surface(
                                    shape = RoundedCornerShape(999.dp),
                                    color = MaterialTheme.colorScheme.secondaryContainer,
                                    contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                                ) {
                                    Text(
                                        text = note,
                                        style = MaterialTheme.typography.labelMedium,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                    )
                                }
                            }
                        }
                    }
                }
                if (choose) items(review.cards, key = { it.id }) { card ->
                    val time = Instant.ofEpochMilli(card.capturedAt).atZone(ZoneId.systemDefault())
                        .format(DateTimeFormatter.ofPattern("HH:mm"))
                    Row(Modifier.fillMaxWidth().selectable(id == card.id, role = Role.RadioButton,
                        onClick = { id = card.id }).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(id == card.id, null, Modifier.padding(end = 12.dp))
                        Text("$time  " + card.note.ifBlank { "文字记餐" })
                    }
                }
            }
        },
        confirmButton = { Button({ take(id) }, enabled = !choose || id != null) { Text(verb) } },
        dismissButton = { TextButton(close) { Text(if (review.request != null) "先不拍" else "取消") } },
    )
}
