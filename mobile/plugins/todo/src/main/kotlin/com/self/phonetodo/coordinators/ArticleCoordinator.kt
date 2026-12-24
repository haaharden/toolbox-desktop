package com.self.phonetodo.coordinators

import com.self.phonetodo.data.ArticleRepository
import com.self.phonetodo.model.Article
import com.self.phonetodo.model.BotCommand
import java.io.File

class ArticleCoordinator(
    private val articleRepository: ArticleRepository,
) {
    fun assetFile(assetName: String): File? = articleRepository.assetFile(assetName)

    fun setRead(articleId: String, read: Boolean): Boolean = articleRepository.setRead(articleId, read)

    fun setReadProgress(articleId: String, progress: Double) {
        articleRepository.setReadProgress(articleId, progress)
    }

    fun deleteArticle(articleId: String): Boolean = articleRepository.deleteArticle(articleId)

    fun addArticle(title: String, contentMarkdown: String, source: String, sourceUrl: String): Article =
        articleRepository.addArticle(title, contentMarkdown, source, sourceUrl)

    fun submitCommand(instruction: String, url: String): BotCommand =
        articleRepository.submitCommand(instruction = instruction, url = url)

    fun deleteCommand(commandId: String): Boolean = articleRepository.deleteCommand(commandId)
}
