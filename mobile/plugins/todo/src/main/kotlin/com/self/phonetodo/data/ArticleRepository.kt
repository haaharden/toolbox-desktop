package com.self.phonetodo.data

import android.content.Context
import com.self.phonetodo.core.EntityLink
import com.self.phonetodo.model.Article
import com.self.phonetodo.model.ArticleData
import com.self.phonetodo.model.ArticleProgress
import com.self.phonetodo.model.BotCommand
import com.self.phonetodo.model.estimateArticleReadingMinutes
import com.self.phonetodo.model.isValidArticleAssetName
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import java.io.File
import java.util.UUID

class ArticleRepository internal constructor(private val articlesDir: File) {
    constructor(context: Context) : this(File(File(context.filesDir, "phone-todo-data"), "articles"))

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        prettyPrint = true
    }

    private val lock = Any()
    private val store = DurableJsonFile(File(articlesDir.apply { mkdirs() }, "articles.json"), json, ArticleData.serializer())

    private val _data = MutableStateFlow(loadInitial())
    val data: StateFlow<ArticleData> = _data.asStateFlow()

    @Volatile
    var onDataMutated: ((Boolean) -> Unit)? = null

    private fun loadInitial(): ArticleData = store.load() ?: ArticleData()

    internal fun cached(assetName: String): File {
        require(isValidArticleAssetName(assetName))
        return File(articlesDir.apply { mkdirs() }, assetName)
    }

    internal fun cache(assetName: String, bytes: ByteArray) = replaceDurably(cached(assetName), bytes)

    fun assetFile(assetName: String): File? {
        if (!isValidArticleAssetName(assetName)) return null
        val file = File(articlesDir, assetName)
        return file.takeIf { it.isFile }
    }

    internal fun driveReplace(expected: ArticleData, next: ArticleData) {
        if (expected == next) return
        synchronized(lock) {
            check(_data.value == expected)
            store.write(next)
            _data.value = next
        }
        onDataMutated?.invoke(false)
    }

    fun setRead(articleId: String, read: Boolean, now: Long = System.currentTimeMillis()): Boolean {
        val changed = synchronized(lock) {
            val current = _data.value.articles.firstOrNull { it.id == articleId && it.deletedAt == null }
                ?: return false
            if (current.read == read) return false
            val stamp = maxOf(now, current.updatedAt + 1)
            val next = _data.value.copy(
                articles = _data.value.articles.map {
                    if (it.id == articleId) it.copy(read = read, updatedAt = stamp) else it
                },
            )
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }

    fun setReadProgress(
        articleId: String,
        progress: Double,
        anchor: String = "",
        now: Long = System.currentTimeMillis(),
    ): Boolean {
        if (!progress.isFinite()) return false
        val clamped = kotlin.math.round(progress.coerceIn(0.0, 1.0) * 10000.0) / 10000.0
        val cleanAnchor = anchor.trim()
        val changed = synchronized(lock) {
            val currentArticle = _data.value.articles.firstOrNull { it.id == articleId && it.deletedAt == null }
                ?: return false
            val existing = _data.value.progresses.firstOrNull { it.articleId == articleId }
            val prevProgress = existing?.progress ?: currentArticle.readProgress
            if (kotlin.math.abs(prevProgress - clamped) < 0.01 && clamped > 0.0 && clamped < 1.0 && (existing?.anchor ?: "") == cleanAnchor) {
                return false
            }
            if (existing != null && existing.progress == clamped && existing.anchor == cleanAnchor) return false
            val stamp = maxOf(now, (existing?.updatedAt ?: 0L) + 1)
            val entry = ArticleProgress(
                articleId = articleId,
                progress = clamped,
                anchor = cleanAnchor,
                updatedAt = stamp,
            )
            val nextProgresses = if (existing != null) {
                _data.value.progresses.map { if (it.articleId == articleId) entry else it }
            } else {
                _data.value.progresses + entry
            }
            // Decoupled state write: never mutates Article.updatedAt so content/translation edits never collide
            val next = _data.value.copy(progresses = nextProgresses)
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }

    fun saveLink(
        fromKind: String,
        fromId: String,
        toKind: String,
        toId: String,
        rel: String,
        note: String = "",
        id: String? = null,
        now: Long = System.currentTimeMillis(),
    ): EntityLink {
        val saved = synchronized(lock) {
            val existing = id?.let { targetId -> _data.value.links.firstOrNull { it.id == targetId } }
            val link = if (existing != null) {
                existing.copy(
                    fromKind = fromKind.trim(),
                    fromId = fromId.trim(),
                    toKind = toKind.trim(),
                    toId = toId.trim(),
                    rel = rel.trim(),
                    note = note.trim(),
                    updatedAt = maxOf(now, existing.updatedAt + 1),
                    deletedAt = null,
                ).validated()
            } else {
                EntityLink(
                    id = "lnk_" + UUID.randomUUID().toString().replace("-", "").take(16),
                    fromKind = fromKind.trim(),
                    fromId = fromId.trim(),
                    toKind = toKind.trim(),
                    toId = toId.trim(),
                    rel = rel.trim(),
                    note = note.trim(),
                    createdAt = now,
                    updatedAt = now,
                    deletedAt = null,
                ).validated()
            }
            val nextLinks = if (existing != null) {
                _data.value.links.map { if (it.id == existing.id) link else it }
            } else {
                _data.value.links + link
            }
            val next = _data.value.copy(links = nextLinks)
            store.write(next)
            _data.value = next
            link
        }
        onDataMutated?.invoke(true)
        return saved
    }

    fun deleteLink(linkId: String, now: Long = System.currentTimeMillis()): Boolean {
        val changed = synchronized(lock) {
            val current = _data.value.links.firstOrNull { it.id == linkId && it.deletedAt == null }
                ?: return false
            val stamp = maxOf(now, current.updatedAt + 1)
            val next = _data.value.copy(
                links = _data.value.links.map { if (it.id == linkId) it.copy(updatedAt = stamp, deletedAt = stamp) else it },
            )
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }

    fun deleteArticle(articleId: String, now: Long = System.currentTimeMillis()): Boolean {
        val changed = synchronized(lock) {
            val current = _data.value.articles.firstOrNull { it.id == articleId && it.deletedAt == null }
                ?: return false
            val stamp = maxOf(now, current.updatedAt + 1)
            val next = _data.value.copy(
                articles = _data.value.articles.map {
                    if (it.id == articleId) it.copy(assets = emptyList(), updatedAt = stamp, deletedAt = stamp) else it
                },
            )
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }

    fun addArticle(
        title: String,
        contentMarkdown: String,
        source: String = "",
        sourceUrl: String = "",
        now: Long = System.currentTimeMillis(),
    ): Article {
        val cleanTitle = title.trim()
        val cleanBody = contentMarkdown.trim()
        require(cleanTitle.isNotEmpty() && cleanBody.isNotEmpty())
        val created = Article(
            id = "art_" + UUID.randomUUID().toString().replace("-", "").take(16),
            title = cleanTitle,
            source = source.trim(),
            sourceUrl = sourceUrl.trim(),
            contentMarkdown = cleanBody,
            assets = emptyList(),
            readingMinutes = estimateArticleReadingMinutes(cleanBody),
            read = false,
            createdAt = now,
            updatedAt = now,
            deletedAt = null,
        )
        synchronized(lock) {
            val next = _data.value.copy(articles = _data.value.articles + created)
            store.write(next)
            _data.value = next
        }
        onDataMutated?.invoke(true)
        return created
    }

    fun submitCommand(
        instruction: String,
        url: String = "",
        now: Long = System.currentTimeMillis(),
    ): BotCommand {
        val cleanUrl = url.trim()
        val rawInstruction = instruction.replace("\r\n", "\n").replace("\r", "\n").trim()
        val cleanInstruction = if (rawInstruction.isEmpty() && cleanUrl.isNotEmpty()) {
            "收录这个链接的内容到文章，英文请附带中文译文"
        } else {
            rawInstruction
        }
        require(cleanInstruction.isNotEmpty()) { "请输入指令或粘贴链接" }
        val created = BotCommand(
            id = "cmd_" + UUID.randomUUID().toString().replace("-", "").take(16),
            instruction = cleanInstruction,
            url = cleanUrl,
            status = "pending",
            result = "",
            createdAt = now,
            updatedAt = now,
            completedAt = null,
            deletedAt = null,
        )
        synchronized(lock) {
            val next = _data.value.copy(commands = listOf(created) + _data.value.commands)
            store.write(next)
            _data.value = next
        }
        onDataMutated?.invoke(true)
        return created
    }

    fun deleteCommand(commandId: String, now: Long = System.currentTimeMillis()): Boolean {
        val changed = synchronized(lock) {
            val current = _data.value.commands.firstOrNull { it.id == commandId && it.deletedAt == null }
                ?: return false
            val stamp = maxOf(now, current.updatedAt + 1)
            val next = _data.value.copy(
                commands = _data.value.commands.map {
                    if (it.id == commandId) it.copy(updatedAt = stamp, deletedAt = stamp) else it
                },
            )
            store.write(next)
            _data.value = next
            true
        }
        if (changed) onDataMutated?.invoke(true)
        return changed
    }
}
