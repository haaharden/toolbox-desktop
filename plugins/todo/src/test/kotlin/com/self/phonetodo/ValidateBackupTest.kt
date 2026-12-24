package com.self.phonetodo

import com.self.phonetodo.data.MealRepository
import com.self.phonetodo.data.RewardRepository
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.data.validateTodoBackup
import com.self.phonetodo.model.MealType
import com.self.toolbox.pluginapi.cloudHash
import java.io.File
import java.nio.charset.CharacterCodingException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ValidateBackupTest {
    @get:Rule val temp = TemporaryFolder()
    private val dir get() = File(temp.root, "phone-todo-data")

    private fun put(path: String, text: String) = File(dir, path).apply {
        parentFile!!.mkdirs()
        writeText(text)
    }

    private fun snapshot() = temp.root.walkTopDown().associate {
        it.relativeTo(temp.root).path to if (it.isFile) cloudHash(it.readBytes()) else null
    }

    private fun validate(valid: Boolean) {
        val before = snapshot()
        val failure = runCatching { validateTodoBackup(temp.root) }.exceptionOrNull()
        assertEquals(before, snapshot())
        if (valid) assertEquals(null, failure)
        else assertTrue("Expected invalid backup, got $failure", failure is IllegalArgumentException || failure is CharacterCodingException)
    }

    @Test fun requiresBusinessDataNotSettingsHistoryOrAnUnrelatedObject() {
        validate(false)
        put("settings.json", "{}")
        validate(false)
        put("data.json.bak", """{"todos":[]}""")
        put("backups/data_123.json", """{"todos":[]}""")
        validate(false)
        for (document in listOf("", "{}", """{"other":1}""", """{"todos":{}}""", """{"todos":[],"extra":oops}""")) {
            put("data.json", document)
            validate(false)
        }
        put("data.json", """{"version":2,"todos":[],"future":true}""")
        validate(true)
    }

    @Test fun requiresPayloadAndSupportedVersionInEachBusinessDocument() {
        put("data.json", """{"version":2}""")
        validate(false)
        put("data.json", """{"version":2,"inboxCollapsed":true,"memoLastTidiedAt":123}""")
        validate(false)
        RewardRepository(dir)
        for ((path, field) in mapOf(
            "data.json" to "plans",
            "rewards.json" to "ledger",
            "thoughts.json" to "thoughts",
            "journals.json" to "dailyCheckins",
            "symptoms/symptoms.json" to "records",
            "diet/diet-guide.json" to "manuals",
            "articles/articles.json" to "links",
            "meals/meals.json" to "records",
        )) {
            put(path, """{"version":1}""")
            validate(false)
            for (version in listOf(0, 999)) {
                put(path, """{"version":$version,"$field":[]}""")
                validate(false)
            }
            put(path, """{"version":1,"$field":[]}""")
            validate(true)
        }
    }

    @Test fun ignoresOnlyAbandonedWriterTempsWithoutPromotingOrDeletingThem() {
        put("data.json.123.tmp", """{"todos":[]}""")
        validate(false)
        TodoRepository(dir).addTodo("test")
        for (path in listOf(
            "data.json.bak.123.tmp", "pending-commit.json.123.tmp", "diet/pending-commit.json.123.tmp",
            "meals/meals.json.123.tmp", "meals/images/attached-original.jpg.123.tmp",
            "articles/${"a".repeat(64)}.png.123.tmp", "backups/data_20260101_120000.json.123.tmp",
        )) put(path, "partial")
        validate(true)
        put("pending-commit.json", "{}")
        validate(false)
    }

    @Test fun validatesTheCommittedViewWithoutReplayingOrEditingTheSafetyCopy() {
        put("data.json", "broken")
        val pending = put("pending-commit.json", """{"data.json":"{\"todos\":[]}","rewards.json":"{\"ledger\":[]}"}""")
        put("diet/pending-commit.json", """{"diet-guide.json":"{\"items\":[]}","undo.json":"{\"rows\":[]}"}""")
        validate(true)
        assertEquals("broken", File(dir, "data.json").readText())
        assertTrue(!File(dir, "rewards.json").exists())
        pending.writeText("""{"data.json":"{\"todos\":[]}","rewards.json":"{}"}""")
        validate(false)
        pending.writeText("""{"data.json":"{\"todos\":[]}","../rewards.json":"{\"ledger\":[]}"}""")
        validate(false)
        pending.writeText("""{"journals.json":"{\"entries\":[]}","rewards.json":"{\"ledger\":[]}"}""")
        validate(false) // data.json is no longer superseded
        put("data.json", """{"todos":[]}""")
        validate(true)
        put("diet/pending-commit.json", pending.readText())
        validate(false)
    }

    @Test fun actualStoresAllowLazyTodoCreationAndLocalCardImages() {
        RewardRepository(dir)
        validate(true)
        TodoRepository(dir).addTodo("test")
        val meals = MealRepository(File(dir, "meals"))
        val row = meals.addCapturedMeal(MealType.LUNCH, byteArrayOf(1), textCard = true)
        validate(true)
        val image = requireNotNull(meals.imageFileFor(row))
        image.writeBytes(byteArrayOf())
        validate(false)
        assertTrue(image.delete())
        validate(false)
    }

    @Test fun refusesUnfinishedWritesAndCorruptOptionalStoresWithoutRecovery() {
        put("thoughts.json", """{"thoughts":[]}""")
        for (path in listOf(
            "pending-commit.json", "diet/pending-commit.json", "unknown.123.tmp",
            "meals/meals.json.bad.tmp", "diet/data.json.123.tmp",
        )) {
            val marker = put(path, "{}")
            validate(false)
            assertTrue(marker.delete())
        }
        for ((path, bad) in mapOf(
            "settings.json" to """{"themeMode":"bad"}""",
            "five-minute-startup.json" to "{}",
            "diet/undo.json" to """{"rows":[{}]}""",
            "symptoms/symptoms.json" to """{"version":1,"records":[],"unknown":true}""",
            "journals.json" to """{"entries":[]} {}""",
            "diet/diet-guide.json" to """{"items":false}""",
        )) {
            val file = put(path, bad)
            validate(false)
            assertTrue(file.delete())
        }
        put("diet/undo.json", """{"rows":[{"id":"a","kind":"notice","name":"n","revision":1,"expires":2}]}""")
        put("five-minute-startup.json", """{"todoId":"a","startedAt":1}""")
        validate(true)
        put("settings.json", "").writeBytes("{\"extra\":\"".toByteArray() + byteArrayOf(-1) + "\"}".toByteArray())
        validate(false)
    }

    @Test fun articleCachesMayBeAbsentButCannotBeSubstituted() {
        val hash = cloudHash(byteArrayOf(1))
        fun article(name: String) = put("articles/articles.json", """{"articles":[
            {"id":"a","title":"t","contentMarkdown":"body","assets":["$name"]}
        ]}""")
        article("../$hash.png")
        validate(false)
        article("$hash.png")
        validate(true)
        val cache = File(dir, "articles/$hash.png")
        cache.writeBytes(byteArrayOf(1))
        validate(true)
        cache.writeBytes(byteArrayOf(2))
        validate(false)
    }

    @Test fun mealDigestSurvivesMetadataEditsButLocalNamesNeedOriginals() {
        val jpeg = byteArrayOf(-1, -40, 1, -1, -39)
        val hash = cloudHash(jpeg)
        fun meal(name: String, extra: String = "") = put("meals/meals.json", """{"records":[
            {"id":"m","dateKey":"2026-01-01","mealType":"lunch","capturedAt":1,
             "fileStem":"lunch-1200-m","localImageName":"$name"$extra}
        ]}""")
        meal("$hash.jpg")
        validate(true)
        val cache = put("meals/images/$hash.jpg", "wrong")
        validate(false)
        cache.writeBytes(jpeg)
        validate(true)
        meal("../$hash.jpg")
        validate(false)
        meal("attached-original.jpg")
        validate(false)
        meal("attached-original.jpg", ",\"deletedAt\":2")
        validate(true)
        meal("", ",\"uploaded\":true")
        validate(true)
    }
}
