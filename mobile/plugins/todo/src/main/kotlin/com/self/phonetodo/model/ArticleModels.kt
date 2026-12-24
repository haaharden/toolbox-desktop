package com.self.phonetodo.model

import com.self.phonetodo.core.EntityLink
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

const val ARTICLE_DATA_VERSION = 1
const val ARTICLE_ASSET_PREFIX = "article-asset://"

private val ARTICLE_ASSET_REGEX = Regex("""^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif)$""")
private val ARTICLE_ID_REGEX = Regex("""^[a-zA-Z0-9_-]{1,48}$""")
private val CJK_REGEX = Regex("""[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]""")
private val WORD_REGEX = Regex("""[A-Za-z0-9]+""")

fun isValidArticleId(id: String): Boolean = ARTICLE_ID_REGEX.matches(id)
fun isValidArticleAssetName(name: String): Boolean = ARTICLE_ASSET_REGEX.matches(name)
fun articleAssetHash(name: String): String = name.take(64)

fun estimateArticleReadingMinutes(markdown: String): Int {
    val plain = markdown
        .replace(Regex("""!\[[^\]]*]\([^)]+\)"""), " ")
        .replace(Regex("""\[([^\]]+)]\([^)]+\)"""), "$1")
        .replace(Regex("""[`#>*_\-~]"""), " ")
    val cjk = CJK_REGEX.findAll(plain).count()
    val words = WORD_REGEX.findAll(plain.replace(CJK_REGEX, " ")).count()
    val units = cjk + words * 1.4
    return maxOf(1, kotlin.math.round(units / 360.0).toInt())
}

@Serializable
data class Article(
    val id: String,
    val title: String,
    val titleZh: String = "",
    val source: String = "",
    val sourceUrl: String = "",
    val contentMarkdown: String,
    val contentMarkdownZh: String = "",
    val assets: List<String> = emptyList(),
    val readingMinutes: Int = 1,
    val read: Boolean = false,
    val readProgress: Double = 0.0,
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
    val deletedAt: Long? = null,
    val ext: JsonObject = JsonObject(emptyMap()),
)

@Serializable
data class ArticleProgress(
    val articleId: String,
    val progress: Double = 0.0,
    val anchor: String = "",
    val updatedAt: Long = 0L,
)

private val VALID_BOT_COMMAND_STATUSES = setOf("pending", "done", "failed")

fun normalizeBotCommandStatus(status: String): String =
    if (status in VALID_BOT_COMMAND_STATUSES) status else "pending"

@Serializable
data class BotCommand(
    val id: String,
    val instruction: String,
    val url: String = "",
    val status: String = "pending",
    val result: String = "",
    val createdAt: Long = 0L,
    val updatedAt: Long = 0L,
    val completedAt: Long? = null,
    val deletedAt: Long? = null,
)

@Serializable
data class ArticleData(
    val version: Int = ARTICLE_DATA_VERSION,
    val articles: List<Article> = emptyList(),
    val commands: List<BotCommand> = emptyList(),
    val progresses: List<ArticleProgress> = emptyList(),
    val links: List<EntityLink> = emptyList(),
) {
    fun activeArticles(): List<Article> = articles
        .filter { it.deletedAt == null }
        .sortedWith(
            compareBy<Article> { it.read }
                .thenByDescending { it.createdAt }
                .thenBy { it.id },
        )

    fun activeCommands(): List<BotCommand> = commands
        .filter { it.deletedAt == null }
        .sortedWith(
            compareByDescending<BotCommand> { it.createdAt }
                .thenBy { it.id },
        )

    fun activeLinks(): List<EntityLink> = links
        .filter { it.deletedAt == null }
        .sortedWith(
            compareByDescending<EntityLink> { it.createdAt }
                .thenBy { it.id },
        )

    fun progressEntryFor(articleId: String): ArticleProgress? =
        progresses.firstOrNull { it.articleId == articleId }

    fun effectiveProgress(article: Article): Pair<Double, Long> {
        val entry = progressEntryFor(article.id)
        return if (entry != null) entry.progress to entry.updatedAt else article.readProgress to article.updatedAt
    }
}
