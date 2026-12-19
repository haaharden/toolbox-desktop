package com.self.phonetodo.data

import com.self.phonetodo.domain.validateJsonDocument
import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json

/** Each repository serializes access to its file under its mutation lock. */
internal class DurableJsonFile<T>(
    private val file: File,
    private val json: Json,
    private val serializer: KSerializer<T>,
) {
    private val backup = File(file.parentFile, file.name + ".bak")

    private fun decode(bytes: ByteArray): T? =
        try {
            val text = bytes.decodeToString(throwOnInvalidSequence = true)
            validateJsonDocument(text)
            json.decodeFromString(serializer, text)
        } catch (_: IllegalArgumentException) {
            null
        } catch (_: java.nio.charset.CharacterCodingException) {
            null
        }

    private fun quarantine(source: File = file) {
        Files.move(
            source.toPath(),
            File(source.parentFile, source.name + ".corrupt_" + UUID.randomUUID()).toPath(),
        )
    }

    fun load(onRecovered: (T) -> Unit = {}): T? =
        synchronized(diskLock) {
            recover(file.parentFile!!)
            if (file.isFile) {
                decode(file.readBytes())?.let {
                    return it
                }
                quarantine()
            }
            if (!backup.isFile) return null
            val bytes = backup.readBytes()
            val recovered =
                decode(bytes)
                    ?: run {
                        quarantine(backup)
                        return null
                    }
            replaceDurably(file, bytes)
            onRecovered(recovered)
            return recovered
        }

    private fun rotateBackup() {
        if (file.isFile) {
            val previous = file.readBytes()
            if (decode(previous) != null) replaceDurably(backup, previous) else quarantine()
        }
    }

    private fun encode(value: T) = json.encodeToString(serializer, value)

    fun write(value: T) =
        synchronized(diskLock) {
            recover(file.parentFile!!)
            rotateBackup()
            replaceDurably(file, encode(value).toByteArray(Charsets.UTF_8))
        }

    fun <U> writePair(value: T, other: DurableJsonFile<U>, otherValue: U) =
        synchronized(diskLock) {
            val dir = file.parentFile!!
            require(dir == other.file.parentFile)
            recover(dir)
            rotateBackup()
            other.rotateBackup()
            val pair =
                mapOf(file.name to encode(value), other.file.name to other.encode(otherValue))
            val pending = File(dir, PENDING)
            replaceDurably(pending, Json.encodeToString(pair).toByteArray(Charsets.UTF_8))
            // The journal is the commit point. If materialization fails it remains authoritative
            // and must be replayed before any subsequent read or write in this directory.
            try {
                finish(dir, pair)
            } catch (_: java.io.IOException) {
                // The next operation retries from the synced journal.
            }
        }

    private companion object {
        const val PENDING = "pending-commit.json"
        val diskLock = Any()

        fun recover(dir: File) {
            val pending = File(dir, PENDING)
            if (pending.exists())
                finish(dir, Json.decodeFromString<Map<String, String>>(pending.readText()))
        }

        fun finish(dir: File, pair: Map<String, String>) {
            require(
                pair.keys == setOf("data.json", "rewards.json") ||
                    pair.keys == setOf("journals.json", "rewards.json") ||
                    pair.keys == setOf("diet-guide.json", "undo.json")
            )
            pair.forEach { (name, document) ->
                replaceDurably(File(dir, name), document.toByteArray(Charsets.UTF_8))
            }
            Files.delete(File(dir, PENDING).toPath())
        }
    }
}

internal fun replaceDurably(file: File, bytes: ByteArray) {
    val temp = File.createTempFile(file.name + ".", ".tmp", file.parentFile)
    try {
        FileOutputStream(temp).use { stream ->
            stream.write(bytes)
            stream.flush()
            stream.fd.sync()
        }
        try {
            Files.move(
                temp.toPath(),
                file.toPath(),
                StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING,
            )
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    } finally {
        temp.delete()
    }
}
