package com.self.phonetodo.sync

import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.domain.MealEngine
import com.self.phonetodo.model.*
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.cloudHash
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId
import javax.imageio.ImageIO

class MealCardRoundTripTest {
    @get:Rule val temp = TemporaryFolder()
    private val zone = ZoneId.of("Asia/Shanghai")
    private val at = LocalDateTime.parse("2026-12-19T12:00").atZone(zone).toInstant().toEpochMilli()
    private val output = File("build/diet-evidence")
    private val blobs = mutableMapOf<String, ByteArray>()
    private val files = object : CloudFiles {
        override fun names() = blobs.keys.toSet()
        override fun put(name: String, bytes: ByteArray) {
            assertEquals("b-" + cloudHash(bytes), name)
            blobs[name] = bytes
        }
        override fun read(name: String) = blobs.getValue(name)
        override fun checkActive() {}
    }

    private fun jpeg(label: String): ByteArray {
        val image = BufferedImage(360, 160, BufferedImage.TYPE_INT_RGB)
        val g = image.createGraphics()
        g.color = java.awt.Color.WHITE
        g.drawString(label, 40, 80)
        g.dispose()
        return ByteArrayOutputStream().apply { ImageIO.write(image, "jpg", this) }.toByteArray()
    }

    private fun sync(repo: MealRepository, vararg others: JsonObject): JsonObject {
        val cloud = MealCloud { repo }
        val before = cloud.snapshot()
        val next = cloud.reconcile(before, others.toList(), false, files, null)
        cloud.apply(before, next) {}
        assertEquals(next, cloud.snapshot())
        return next
    }

    @Test fun cardEditsSurviveSyncThenAttachingPhotoRemovesMarkerWithoutDuplicatingMeal() {
        val source = MealRepository(temp.newFolder())
        val targetDir = temp.newFolder()
        val realPhoto = jpeg("synthetic attachment")
        val card = File(output, "meal-card.jpg").takeIf { it.isFile }?.readBytes() ?: jpeg("TEXT ONLY - no photo")
        val normal = source.addCapturedMeal(MealType.BREAKFAST, jpeg("ordinary test photo"), at - 14_400_000,
            "虚构早餐", zone, idOverride = "regular")
        val row = source.addCapturedMeal(MealType.LUNCH, card, at, "星豆小碗", zone, idOverride = "synthetic", textCard = true)
        val expected = MealEngine.buildFileStem(MealType.LUNCH, at, row.id, zone)
        assertEquals("card-$expected", row.fileStem)
        assertFalse(normal.isTextCard())
        assertTrue(source.updateNote(row.id, "星豆小碗\n星豆 15 克", at + 100)!!.isTextCard())
        val before = sync(source)
        val target = MealRepository(targetDir)
        assertEquals(before, sync(target, before))
        val imported = MealRepository(targetDir).data.value.records.single { it.id == row.id }
        assertTrue(imported.isTextCard())
        assertArrayEquals(card, target.imageFileFor(imported)!!.readBytes())
        val edited = target.updateNote(row.id, "星豆小碗\n星豆 16 克", at + 200)!!
        assertEquals("card-$expected", edited.fileStem)
        val cardHead = sync(target, before)
        assertEquals(cardHead, sync(source, cardHead))
        val attached = target.attachCardPhoto(row.id, realPhoto, at + 300)
        assertEquals(expected, attached.fileStem)
        assertFalse(attached.isTextCard())
        assertFalse(attached.uploaded)
        assertEquals(row.capturedAt, attached.capturedAt)
        assertEquals(edited.note, attached.note)
        assertEquals(row.dateKey, attached.dateKey)
        assertNull(attached.analysis)
        assertTrue(runCatching { target.attachCardPhoto(row.id, card) }.isFailure)
        assertTrue(runCatching { target.attachCardPhoto(normal.id, card) }.isFailure)
        val photoHead = sync(target, cardHead)
        assertEquals(photoHead, sync(source, photoHead, before))
        assertEquals(photoHead, sync(target, cardHead, photoHead))
        assertEquals(2, source.data.value.activeRecords().size)
        val restored = source.data.value.records.single { it.id == row.id }
        assertFalse(restored.isTextCard())
        assertArrayEquals(realPhoto, source.imageFileFor(restored)!!.readBytes())
        assertEquals(normal.fileStem, target.data.value.records.single { it.id == normal.id }.fileStem)
        assertEquals(3, blobs.size)
        output.mkdirs()
        File(output, "mobile-meals-card.json").writeText(cardHead.toString() + "\n")
        File(output, "mobile-meals-photo.json").writeText(photoHead.toString() + "\n")
        fun exportSingle(doc: JsonObject, name: String) {
            val record = doc.getValue("records").jsonArray.single { it.jsonObject["id"] == JsonPrimitive(row.id) }
            val snapshot = buildJsonObject {
                put("version", 1)
                put("records", JsonArray(listOf(record)))
            }
            assertEquals(snapshot, sync(MealRepository(temp.newFolder()), snapshot))
            File(output, "$name.json").writeText(snapshot.toString() + "\n")
            File(output, "$name.jpg").writeBytes(blobs.getValue("b-" + record.jsonObject.getValue("hash").jsonPrimitive.content))
        }
        exportSingle(cardHead, "mobile-card")
        exportSingle(photoHead, "mobile-photo")
    }

    @Test fun readCardFromOtherClientEditAndReplaceWithoutChangingItsIdentity() {
        val external = File(output, "desktop-card.json")
        val doc = if (external.isFile) {
            val bytes = File(output, "desktop-card.jpg").readBytes()
            assertNotNull(ImageIO.read(bytes.inputStream()))
            blobs["b-" + cloudHash(bytes)] = bytes
            Json.parseToJsonElement(external.readText()).jsonObject
        } else {
            val other = MealRepository(temp.newFolder())
            other.addCapturedMeal(MealType.DINNER, jpeg("card"), at, note = "合成", textCard = true)
            sync(other)
        }
        val dir = temp.newFolder()
        val target = MealRepository(dir)
        assertEquals(doc, sync(target, doc))
        val first = target.data.value.activeRecords().single()
        assertTrue(first.isTextCard())
        val edited = target.updateNote(first.id, first.note + " · 手机编辑", first.updatedAt + 1)!!
        val noteHead = sync(target, doc)
        assertEquals(first.fileStem, edited.fileStem)
        assertEquals(first.fileStem, MealRepository(dir).data.value.records.single().fileStem)
        val photo = jpeg("new synthetic attachment after desktop card")
        target.attachCardPhoto(first.id, photo, first.updatedAt + 2)
        val photoHead = sync(target, doc, noteHead)
        val receiver = MealRepository(temp.newFolder())
        assertEquals(photoHead, sync(receiver, noteHead, doc, photoHead))
        val after = receiver.data.value.activeRecords().single()
        assertEquals(first.id, after.id)
        assertEquals(first.fileStem.removePrefix("card-"), after.fileStem)
        assertFalse(after.isTextCard())
        assertEquals(edited.note, after.note)
        assertEquals(first.dateKey, after.dateKey)
        assertEquals(first.capturedAt, after.capturedAt)
        assertArrayEquals(photo, receiver.imageFileFor(after)!!.readBytes())
        if (external.isFile) {
            File(output, "desktop-card-edited.json").writeText(noteHead.toString() + "\n")
            File(output, "desktop-card-attached.json").writeText(photoHead.toString() + "\n")
            File(output, "desktop-card-attached.jpg").writeBytes(photo)
        }
    }

    @Test fun supplementCannotResurrectDeletedCardOrInheritPriorAnalysis() {
        val repo = MealRepository(temp.newFolder())
        val card = repo.addCapturedMeal(MealType.DINNER, jpeg("card"), at, textCard = true)
        val data = repo.data.value
        repo.driveReplace(data, data.copy(records = listOf(card.copy(analysis = MealAnalysis(confirmed = true)))))
        val replaced = repo.attachCardPhoto(card.id, jpeg("photo"), at - 100)
        assertTrue(replaced.updatedAt > card.updatedAt)
        assertNull(replaced.analysis)
        val removed = repo.addCapturedMeal(MealType.SNACK, jpeg("card"), at, textCard = true)
        repo.deleteMeal(removed.id)
        assertTrue(runCatching { repo.attachCardPhoto(removed.id, jpeg("discard")) }.isFailure)
        assertEquals(1, repo.data.value.activeRecords().size)
    }
}
