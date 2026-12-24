package com.self.phonetodo.coordinators

import com.self.phonetodo.model.DietEntity
import com.self.phonetodo.model.DietItem
import com.self.phonetodo.model.DietNotice
import com.self.phonetodo.model.DietRecipe
import com.self.phonetodo.model.MealRecord
import com.self.phonetodo.model.MealType
import kotlinx.coroutines.flow.StateFlow

data class PendingDietUndo(
    val id: String,
    val kind: String,
    val name: String,
    val revision: Long,
    val expires: Long,
)

interface DietGuideActions {
    val undoable: StateFlow<List<PendingDietUndo>>
    fun saveRecipe(draft: DietRecipe): DietRecipe
    fun saveItem(draft: DietItem): DietItem
    fun saveNotice(draft: DietNotice): DietNotice
    fun delete(target: DietEntity)
    fun deferDelete(row: DietEntity)
    fun undo(entry: PendingDietUndo)
    fun orderNotices(ids: List<String>)
}

interface MealActions {
    fun addCapturedMeal(
        mealType: MealType,
        jpegBytes: ByteArray,
        capturedAt: Long,
        note: String,
        idOverride: String?,
        textCard: Boolean,
    ): MealRecord
}
