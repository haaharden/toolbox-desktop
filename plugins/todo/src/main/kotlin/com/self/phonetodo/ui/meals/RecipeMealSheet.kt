package com.self.phonetodo.ui.meals

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.self.phonetodo.data.MealImageProcessor
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.domain.mealNote
import com.self.phonetodo.model.DietRecipe
import com.self.phonetodo.model.MealType
import com.self.phonetodo.ui.components.DaySelector
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.LocalDate
import java.util.UUID

@Composable
internal fun RecipeMealSheet(
    ui: DietWorkspace, recipe: DietRecipe, meals: MealRepository, initialDate: String, initialType: MealType,
    capturedAt: (String) -> Long, saved: (String) -> Unit,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val id = rememberSaveable { UUID.randomUUID().toString().replace("-", "") }
    var day by rememberSaveable { mutableStateOf(initialDate) }
    var type by rememberSaveable { mutableStateOf(initialType) }
    var note by rememberSaveable { mutableStateOf(recipe.mealNote()) }
    var busy by remember { mutableStateOf(false) }
    val cameraFile = remember(id) { File(File(ctx.cacheDir, "camera").apply { mkdirs() }, "recipe-$id.jpg") }
    val photoFile = remember(id) { File(ctx.cacheDir, "draft-$id.jpg") }
    var revision by rememberSaveable { mutableIntStateOf(0) }
    val photo by produceState<Bitmap?>(null, revision) {
        value = if (revision == 0) null else withContext(Dispatchers.IO) { MealImageProcessor.decodeThumbnail(photoFile) }
    }
    fun cleanup() {
        cameraFile.delete()
        photoFile.delete()
    }
    fun attach(compress: () -> Result<ByteArray>) {
        busy = true
        scope.launch {
            val success = withContext(Dispatchers.IO) {
                runCatching {
                    val image = compress().getOrThrow()
                    com.self.phonetodo.data.replaceDurably(photoFile, image)
                }.isSuccess.also { cameraFile.delete() }
            }
            if (success) revision++ else ui.message("照片处理失败，请重新选择。")
            busy = false
        }
    }
    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        ui.media(null)
        if (uri != null) attach { MealImageProcessor.compressUri(ctx, uri) }
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        ui.media(null)
        if (ok) attach { MealImageProcessor.compressFile(cameraFile) } else cameraFile.delete()
    }
    fun confirm() {
        if (busy) return
        busy = true
        val date = day
        val chosen = type
        val description = note.trim()
        val textCard = revision == 0
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val jpeg = if (textCard) textMealCard() else photoFile.readBytes()
                    meals.addCapturedMeal(chosen, jpeg, capturedAt(date), description, idOverride = id, textCard = textCard)
                }
            }
            result.onSuccess {
                cleanup()
                ui.message("已保存这餐")
                saved(it.dateKey)
            }.onFailure {
                busy = false
                ui.message("保存失败，请检查照片和存储空间。")
            }
        }
    }
    DietSheet("记录这一餐", close = { if (!busy) { cleanup(); ui.close() } },
        action = if (busy) "处理中" else "确认保存", enabled = !busy && note.isNotBlank(), save = ::confirm) {
        DaySelector(day = LocalDate.parse(day), onChange = { day = it.toString() },
            today = ui.now.toLocalDate(), maxDay = ui.now.toLocalDate())
        MealTypeChoices(type) { type = it }
        RiskLine(ui.library.warnings(recipe))
        Checklist(ui.data.activeNotices().map { it.text }, Modifier.heightIn(max = 180.dp))
        DietField("菜名、用料与实际用量", note, 5) { note = it }
        photo?.let { Image(it.asImageBitmap(), "待保存的餐照", Modifier.fillMaxWidth().height(160.dp)) }
        DietStrip {
            OutlinedButton({
                runCatching {
                    ui.media(true)
                    camera.launch(FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", cameraFile))
                }.onFailure { ui.media(null); ui.message("无法打开相机") }
            }, enabled = !busy) { Text("拍照") }
            OutlinedButton({
                runCatching { ui.media(false); gallery.launch("image/*") }.onFailure { ui.media(null); ui.message("无法打开相册") }
            }, enabled = !busy) { Text("相册") }
            if (revision > 0) TextButton({ photoFile.delete(); revision = 0 }, enabled = !busy) { Text("移除照片") }
        }
        DietHint(if (revision > 0) "确认后，照片和文字随本餐保存。" else "未添加餐照，确认后将附上标有「文字记餐」的图卡。")
    }
}

// Existing meals v1 requires a valid JPEG for every live record. Keep the editable input in note only.
private fun textMealCard(): ByteArray {
    val card = Bitmap.createBitmap(600, 600, Bitmap.Config.ARGB_8888)
    return try {
        val canvas = Canvas(card)
        canvas.drawColor(0xFFF7F2EB.toInt())
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = 0xFF875136.toInt()
            textAlign = Paint.Align.CENTER
            typeface = Typeface.DEFAULT_BOLD
            textSize = 74f
        }
        canvas.drawText("文字记餐", 300f, 290f, paint)
        paint.textSize = 36f
        paint.typeface = Typeface.DEFAULT
        canvas.drawText("未附餐照", 300f, 370f, paint)
        ByteArrayOutputStream().use { stream ->
            check(card.compress(Bitmap.CompressFormat.JPEG, 88, stream))
            stream.toByteArray()
        }
    } finally {
        card.recycle()
    }
}
