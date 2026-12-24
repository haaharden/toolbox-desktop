package com.self.zai.data

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException

class AttachmentFileIOTest {
    @get:Rule
    val cache = TemporaryFolder()

    @Test
    fun `one-shot stream succeeds when bounds-only decode returns null`() {
        val bytes = byteArrayOf(1, 2, 3)
        var opened = false
        var closed = false
        var width = -1
        var height = -1

        fun decodeBounds(file: File): Nothing? {
            assertTrue(closed)
            assertArrayEquals(bytes, file.readBytes())
            width = 128
            height = 64
            return null
        }

        val decoded = decodeImageFromStream(
            cacheDir = cache.root,
            maxBytes = bytes.size.toLong(),
            openInput = {
                check(!opened) { "The provider only opens the input stream once" }
                opened = true
                object : ByteArrayInputStream(bytes) {
                    override fun close() {
                        closed = true
                        super.close()
                    }
                }
            },
            readBounds = { file ->
                assertNull(decodeBounds(file))
                width to height
            },
            decodeSampled = { file, actualWidth, actualHeight ->
                assertEquals(128, actualWidth)
                assertEquals(64, actualHeight)
                file.readBytes()
            },
            decodeFallback = { throw AssertionError("Sampled decode should succeed") },
        )

        assertArrayEquals(bytes, decoded)
        assertCacheEmpty()
    }

    @Test
    fun `missing stream reports unreadable image and removes staged file`() {
        val failure = assertThrows(IllegalStateException::class.java) {
            decodeImageFromStream(
                cacheDir = cache.root,
                maxBytes = 16,
                openInput = { null },
                readBounds = { throw AssertionError("Nothing should be staged") },
                decodeSampled = { _, _, _ -> throw AssertionError("Nothing should be staged") },
                decodeFallback = { throw AssertionError("Nothing should be staged") },
            )
        }

        assertEquals("无法读取图片文件", failure.message)
        assertCacheEmpty()
    }

    @Test
    fun `provider access denial reports unreadable image and removes staged file`() {
        val denied = SecurityException("No URI grant")
        val failure = assertThrows(IllegalStateException::class.java) {
            decodeImageFromStream(
                cacheDir = cache.root,
                maxBytes = 16,
                openInput = { throw denied },
                readBounds = { throw AssertionError("Nothing should be staged") },
                decodeSampled = { _, _, _ -> throw AssertionError("Nothing should be staged") },
                decodeFallback = { throw AssertionError("Nothing should be staged") },
            )
        }

        assertEquals("无法读取图片文件", failure.message)
        assertSame(denied, failure.cause)
        assertCacheEmpty()
    }

    @Test
    fun `corrupt image with invalid bounds reports unreadable image and removes staged file`() {
        val corrupt = IOException("Invalid image data")
        val failure = assertThrows(IllegalStateException::class.java) {
            decodeImageFromStream(
                cacheDir = cache.root,
                maxBytes = 16,
                openInput = { byteArrayOf(1, 2, 3).inputStream() },
                readBounds = { -1 to 64 },
                decodeSampled = { _, _, _ -> throw AssertionError("Invalid bounds should skip sampled decode") },
                decodeFallback = { throw corrupt },
            )
        }

        assertEquals("无法读取图片文件", failure.message)
        assertSame(corrupt, failure.cause)
        assertCacheEmpty()
    }

    @Test
    fun `sampled decode returning null falls back to the staged file`() {
        val bytes = byteArrayOf(1, 2, 3)
        val decoded = decodeImageFromStream(
            cacheDir = cache.root,
            maxBytes = 16,
            openInput = { bytes.inputStream() },
            readBounds = { 128 to 64 },
            decodeSampled = { _, _, _ -> null },
            decodeFallback = { it.readBytes() },
        )

        assertArrayEquals(bytes, decoded)
        assertCacheEmpty()
    }

    @Test
    fun `oversized input removes partially copied file without decoding`() {
        val limit = 32 * 1024L
        val bytes = ByteArray(limit.toInt() + 1)
        val failure = assertThrows(IllegalArgumentException::class.java) {
            decodeImageFromStream(
                cacheDir = cache.root,
                maxBytes = limit,
                openInput = { bytes.inputStream() },
                readBounds = { throw AssertionError("Oversized images should not be decoded") },
                decodeSampled = { _, _, _ -> throw AssertionError("Oversized images should not be decoded") },
                decodeFallback = { throw AssertionError("Oversized images should not be decoded") },
            )
        }

        assertTrue(failure.message.orEmpty().startsWith("文件过大"))
        assertCacheEmpty()
    }

    private fun assertCacheEmpty() {
        assertEquals(emptyList<String>(), cache.root.list()!!.toList())
    }
}
