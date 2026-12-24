package com.self.zai.data

import java.io.File
import java.io.IOException
import java.io.InputStream

private const val UNREADABLE_IMAGE = "无法读取图片文件"

internal fun <T : Any> decodeImageFromStream(
    cacheDir: File,
    maxBytes: Long,
    openInput: () -> InputStream?,
    readBounds: (File) -> Pair<Int, Int>,
    decodeSampled: (File, Int, Int) -> T?,
    decodeFallback: (File) -> T,
): T {
    val staged = File.createTempFile("zai_image_", null, cacheDir)
    try {
        try {
            val input = openInput() ?: error(UNREADABLE_IMAGE)
            input.use { copyAttachmentStreamWithLimit(it, staged, maxBytes) }
        } catch (e: SecurityException) {
            throw IllegalStateException(UNREADABLE_IMAGE, e)
        }

        val (width, height) = readBounds(staged)
        if (width > 0 && height > 0) {
            decodeSampled(staged, width, height)?.let { return it }
        }
        return decodeFallback(staged)
    } catch (e: IOException) {
        throw IllegalStateException(UNREADABLE_IMAGE, e)
    } finally {
        staged.delete()
    }
}

internal fun copyAttachmentStreamWithLimit(input: InputStream, dest: File, maxBytes: Long): Long {
    var total = 0L
    dest.outputStream().use { out ->
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count <= 0) break
            total += count
            require(total <= maxBytes) {
                "文件过大（超过 ${AttachmentTextCodec.formatFileSize(maxBytes)}）"
            }
            out.write(buffer, 0, count)
        }
    }
    return total
}
