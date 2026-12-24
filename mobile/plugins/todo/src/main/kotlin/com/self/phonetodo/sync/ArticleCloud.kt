package com.self.phonetodo.sync

import com.self.phonetodo.core.EntityLink
import com.self.phonetodo.core.canonicalJson
import com.self.phonetodo.core.isSafeJsonInteger
import com.self.phonetodo.core.mergeAllHeads
import com.self.phonetodo.data.ArticleRepository
import com.self.phonetodo.model.ARTICLE_DATA_VERSION
import com.self.phonetodo.model.Article
import com.self.phonetodo.model.ArticleData
import com.self.phonetodo.model.ArticleProgress
import com.self.phonetodo.model.BotCommand
import com.self.phonetodo.model.articleAssetHash
import com.self.phonetodo.model.isValidArticleAssetName
import com.self.phonetodo.model.isValidArticleId
import com.self.phonetodo.model.normalizeBotCommandStatus
import com.self.toolbox.pluginapi.CloudDetail
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.CloudIssue
import com.self.toolbox.pluginapi.CloudScope
import com.self.toolbox.pluginapi.cloudHash
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

private const val MAX_ARTICLE_ASSET_BYTES = 24 * 1024 * 1024
private val articleCodec = Json { encodeDefaults = true; ignoreUnknownKeys = true }

private fun normalizeProgress(value: Double): Double =
    if (value.isFinite()) kotlin.math.round(value.coerceIn(0.0, 1.0) * 10000.0) / 10000.0 else 0.0

private fun Article.validated(): Article {
    require(isValidArticleId(id))
    require(readingMinutes >= 1)
    require(assets.all(::isValidArticleAssetName))
    require(readProgress.isFinite() && readProgress in 0.0..1.0)
    require(isSafeJsonInteger(createdAt) && isSafeJsonInteger(updatedAt))
    require(deletedAt == null || isSafeJsonInteger(deletedAt))
    val normalizedProgress = normalizeProgress(readProgress)
    return if (deletedAt == null) {
        copy(assets = assets.distinct(), readProgress = normalizedProgress)
    } else {
        copy(assets = emptyList(), readProgress = normalizedProgress)
    }
}

private fun BotCommand.validated(): BotCommand {
    require(isValidArticleId(id))
    require(isSafeJsonInteger(createdAt) && isSafeJsonInteger(updatedAt))
    require(completedAt == null || isSafeJsonInteger(completedAt))
    require(deletedAt == null || isSafeJsonInteger(deletedAt))
    return copy(
        instruction = instruction.replace("\r\n", "\n").replace("\r", "\n").trim(),
        url = url.trim(),
        status = normalizeBotCommandStatus(status),
        result = result.replace("\r\n", "\n").replace("\r", "\n").trim(),
    )
}

private fun ArticleProgress.validated(): ArticleProgress {
    require(isValidArticleId(articleId))
    require(progress.isFinite() && progress in 0.0..1.0)
    require(isSafeJsonInteger(updatedAt))
    return copy(
        progress = normalizeProgress(progress),
        anchor = anchor.trim(),
    )
}

internal class ArticleCloud(store: () -> ArticleRepository) : CloudScope {
    private val repo by lazy(store)
    override val id = "articles"
    override val title = "文章收藏"

    private fun encode(data: ArticleData): JsonObject = buildJsonObject {
        put("version", ARTICLE_DATA_VERSION)
        put("articles", articleCodec.encodeToJsonElement(data.articles.sortedBy { it.id }))
        put("commands", articleCodec.encodeToJsonElement(data.commands.sortedBy { it.id }))
        put("progresses", articleCodec.encodeToJsonElement(data.progresses.sortedBy { it.articleId }))
        put("links", articleCodec.encodeToJsonElement(data.links.sortedBy { it.id }))
    }

    private fun decode(doc: JsonObject): ArticleData {
        require(doc["version"] == JsonPrimitive(ARTICLE_DATA_VERSION))
        val rows: List<Article> = articleCodec.decodeFromJsonElement(doc.getValue("articles"))
        val cmds: List<BotCommand> = doc["commands"]?.let { articleCodec.decodeFromJsonElement(it) } ?: emptyList()
        val progs: List<ArticleProgress> = doc["progresses"]?.let { articleCodec.decodeFromJsonElement(it) } ?: emptyList()
        val links: List<EntityLink> = doc["links"]?.let { articleCodec.decodeFromJsonElement(it) } ?: emptyList()
        return ArticleData(
            version = ARTICLE_DATA_VERSION,
            articles = rows.map { it.validated() },
            commands = cmds.map { it.validated() },
            progresses = progs.map { it.validated() },
            links = links.map { it.validated() },
        )
    }

    override fun snapshot(): JsonObject {
        val current = repo.data.value
        return encode(
            ArticleData(
                version = ARTICLE_DATA_VERSION,
                articles = current.articles.map { it.validated() },
                commands = current.commands.map { it.validated() },
                progresses = current.progresses.map { it.validated() },
                links = current.links.map { it.validated() },
            ),
        )
    }

    override fun details(data: JsonObject): List<CloudDetail> {
        val active = decode(data).articles.filter { it.deletedAt == null }
        val text = active.joinToString("\n") { a ->
            val flag = if (a.read) "[已读]" else "[未读]"
            val src = a.source.ifBlank { "未标注来源" }
            "$flag ${a.title} ($src, 约 ${a.readingMinutes} 分钟)"
        }
        return listOf(CloudDetail(listOf("文章"), "articles.index", "articles.txt", text))
    }

    override fun describe(data: JsonObject): String = "${decode(data).articles.count { it.deletedAt == null }} 篇文章"

    private fun transfer(local: List<Article>, merged: List<Article>, protect: Boolean, files: CloudFiles) {
        val names = files.names()
        val needed = merged.filter { it.deletedAt == null }.flatMap { it.assets }.toSet()
        val originals = if (protect) local.filter { it.deletedAt == null }.flatMap { it.assets } else emptyList()
        for (assetName in (originals + needed).distinct()) {
            files.checkActive()
            val expectedHash = articleAssetHash(assetName)
            val cloudName = "b-$expectedHash"
            val cachedFile = repo.cached(assetName)
            val existing = cachedFile.takeIf { it.isFile }?.readBytes()?.takeIf {
                it.isNotEmpty() && it.size <= MAX_ARTICLE_ASSET_BYTES && cloudHash(it) == expectedHash
            }
            val archived = if (existing == null) files.recover(cloudName) else null
            val bytes = existing ?: archived ?: files.read(cloudName)
            if (existing == null) {
                if (bytes.isEmpty() || bytes.size > MAX_ARTICLE_ASSET_BYTES || cloudHash(bytes) != expectedHash) {
                    throw CloudIssue("文章配图校验失败，请核对后重试。")
                }
                files.checkActive()
                repo.cache(assetName, bytes)
            }
            if (protect) {
                if (cloudName in names && (existing != null || archived != null) && cloudHash(files.read(cloudName)) != expectedHash) {
                    throw CloudIssue("云端文章配图校验失败，请核对后重试。")
                }
                files.protect(cloudName, bytes)
            }
            if (assetName in needed && cloudName !in names) files.put(cloudName, bytes)
        }
    }

    override fun reconcile(
        local: JsonObject,
        heads: List<JsonObject>,
        first: Boolean,
        files: CloudFiles,
        restore: JsonObject?,
    ): JsonObject {
        val localDoc = decode(local)
        val docs = if (restore != null) listOf(decode(restore)) else listOf(localDoc) + heads.map(::decode)
        val mergedArticles = mergeAllHeads(
            lists = docs.map { it.articles },
            keyOf = { it.id },
            comparator = compareBy<Article>(
                { it.updatedAt },
                { it.deletedAt != null },
                { it.read },
                { it.readProgress },
                { it.createdAt },
                { it.title },
                { it.contentMarkdown },
            ),
            normalizeWinner = { it.validated() },
            canonicalOf = { canonicalJson(articleCodec.encodeToJsonElement(Article.serializer(), it)) },
        )
        val mergedCommands = mergeAllHeads(
            lists = docs.map { it.commands },
            keyOf = { it.id },
            comparator = compareBy<BotCommand>(
                { it.updatedAt },
                { it.deletedAt != null },
                { it.status != "pending" },
            ),
            normalizeWinner = { it.validated() },
            canonicalOf = { canonicalJson(articleCodec.encodeToJsonElement(BotCommand.serializer(), it)) },
        )
        val mergedProgresses = mergeAllHeads(
            lists = docs.map { it.progresses },
            keyOf = { it.articleId },
            comparator = compareBy<ArticleProgress>(
                { it.updatedAt },
                { it.progress },
                { it.anchor },
            ),
            normalizeWinner = { it.validated() },
            canonicalOf = { canonicalJson(articleCodec.encodeToJsonElement(ArticleProgress.serializer(), it)) },
        )
        val mergedLinks = mergeAllHeads(
            lists = docs.map { it.links },
            keyOf = { it.id },
            comparator = compareBy<EntityLink>(
                { it.updatedAt },
                { it.deletedAt != null },
            ),
            normalizeWinner = { it.validated() },
            canonicalOf = { canonicalJson(articleCodec.encodeToJsonElement(EntityLink.serializer(), it)) },
        )
        transfer(localDoc.articles, mergedArticles, first || restore != null, files)
        return encode(
            ArticleData(
                version = ARTICLE_DATA_VERSION,
                articles = mergedArticles,
                commands = mergedCommands,
                progresses = mergedProgresses,
                links = mergedLinks,
            ),
        )
    }

    override fun apply(before: JsonObject, result: JsonObject, checkActive: () -> Unit): JsonObject {
        val current = repo.data.value
        check(before == snapshot())
        val next = decode(result)
        checkActive()
        repo.driveReplace(current, next)
        return result
    }
}
