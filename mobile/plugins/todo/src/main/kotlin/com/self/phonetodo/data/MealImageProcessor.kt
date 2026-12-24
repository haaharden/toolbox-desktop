package com.self.phonetodo.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import com.self.phonetodo.domain.MealEngine
import java.io.ByteArrayOutputStream
import java.io.File

/** Compresses meal photos into <=1280px JPEGs (~150-250KB) with correct EXIF orientation. */
object MealImageProcessor {
    private const val MAX_EDGE = 1280
    private const val DEFAULT_JPEG_QUALITY = 78
    private const val FALLBACK_JPEG_QUALITY = 72
    private const val SOFT_MAX_BYTES = 340 * 1024

    fun compressFile(file: File): Result<ByteArray> = runCatching {
        require(file.isFile && file.length() > 0L) { "未读取到拍摄的照片" }
        val orientation = runCatching {
            ExifInterface(file.absolutePath).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        compressSource(
            orientation = orientation,
            parseError = "无法解析照片格式",
            decodeError = "无法解码拍摄的照片",
            decode = { opts -> BitmapFactory.decodeFile(file.absolutePath, opts) },
        )
    }

    fun compressUri(context: Context, uri: Uri): Result<ByteArray> = runCatching {
        val resolver = context.contentResolver
        val orientation = runCatching {
            resolver.openInputStream(uri)?.use {
                ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
            } ?: ExifInterface.ORIENTATION_NORMAL
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        compressSource(
            orientation = orientation,
            parseError = "无法解析所选图片",
            decodeError = "无法解码所选图片",
            decode = { opts ->
                val input = resolver.openInputStream(uri) ?: error("无法打开所选图片")
                input.use { BitmapFactory.decodeStream(it, null, opts) }
            },
        )
    }

    fun decodeThumbnail(file: File, targetSizePx: Int = 256): Bitmap? = decodeSampled(file, targetSizePx)

    fun decodeFullPreview(file: File, maxEdgePx: Int = 1280): Bitmap? = decodeSampled(file, maxEdgePx)

    private fun decodeSampled(file: File, maxEdge: Int): Bitmap? = runCatching {
        if (!file.isFile) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        BitmapFactory.decodeFile(
            file.absolutePath,
            BitmapFactory.Options().apply { inSampleSize = MealEngine.computeInSampleSize(bounds.outWidth, bounds.outHeight, maxEdge) },
        )
    }.getOrNull()

    private fun compressSource(
        orientation: Int,
        parseError: String,
        decodeError: String,
        decode: (BitmapFactory.Options) -> Bitmap?,
    ): ByteArray {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        decode(bounds)
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { parseError }
        val decoded = decode(
            BitmapFactory.Options().apply {
                inSampleSize = MealEngine.computeInSampleSize(bounds.outWidth, bounds.outHeight, MAX_EDGE)
                inPreferredConfig = Bitmap.Config.ARGB_8888
            },
        ) ?: error(decodeError)
        return encodeNormalizedBitmap(decoded, orientation)
    }

    private fun encodeNormalizedBitmap(source: Bitmap, orientation: Int): ByteArray {
        val oriented = applyExifOrientation(source, orientation).also { if (it !== source) source.recycle() }
        val (targetW, targetH) = MealEngine.computeScaledDimensions(oriented.width, oriented.height, MAX_EDGE)
        val finalBitmap = if (targetW != oriented.width || targetH != oriented.height) {
            Bitmap.createScaledBitmap(oriented, targetW, targetH, true).also { if (it !== oriented) oriented.recycle() }
        } else oriented
        return try {
            val primary = ByteArrayOutputStream().apply { finalBitmap.compress(Bitmap.CompressFormat.JPEG, DEFAULT_JPEG_QUALITY, this) }.toByteArray()
            if (primary.size <= SOFT_MAX_BYTES) primary
            else ByteArrayOutputStream().apply { finalBitmap.compress(Bitmap.CompressFormat.JPEG, FALLBACK_JPEG_QUALITY, this) }.toByteArray()
        } finally {
            finalBitmap.recycle()
        }
    }

    private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.postRotate(90f); matrix.postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.postRotate(270f); matrix.postScale(-1f, 1f) }
            else -> return bitmap
        }
        return runCatching { Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true) }.getOrDefault(bitmap)
    }
}
