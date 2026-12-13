package com.self.phonetodo.sync

import com.self.phonetodo.data.ArticleRepository
import com.self.phonetodo.model.ARTICLE_DATA_VERSION
import com.self.phonetodo.model.Article
import com.self.phonetodo.model.ArticleData
import com.self.phonetodo.model.articleAssetHash
import com.self.phonetodo.model.isValidArticleAssetName
import com.self.phonetodo.model.isValidArticleId
import com.self.toolbox.pluginapi.CloudDetail
import com.self.toolbox.pluginapi.CloudFiles
import com.self.toolbox.pluginapi.CloudIssue
import com.self.toolbox.pluginapi.CloudScope
import com.self.toolbox.pluginapi.cloudHash
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

private const val MAX_ARTICLE_ASSET_BYTES = 24 * 1024 * 1024
private val articleCodec = Json { encodeDefaults = true; ignoreUnknownKeys = true }

private fun Article.validated(): Article {
    require(isValidArticleId(id))
    require(readingMinutes >= 1)
    require(assets.all(::isValidArticleAssetName))
    return if (deletedAt == null) copy(assets = assets.distinct()) else copy(assets = emptyList())
}

internal class ArticleCloud(store: () -> ArticleRepository) : CloudScope {
    private val repo by lazy(store)
    override val id = "articles"
    override val title = "文章收藏"

    private fun encode(rows: List<Article>): JsonObject = buildJsonObject {
        put("version", ARTICLE_DATA_VERSION)
        put("articles", articleCodec.encodeToJsonElement(rows.sortedBy { it.id }))
    }

    private fun decode(doc: JsonObject): List<Article> {
        require(doc.getValue("version").jsonPrimitive.int == ARTICLE_DATA_VERSION)
        val rows: List<Article> = articleCodec.decodeFromJsonElement(doc.getValue("articles"))
        return rows.map { it.validated() }
    }

    override fun snapshot(): JsonObject = encode(repo.data.value.articles.map { it.validated() })

    override fun details(data: JsonObject): List<CloudDetail> {
        val active = decode(data).filter { it.deletedAt == null }
        val text = active.joinToString("\n") { a ->
            val flag = if (a.read) "[已读]" else "[未读]"
            val src = a.source.ifBlank { "未标注来源" }
            "$flag ${a.title} ($src, 约 ${a.readingMinutes} 分钟)"
        }
        return listOf(CloudDetail(listOf("文章"), "articles.index", "articles.txt", text))
    }

    override fun describe(data: JsonObject): String = "${decode(data).count { it.deletedAt == null }} 篇文章"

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
        val localRows = decode(local)
        val rows = if (restore != null) decode(restore) else localRows + heads.flatMap(::decode)
        val merged = rows.groupBy { it.id }.values.map { versions ->
            val latest = versions.maxWith(
                compareBy<Article>(
                    { it.updatedAt },
                    { it.deletedAt != null },
                    { it.read },
                    { it.createdAt },
                    { it.title },
                    { it.contentMarkdown },
                ),
            )
            latest.validated()
        }
        transfer(localRows, merged, first || restore != null, files)
        return encode(merged)
    }

    override fun apply(before: JsonObject, result: JsonObject, checkActive: () -> Unit): JsonObject {
        val current = repo.data.value
        check(before == snapshot())
        val next = ArticleData(version = ARTICLE_DATA_VERSION, articles = decode(result))
        checkActive()
        repo.driveReplace(current, next)
        return result
    }
}
