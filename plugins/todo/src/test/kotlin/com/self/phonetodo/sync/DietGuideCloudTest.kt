package com.self.phonetodo.sync

import com.self.phonetodo.data.DietGuideRepository
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*
import com.self.toolbox.pluginapi.CloudFiles
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class DietGuideCloudTest {
    @get:Rule val dirs = TemporaryFolder()
    private val fixture get() = Json.parseToJsonElement(File("contract/drive/diet.json").readText()).jsonObject
    private val repo by lazy { DietGuideRepository(dirs.newFolder()) }
    private val cloud by lazy { DietGuideCloud { repo } }
    private val files = object : CloudFiles {
        override fun names(): Set<String> = error("diet does not enumerate photos")
        override fun read(name: String): ByteArray = error("unexpected read")
        override fun put(name: String, bytes: ByteArray) = error("unexpected upload")
        override fun checkActive() {}
    }
    private fun merge(a: JsonObject, vararg others: JsonObject) = cloud.reconcile(a, others.toList(), false, files, null)
    private fun receive(input: JsonObject) {
        val before = cloud.snapshot()
        cloud.apply(before, merge(before, input)) {}
    }

    @Test fun fixturePreservesAllFieldsAndOrderAndDoesNotPublishPrivateTextInDetails() {
        receive(fixture)
        assertEquals(fixture.toString(), cloud.snapshot().toString())
        val details = cloud.details(cloud.snapshot()).single().toString()
        val data = repo.data.value
        assertFalse(details.contains(data.manuals.single().title))
        assertFalse(details.contains(data.activeNotices().single().text))
        assertFalse(details.contains("example.org"))
        assertFalse(details.contains("confirmedAt"))
        assertEquals("pending", data.items.first().tolerance)
        assertEquals("01", data.recipes.single().extra!!.number)
        assertEquals(setOf("i1","s1"), DietLibrary(data).linked(data.recipes.single()))
        assertEquals(setOf("i2"), DietLibrary(data).linked(data.recipes.single(), true))
    }

    @Test fun productionReplicaExportsEditedAndDeletedRowsAndChecks() {
        receive(fixture)
        val data = repo.data.value
        val i = data.items.first()
        val r = data.recipes.single()
        repo.saveItem(i.copy(note = "手机虚构备注", safety = "safe", extra = i.extra!!.copy(pending = false)), 401)
        repo.saveRecipe(r.copy(note = "手机虚构份量调整", pinned = true), 402)
        val other = repo.saveItem(DietItem("mobile_removed", name = "虚构待删"), 403)
        repo.delete(other, 404)
        val notice = data.activeNotices().single()
        assertTrue(repo.confirm(notice, "2026-12-19", MealType.DINNER, 405))
        assertFalse(repo.confirm(notice, "2026-12-19", MealType.DINNER, 406))
        val export = cloud.snapshot()
        assertEquals(export, merge(export, fixture, export))
        assertEquals(export, merge(fixture, export))
        assertEquals(export, merge(export, export))
        val target = DietGuideRepository(dirs.newFolder())
        val otherCloud = DietGuideCloud { target }
        otherCloud.apply(otherCloud.snapshot(), export) {}
        assertEquals(export, otherCloud.snapshot())
        val dir = File("build/diet-evidence").apply { mkdirs() }
        File(dir, "mobile-export.json").writeText(export.toString() + "\n")
    }

    @Test fun productionReplicaReadsOptionalDesktopExchange() {
        val dir = File("build/diet-evidence")
        val sample = File(dir, "desktop-export.json")
        val doc = if (sample.isFile) Json.parseToJsonElement(sample.readText()).jsonObject else fixture
        receive(doc)
        val roundTrip = cloud.snapshot()
        assertEquals(doc.toString(), roundTrip.toString())
        assertEquals(roundTrip, merge(roundTrip, doc))
        assertEquals(merge(fixture, doc), merge(doc, fixture))
        assertTrue(repo.data.value.recipes.any { it.extra?.parts?.isNotEmpty() == true })
        assertTrue(repo.data.value.checks.isNotEmpty())
        if (sample.isFile) File(dir, "desktop-readback.json").writeText(roundTrip.toString() + "\n")
    }

    @Test fun newerLegacyRowsInheritExtensionsAndAbsentArraysAreNotDeletes() {
        val legacy = Json.parseToJsonElement("""{"version":1,"items":[{"id":"i1","name":"旧端","updatedAt":450}],
            "recipes":[{"id":"r1","name":"旧食谱","updatedAt":500}]}""").jsonObject
        receive(fixture)
        receive(legacy)
        val data = repo.data.value
        assertEquals("旧端", data.items.first().name)
        assertEquals("safe", data.items.first().tolerance)
        assertEquals("例用", data.items.first().extra!!.usage)
        assertEquals("01", data.recipes.single().extra!!.number)
        assertEquals(2, data.notices.size)
        assertEquals(1, data.manuals.size)
        assertEquals(1, data.checks.size)
        assertEquals(cloud.snapshot(), merge(legacy, fixture))
        val restore = cloud.reconcile(cloud.snapshot(), listOf(fixture), false, files, legacy)
        assertEquals(merge(legacy), restore)
        assertTrue(restore.getValue("checks").jsonArray.isEmpty())
    }

    @Test fun offlineEditsConvergeWithTombstonesChecksAndUtf16TieBreaks() {
        receive(fixture)
        val stale = repo.data.value.items.first()
        val other = Json.parseToJsonElement("""{"version":1,"items":[{"id":"i1","name":"甲","updatedAt":200,"deletedAt":200}],
            "checks":[{"noticeId":"n1","dateKey":"2026-12-18","meal":"lunch","confirmedAt":350},
            {"noticeId":"n1","dateKey":"2026-12-19","meal":"lunch","confirmedAt":210}],
            "notices":[{"id":"n1","text":"高","updatedAt":200}]}""").jsonObject
        receive(other)
        val merged = cloud.snapshot()
        assertEquals(merged, merge(other, fixture))
        assertEquals(merged, merge(merged, other, fixture))
        assertNotNull(repo.data.value.items.first().deletedAt)
        assertEquals("高", repo.data.value.activeNotices().single().text)
        assertEquals(listOf(350L, 210L), repo.data.value.checks.map { it.confirmedAt })
        assertTrue(runCatching { repo.saveItem(stale) }.isFailure)
        assertTrue(runCatching { cloud.apply(fixture, other) {} }.isFailure)
    }

    @Test fun disconnectedNoticeEditsMergeByTimeAndDeletionWinsAtSameTime() {
        receive(fixture)
        val local = repo.saveNotice(repo.data.value.activeNotices().single().copy(text = "手机", enabled = false), 600)
        val earlier = Json.parseToJsonElement("""{"version":1,"notices":[{"id":"n1","text":"另一端","updatedAt":599}]}""").jsonObject
        receive(earlier)
        assertEquals(local, repo.data.value.activeNotices().single())
        val before = cloud.snapshot()
        val deleted = Json.parseToJsonElement("""{"version":1,"notices":[{"id":"n1","text":"另一端","updatedAt":600,"deletedAt":600}]}""").jsonObject
        receive(deleted)
        assertTrue(repo.data.value.activeNotices().isEmpty())
        assertEquals(merge(deleted, before), cloud.snapshot())
        assertEquals(merge(before, deleted, earlier), cloud.snapshot())
        assertTrue(runCatching { repo.saveNotice(local) }.isFailure)
    }

    @Test fun invalidKnownFieldsStopPublication() {
        val input = fixture.toString()
        listOf(
            input.replaceFirst("\"version\":1", "\"version\":\"1\""),
            input.replaceFirst("\"createdAt\":100", "\"createdAt\":9007199254740992"),
            input.replaceFirst("\"updatedAt\":200", "\"updatedAt\":\"200\""),
            input.replaceFirst("\"ingredient\"", "\"other\""),
            input.replaceFirst("\"12:15\"", "\"25:99\""),
            input.replaceFirst("\"2026-12-18\"", "\"2026-02-30\""),
            input.replaceFirst("\"record\"", "\"other\""),
            input.replaceFirst("\"itemId\":\"i1\"", "\"itemId\":\"../x\""),
        ).forEachIndexed { index, text ->
            assertNotEquals(input, text)
            assertTrue("invalid input $index", runCatching { merge(Json.parseToJsonElement(text).jsonObject) }.isFailure)
        }
    }

    @Test fun personalEditsRetainOpaqueImportBaselinesAndDetailsAcrossReload() {
        val dir = dirs.newFolder()
        val local = DietGuideRepository(dir)
        val snapshot = Json.parseToJsonElement(fixture.toString().replace("\"base\":\"\"", "\"base\":\"test-source\"")).jsonObject
        val service = DietGuideCloud { local }
        service.apply(service.snapshot(), snapshot) {}
        val data = local.data.value
        local.saveItem(data.items.first().copy(safeAmount = "生重 40 克，熟重 38 克"))
        local.saveRecipe(data.recipes.single().copy(steps = "1. 摆盘"))
        local.saveNotice(data.activeNotices().single().copy(pinned = false))
        val reloaded = DietGuideRepository(dir).data.value
        assertEquals("test-source", reloaded.items.first().extra?.base)
        assertEquals("test-source", reloaded.recipes.single().extra?.base)
        assertEquals("test-source", reloaded.activeNotices().single().base)
        assertEquals("15 克", reloaded.recipes.single().extra!!.parts.first().amount)
        assertTrue(reloaded.items.first().safeAmount.contains("40"))
        assertEquals(data.manuals, reloaded.manuals)
    }
}
