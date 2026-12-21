package com.self.phonetodo.coordinators

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import java.io.File

interface MealMediaPort {
    fun compressFile(file: File): Result<ByteArray>
    fun compressUri(context: Context, uri: Uri): Result<ByteArray>
    fun decodeThumbnail(file: File, targetSizePx: Int = 256): Bitmap?
    fun decodeFullPreview(file: File, maxEdgePx: Int = 1280): Bitmap?
    fun saveDraft(file: File, bytes: ByteArray)
}
