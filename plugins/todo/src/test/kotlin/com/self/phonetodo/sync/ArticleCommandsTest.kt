package com.self.phonetodo.sync

import com.self.phonetodo.data.ArticleRepository
import com.self.toolbox.pluginapi.CloudFiles
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

class ArticleCommandsTest {
    private val emptyFiles = object : CloudFiles {
        override fun checkActive() {}
        override fun names(): Set<String> = emptySet()
        override fun read(name: String): ByteArray = error("unexpected read: $name")
        override fun put(name: String, bytes: ByteArray) = error("unexpected put: $name")
        override fun recover(name: String): ByteArray? = null
        override fun protect(name: String, bytes: ByteArray) {}
    }

    @Test
    fun submitDeleteAndReconcileCommandsWithLegacyFallback() {
        val dir = Files.createTempDirectory("article-cmd-test").toFile()
        try {
            val repo = ArticleRepository(dir)
            val created = repo.submitCommand("", "https://x.com/thedankoe/status/2010751592346030461", now = 1000L)
            assertEquals("pending", created.status)
            assertTrue(created.instruction.isNotEmpty())
            assertEquals("https://x.com/thedankoe/status/2010751592346030461", created.url)

            val cloud = ArticleCloud { repo }
            val localSnap = cloud.snapshot()

            // Legacy head without "commands" field must decode cleanly and keep local command
            val legacyHead: JsonObject = buildJsonObject {
                put("version", 1)
                put("articles", Json.encodeToJsonElement(emptyList<String>()))
            }
            val mergedLegacy = cloud.reconcile(localSnap, listOf(legacyHead), first = false, files = emptyFiles, restore = null)
            cloud.apply(localSnap, mergedLegacy) {}
            assertEquals(1, repo.data.value.activeCommands().size)

            // Remote bot marks command done with newer updatedAt
            val remoteDoneRepo = ArticleRepository(Files.createTempDirectory("article-cmd-remote").toFile())
            val doneCmd = created.copy(status = "done", result = "已收录并译成中文", updatedAt = 2000L, completedAt = 2000L)
            remoteDoneRepo.driveReplace(
                remoteDoneRepo.data.value,
                remoteDoneRepo.data.value.copy(commands = listOf(doneCmd)),
            )
            val remoteSnap = ArticleCloud { remoteDoneRepo }.snapshot()
            val beforeSnap = cloud.snapshot()
            val mergedDone = cloud.reconcile(beforeSnap, listOf(remoteSnap), first = false, files = emptyFiles, restore = null)
            cloud.apply(beforeSnap, mergedDone) {}

            val latest = repo.data.value.activeCommands().single()
            assertEquals("done", latest.status)
            assertEquals("已收录并译成中文", latest.result)

            assertTrue(repo.deleteCommand(created.id, now = 3000L))
            assertTrue(repo.data.value.activeCommands().isEmpty())

            // Verify decoupled article progress & entity links persistence and cloud reconciliation
            val art = repo.addArticle(title = "Long Read", contentMarkdown = "Paragraph 1\n\nParagraph 2", now = 4000L)
            assertEquals(0.0, repo.data.value.effectiveProgress(art).first, 0.0001)
            assertTrue(repo.setReadProgress(art.id, 0.6254, anchor = "p2", now = 4500L))
            val updatedArt = repo.data.value.activeArticles().single()
            assertEquals(4000L, updatedArt.updatedAt) // Decoupled: Article.updatedAt untouched!
            assertEquals(0.6254, repo.data.value.effectiveProgress(updatedArt).first, 0.0001)
            val link = repo.saveLink("article", art.id, "thought", "th_1", "references", note = "要点", now = 4600L)
            assertEquals(1, repo.data.value.activeLinks().size)
            assertTrue(repo.deleteLink(link.id, now = 4700L))
            assertTrue(repo.data.value.activeLinks().isEmpty())
            val snapAfterProgress = cloud.snapshot()
            val mergedSelf = cloud.reconcile(snapAfterProgress, emptyList(), first = false, files = emptyFiles, restore = null)
            assertEquals(snapAfterProgress, mergedSelf)
        } finally {
            dir.deleteRecursively()
        }
    }
}
