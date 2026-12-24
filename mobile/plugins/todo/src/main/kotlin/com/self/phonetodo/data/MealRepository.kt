package com.self.phonetodo.data

import android.content.Context
import com.self.phonetodo.core.computeMealInputDigest
import com.self.phonetodo.domain.MealEngine
import com.self.phonetodo.model.MEAL_CARD_PREFIX
import com.self.phonetodo.model.MealData
import com.self.phonetodo.model.MealRecord
import com.self.phonetodo.model.MealType
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import java.io.File
import java.time.ZoneId
import java.util.UUID

sealed interface MealLifecycleEvent {
    data class Created(val record: MealRecord) : MealLifecycleEvent
    data class Deleted(val record: MealRecord) : MealLifecycleEvent
}

class MealRepository internal constructor(private val mealsDir: File) {
    constructor(context: Context) : this(File(File(context.filesDir, "phone-todo-data"), "meals"))

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        prettyPrint = true
    }

    private val lock = Any()
    private val imagesDir = File(mealsDir.apply { mkdirs() }, "images").apply { mkdirs() }
    private val store = DurableJsonFile(File(mealsDir, "meals.json"), json, MealData.serializer())

    private val _data = MutableStateFlow(loadInitial())
    val data: StateFlow<MealData> = _data.asStateFlow()

    @Volatile
    var onDataMutated: ((MealRecord?, Boolean) -> Unit)? = null

    @Volatile
    var onMealEvent: ((MealLifecycleEvent) -> Unit)? = null

    @Volatile
    var onMealsSynced: ((List<MealRecord>) -> Unit)? = null

    private fun loadInitial(): MealData = store.load() ?: MealData()

    internal fun cached(hash: String): File {
        require(hash.matches(Regex("[0-9a-f]{64}")))
        return File(imagesDir, "$hash.jpg")
    }
    internal fun cache(hash: String, bytes: ByteArray) = replaceDurably(cached(hash), bytes)
    internal fun driveReplace(expected: MealData, next: MealData) {
        if (expected == next) return
        synchronized(lock) {
            check(_data.value == expected)
            store.write(next)
            _data.value = next
        }
        onDataMutated?.invoke(null, false)
        onMealsSynced?.invoke(next.records)
    }

    fun imageFileFor(record: MealRecord): File? {
        if (record.localImageName.isBlank()) return null
        require(record.localImageName.matches(Regex("[a-zA-Z0-9_-]+[.]jpg")))
        val file = File(imagesDir, record.localImageName)
        return file.takeIf { it.isFile }
    }

    fun addCapturedMeal(
        mealType: MealType,
        jpegBytes: ByteArray,
        capturedAt: Long = System.currentTimeMillis(),
        note: String = "",
        zone: ZoneId = ZoneId.systemDefault(),
        idOverride: String? = null,
        textCard: Boolean = false,
    ): MealRecord {
        require(jpegBytes.isNotEmpty()) { "照片数据为空" }
        val id = MealEngine.sanitizeId(idOverride ?: UUID.randomUUID().toString().replace("-", "").take(10))
        val dateKey = MealEngine.dayKeyOf(capturedAt, zone)
        val original = MealEngine.buildFileStem(mealType, capturedAt, id, zone)
        val stem = if (textCard) MEAL_CARD_PREFIX + original else original
        val localImageName = "$stem.jpg"
        val imageFile = File(imagesDir.apply { mkdirs() }, localImageName)
        val record = MealRecord(
            id = id,
            dateKey = dateKey,
            mealType = mealType.key,
            capturedAt = capturedAt,
            fileStem = stem,
            localImageName = localImageName,
            zone = zone.id,
            note = note.trim(),
            analysis = null,
            updatedAt = capturedAt,
        )
        synchronized(lock) {
            // A retry from the same draft must neither replace a photo nor resurrect a deleted meal.
            _data.value.records.firstOrNull { it.id == id }?.let { existing ->
                check(idOverride != null && existing.deletedAt == null) { "记录已变更，请重新打开" }
                return existing
            }
            replaceDurably(imageFile, jpegBytes)
            val next = _data.value.copy(records = _data.value.records + record)
            store.write(next)
            _data.value = next
        }
        onDataMutated?.invoke(record, true)
        onMealEvent?.invoke(MealLifecycleEvent.Created(record))
        return record
    }

    /** A card may be shared by many records after sync. Never overwrite its cached JPEG. */
    fun attachCardPhoto(
        mealId: String, jpegBytes: ByteArray, now: Long = System.currentTimeMillis(),
    ): MealRecord {
        require(jpegBytes.isNotEmpty()) { "照片数据为空" }
        val saved = synchronized(lock) {
            val current = _data.value
            val row = current.records.firstOrNull { it.id == mealId && it.deletedAt == null }
            check(row != null && row.isTextCard()) { "餐次已变更，请重新打开" }
            val stem = row.fileStem.removePrefix(MEAL_CARD_PREFIX)
            require(stem.matches(Regex("[a-zA-Z0-9_-]+")) && !stem.startsWith(MEAL_CARD_PREFIX))
            val next = row.copy(
                fileStem = stem,
                localImageName = "attached-" + UUID.randomUUID().toString() + ".jpg",
                uploaded = false,
                analysis = null,
                updatedAt = maxOf(now, row.updatedAt + 1L),
            )
            val data = current.copy(records = current.records.map { if (it.id == mealId) next else it })
            val image = File(imagesDir, next.localImageName)
            replaceDurably(image, jpegBytes)
            try {
                store.write(data)
            } catch (failure: Exception) {
                image.delete()
                throw failure
            }
            _data.value = data
            next
        }
        onDataMutated?.invoke(saved, true)
        return saved
    }

    fun replaceMealPhoto(
        mealId: String, jpegBytes: ByteArray, now: Long = System.currentTimeMillis(),
    ): MealRecord {
        require(jpegBytes.isNotEmpty()) { "照片数据为空" }
        var oldLocalName: String? = null
        val saved = synchronized(lock) {
            val current = _data.value
            val row = current.records.firstOrNull { it.id == mealId && it.deletedAt == null }
                ?: error("餐次已变更，请重新打开")
            if (row.isTextCard()) {
                null
            } else {
                oldLocalName = row.localImageName
                val next = row.copy(
                    localImageName = "attached-" + UUID.randomUUID().toString() + ".jpg",
                    uploaded = false,
                    analysis = null,
                    updatedAt = maxOf(now, row.updatedAt + 1L),
                )
                val data = current.copy(records = current.records.map { if (it.id == mealId) next else it })
                val image = File(imagesDir, next.localImageName)
                replaceDurably(image, jpegBytes)
                try {
                    store.write(data)
                } catch (failure: Exception) {
                    image.delete()
                    throw failure
                }
                _data.value = data
                next
            }
        } ?: return attachCardPhoto(mealId, jpegBytes, now)
        oldLocalName?.takeIf { it.isNotBlank() && !it.matches(Regex("[a-f0-9]{64}[.]jpg")) }?.let {
            runCatching { File(imagesDir, it).delete() }
        }
        onDataMutated?.invoke(saved, true)
        return saved
    }

    fun updateMeal(
        mealId: String,
        mealType: MealType,
        note: String,
        capturedAt: Long? = null,
        now: Long = System.currentTimeMillis(),
    ): MealRecord? {
        val trimmed = note.trim()
        val updated = synchronized(lock) {
            val current = _data.value.records.firstOrNull { it.id == mealId && it.deletedAt == null }
                ?: return null
            val nextCapturedAt = capturedAt ?: current.capturedAt
            val zone = runCatching { ZoneId.of(current.zone) }.getOrElse { ZoneId.systemDefault() }
            val nextDateKey = if (capturedAt != null) MealEngine.dayKeyOf(nextCapturedAt, zone) else current.dateKey
            if (current.mealType == mealType.key && current.note == trimmed && current.capturedAt == nextCapturedAt) return current
            val noteChanged = current.note != trimmed
            val imageStem = current.localImageName.removeSuffix(".jpg")
            val hasPhotoHash = imageStem.matches(Regex("[a-f0-9]{64}"))
            val expectedDigest = if (hasPhotoHash) computeMealInputDigest(imageStem, trimmed) else null
            val nextRecord = current.copy(
                mealType = mealType.key,
                note = trimmed,
                capturedAt = nextCapturedAt,
                dateKey = nextDateKey,
                uploaded = false,
                analysis = if (!noteChanged) current.analysis else current.analysis?.takeIf {
                    it.inputVersion == null || it.confirmed || (expectedDigest != null && it.inputVersion == expectedDigest)
                },
                updatedAt = maxOf(now, current.updatedAt + 1),
            )
            val next = _data.value.copy(
                records = _data.value.records.map { if (it.id == mealId) nextRecord else it },
            )
            store.write(next)
            _data.value = next
            nextRecord
        }
        onDataMutated?.invoke(updated, true)
        return updated
    }

    fun updateNote(
        mealId: String,
        note: String,
        now: Long = System.currentTimeMillis(),
    ): MealRecord? {
        val trimmed = note.trim()
        val updated = synchronized(lock) {
            val current = _data.value.records.firstOrNull { it.id == mealId && it.deletedAt == null }
                ?: return null
            if (current.note == trimmed) return current
            val imageStem = current.localImageName.removeSuffix(".jpg")
            val hasPhotoHash = imageStem.matches(Regex("[a-f0-9]{64}"))
            val expectedDigest = if (hasPhotoHash) computeMealInputDigest(imageStem, trimmed) else null
            val nextRecord = current.copy(
                note = trimmed,
                uploaded = false,
                analysis = current.analysis?.takeIf {
                    it.inputVersion == null || it.confirmed || (expectedDigest != null && it.inputVersion == expectedDigest)
                },
                updatedAt = maxOf(now, current.updatedAt + 1),
            )
            val next = _data.value.copy(
                records = _data.value.records.map { if (it.id == mealId) nextRecord else it },
            )
            store.write(next)
            _data.value = next
            nextRecord
        }
        onDataMutated?.invoke(updated, true)
        return updated
    }

    fun deleteMeal(
        mealId: String,
        now: Long = System.currentTimeMillis(),
    ): MealRecord? {
        val deleted = synchronized(lock) {
            val current = _data.value.records.firstOrNull { it.id == mealId && it.deletedAt == null }
                ?: return null
            val stamp = maxOf(now, current.updatedAt + 1)
            val nextRecord = current.copy(deletedAt = stamp, updatedAt = stamp)
            val next = _data.value.copy(
                records = _data.value.records.map { if (it.id == mealId) nextRecord else it },
            )
            store.write(next)
            _data.value = next
            if (current.localImageName.isNotBlank() && !current.localImageName.matches(Regex("[a-f0-9]{64}[.]jpg"))) {
                runCatching { File(imagesDir, current.localImageName).delete() }
            }
            nextRecord
        }
        onDataMutated?.invoke(deleted, false)
        onMealEvent?.invoke(MealLifecycleEvent.Deleted(deleted))
        return deleted
    }
}
