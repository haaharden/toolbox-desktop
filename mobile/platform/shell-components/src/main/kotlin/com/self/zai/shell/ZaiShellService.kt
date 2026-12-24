package com.self.zai.shell

import android.os.ParcelFileDescriptor
import android.os.Process
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

/**
 * Privileged Shizuku UserService executing shell commands with UID 2000 (ADB) or UID 0 (Root).
 */
class ZaiShellService : IZaiShellService.Stub() {

    override fun destroy() {
        exitProcess(0)
    }

    override fun exit() {
        destroy()
    }

    override fun getUid(): Int = Process.myUid()

    override fun exec(command: String?, timeoutMs: Int): String {
        if (command.isNullOrBlank()) return ""
        return runCommand(listOf("sh", "-c", command), timeoutMs)
    }

    override fun installApk(apk: ParcelFileDescriptor, size: Long): String =
        ParcelFileDescriptor.AutoCloseInputStream(apk).use { input ->
            if (size <= 0) "ERR_EMPTY_APK"
            else runCommand(listOf("pm", "install", "-r", "-S", size.toString()), 30_000, input)
        }

    private fun runCommand(args: List<String>, timeoutMs: Int, input: InputStream? = null): String {
        val boundedTimeout = timeoutMs.coerceIn(1_000, 30_000).toLong()
        return try {
            val proc = ProcessBuilder(args)
                .redirectErrorStream(true)
                .start()
            val out = ByteArrayOutputStream()
            val readerThread = Thread {
                runCatching {
                    val buf = ByteArray(4096)
                    val input = proc.inputStream
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        if (out.size() < MAX_OUTPUT_BYTES) {
                            out.write(buf, 0, n.coerceAtMost(MAX_OUTPUT_BYTES - out.size()))
                        }
                    }
                }
            }.apply { start() }

            val writerThread = input?.let { source ->
                Thread {
                    runCatching { proc.outputStream.use { source.copyTo(it) } }
                }.apply { start() }
            }
            val finished = proc.waitFor(boundedTimeout, TimeUnit.MILLISECONDS)
            if (!finished) {
                proc.destroyForcibly()
                writerThread?.join(500)
                readerThread.join(500)
                return "ERR_TIMEOUT: ${out.toString(Charsets.UTF_8.name())}"
            }
            writerThread?.join(1000)
            readerThread.join(1000)
            val exitCode = proc.exitValue()
            val text = out.toString(Charsets.UTF_8.name())
            if (exitCode == 0) text else "ERR_EXIT_$exitCode: $text"
        } catch (t: Throwable) {
            "ERR_EXCEPTION: ${t.message}"
        }
    }

    override fun screencapPng(): ByteArray {
        return try {
            val proc = ProcessBuilder("screencap", "-p").start()
            val bytes = proc.inputStream.readBytes()
            proc.waitFor(5_000, TimeUnit.MILLISECONDS)
            if (bytes.size <= MAX_BINDER_BYTES) bytes else ByteArray(0)
        } catch (_: Throwable) {
            ByteArray(0)
        }
    }

    companion object {
        private const val MAX_OUTPUT_BYTES = 512 * 1024
        private const val MAX_BINDER_BYTES = 750 * 1024
    }
}
