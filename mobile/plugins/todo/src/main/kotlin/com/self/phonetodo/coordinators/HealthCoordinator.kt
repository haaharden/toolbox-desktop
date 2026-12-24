package com.self.phonetodo.coordinators

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.data.MealImageProcessor
import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.data.PendingDietDelete
import com.self.phonetodo.data.SymptomRepository
import com.self.phonetodo.data.replaceDurably
import com.self.phonetodo.domain.newDietId
import com.self.phonetodo.model.DietEntity
import com.self.phonetodo.model.DietItem
import com.self.phonetodo.model.DietNotice
import com.self.phonetodo.model.DietRecipe
import com.self.phonetodo.model.MealRecord
import com.self.phonetodo.model.MealType
import com.self.phonetodo.model.Symptom
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import java.io.File

class HealthCoordinator(
    private val dietGuideRepository: DietGuideRepository,
    private val mealRepository: MealRepository,
    private val symptomRepository: SymptomRepository,
    scope: CoroutineScope,
) : DietGuideActions, MealActions, MealMediaPort {
    override val undoable: StateFlow<List<PendingDietUndo>> = dietGuideRepository.undoable
        .map { rows -> rows.map { PendingDietUndo(it.id, it.kind, it.name, it.revision, it.expires) } }
        .stateIn(scope, SharingStarted.Eagerly, emptyList())

    override fun saveRecipe(draft: DietRecipe): DietRecipe = dietGuideRepository.saveRecipe(draft)

    override fun saveItem(draft: DietItem): DietItem = dietGuideRepository.saveItem(draft)

    override fun saveNotice(draft: DietNotice): DietNotice = dietGuideRepository.saveNotice(draft)

    override fun delete(target: DietEntity) = dietGuideRepository.delete(target)

    override fun deferDelete(row: DietEntity) = dietGuideRepository.deferDelete(row)

    override fun undo(entry: PendingDietUndo) = dietGuideRepository.undo(
        PendingDietDelete(entry.id, entry.kind, entry.name, entry.revision, entry.expires),
    )

    override fun orderNotices(ids: List<String>) = dietGuideRepository.orderNotices(ids)

    fun quickAddMinefield(name: String, reaction: String, severity: String): DietItem =
        dietGuideRepository.saveItem(
            DietItem(
                id = newDietId("dit"),
                kind = "minefield",
                name = name,
                safety = "avoid",
                severity = severity,
                reaction = reaction,
            ),
        )

    override fun addCapturedMeal(
        mealType: MealType,
        jpegBytes: ByteArray,
        capturedAt: Long,
        note: String,
        idOverride: String?,
        textCard: Boolean,
    ): MealRecord = mealRepository.addCapturedMeal(
        mealType = mealType,
        jpegBytes = jpegBytes,
        capturedAt = capturedAt,
        note = note,
        idOverride = idOverride,
        textCard = textCard,
    )

    fun saveCapturedPhoto(
        mealType: MealType,
        jpegBytes: ByteArray,
        capturedAt: Long,
        cardId: String?,
    ): MealRecord = if (cardId != null) {
        mealRepository.replaceMealPhoto(cardId, jpegBytes)
    } else {
        mealRepository.addCapturedMeal(
            mealType = mealType,
            jpegBytes = jpegBytes,
            capturedAt = capturedAt,
        )
    }

    fun updateNote(mealId: String, note: String): MealRecord? = mealRepository.updateNote(mealId, note)

    fun updateMeal(mealId: String, mealType: MealType, note: String, capturedAt: Long?): MealRecord? =
        mealRepository.updateMeal(mealId, mealType, note, capturedAt)

    fun deleteMeal(mealId: String): MealRecord? = mealRepository.deleteMeal(mealId)

    fun imageFileFor(record: MealRecord): File? = mealRepository.imageFileFor(record)

    fun saveSymptom(draft: Symptom, remove: Boolean) = symptomRepository.edit(draft, remove)

    override fun compressFile(file: File): Result<ByteArray> = MealImageProcessor.compressFile(file)

    override fun compressUri(context: Context, uri: Uri): Result<ByteArray> = MealImageProcessor.compressUri(context, uri)

    override fun decodeThumbnail(file: File, targetSizePx: Int): Bitmap? =
        MealImageProcessor.decodeThumbnail(file, targetSizePx)

    override fun decodeFullPreview(file: File, maxEdgePx: Int): Bitmap? =
        MealImageProcessor.decodeFullPreview(file, maxEdgePx)

    override fun saveDraft(file: File, bytes: ByteArray) = replaceDurably(file, bytes)
}
