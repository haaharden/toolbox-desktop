package com.self.zai.pi

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

@Serializable
data class PiHostManifest(
    val bridgeVersion: Int,
    val piVersion: String,
    val bundleVersion: String,
    val sha256: String,
    val size: Long,
    val downloadUrl: String,
    val updatedAt: String = "",
)

@Serializable
data class PiHostInstalledMeta(
    val bridgeVersion: Int,
    val piVersion: String,
    val bundleVersion: String,
    val sha256: String,
    val size: Long,
    val updatedAt: String = "",
    val installedAtMs: Long = 0L,
)

@Serializable
data class PiHostBlacklistEntry(
    val sha256: String,
    val reason: String = "",
    val recordedAtMs: Long = 0L,
)

@Serializable
private data class PiHostBlacklistStore(
    val entries: List<PiHostBlacklistEntry> = emptyList(),
)

enum class PiHostSource {
    BUILT_IN,
    HOT_UPDATE,
}

data class PiHostEngineStatus(
    val source: PiHostSource,
    val piVersion: String,
    val bundleVersion: String,
    val activeSha256: String? = null,
    val pendingHotUpdate: PiHostInstalledMeta? = null,
    val lastRollbackReason: String? = null,
)

data class ActiveHotBundle(
    val file: File,
    val meta: PiHostInstalledMeta,
)

sealed interface PiHostUpdateOutcome {
    data class UpToDate(val currentVersion: String) : PiHostUpdateOutcome
    data class Updated(val installed: PiHostInstalledMeta) : PiHostUpdateOutcome
    data class IncompatibleBridge(val remoteBridgeVersion: Int, val expectedBridgeVersion: Int) : PiHostUpdateOutcome
    data class Blacklisted(val manifest: PiHostManifest) : PiHostUpdateOutcome
}

interface PiHostHttpClient {
    @Throws(IOException::class)
    fun fetchText(url: String): String

    @Throws(IOException::class)
    fun openStream(url: String): InputStream
}

class OkHttpPiHostHttpClient(
    private val userAgent: String = "Toolbox-Zai-PiHost/${PiHostUpdateManager.BUILTIN_PI_VERSION}",
    private val client: OkHttpClient = defaultClient(),
) : PiHostHttpClient {

    override fun fetchText(url: String): String {
        val req = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .header("Cache-Control", "no-cache")
            .header("User-Agent", userAgent)
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IOException("获取引擎清单失败：HTTP ${resp.code}")
            }
            return resp.body?.string() ?: throw IOException("引擎清单响应为空")
        }
    }

    override fun openStream(url: String): InputStream {
        val req = Request.Builder()
            .url(url)
            .header("Cache-Control", "no-cache")
            .header("User-Agent", userAgent)
            .get()
            .build()
        val resp = client.newCall(req).execute()
        if (!resp.isSuccessful) {
            val code = resp.code
            resp.close()
            throw IOException("下载引擎包失败：HTTP $code")
        }
        val body = resp.body
        if (body == null) {
            resp.close()
            throw IOException("引擎包响应为空")
        }
        return object : InputStream() {
            private val delegate = body.byteStream()
            override fun read(): Int = delegate.read()
            override fun read(b: ByteArray, off: Int, len: Int): Int = delegate.read(b, off, len)
            override fun close() {
                try {
                    delegate.close()
                } finally {
                    resp.close()
                }
            }
        }
    }

    companion object {
        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .protocols(listOf(Protocol.HTTP_1_1))
            .retryOnConnectionFailure(true)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(35, TimeUnit.SECONDS)
            .followRedirects(true)
            .build()
    }
}

/**
 * Manages independent `host.js` hot updates with strict SHA-256 + exact byte-size verification,
 * bridge protocol version lock, bad-version blacklisting, and safe rollback to the APK built-in bundle.
 *
 * Pure Kotlin / JVM-testable with zero Android Context dependencies.
 */
class PiHostUpdateManager(
    private val rootDir: File,
    private val httpClient: PiHostHttpClient = OkHttpPiHostHttpClient(),
    private val manifestUrl: String = DEFAULT_MANIFEST_URL,
    private val builtInPiVersion: String = BUILTIN_PI_VERSION,
    private val builtInBundleVersion: String = BUILTIN_BUNDLE_VERSION,
    private val expectedBridgeVersion: Int = PiBridgeCodec.PI_HOST_BRIDGE_VERSION,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        prettyPrint = false
    }

    private val lock = Any()
    private val activeDir = File(rootDir, "active")
    private val activeHostFile = File(activeDir, "host.js")
    private val activeMetaFile = File(activeDir, "meta.json")
    private val stagingDir = File(rootDir, "staging")
    private val blacklistFile = File(rootDir, "blacklist.json")

    @Volatile
    private var runningSource: PiHostSource = PiHostSource.BUILT_IN

    @Volatile
    private var runningMeta: PiHostInstalledMeta? = null

    @Volatile
    private var lastRollbackReason: String? = null

    private val _status = MutableStateFlow(computeStatus())
    val status: StateFlow<PiHostEngineStatus> = _status.asStateFlow()

    /**
     * Resolves a verified, non-blacklisted, protocol-compatible hot-updated `host.js` if installed.
     * Automatically cleans up corrupted or incompatible active files and returns `null` to fall back
     * to the APK built-in `assets/pi/host.js`.
     */
    fun resolveActiveHotBundle(): ActiveHotBundle? = synchronized(lock) {
        val meta = readInstalledMetaLocked() ?: return@synchronized null
        if (meta.bridgeVersion != expectedBridgeVersion) {
            clearActiveLocked()
            refreshStatusLocked()
            return@synchronized null
        }
        val sha = meta.sha256.lowercase()
        if (!SHA256_REGEX.matches(sha) || sha in readBlacklistLocked()) {
            clearActiveLocked()
            refreshStatusLocked()
            return@synchronized null
        }
        if (!activeHostFile.isFile || activeHostFile.length() != meta.size || meta.size <= 0L) {
            clearActiveLocked()
            refreshStatusLocked()
            return@synchronized null
        }
        ActiveHotBundle(file = activeHostFile, meta = meta.copy(sha256 = sha))
    }

    /** Records which bundle is currently executing inside the live WebView. */
    fun markRunningBundle(bundle: ActiveHotBundle?) {
        synchronized(lock) {
            if (bundle != null) {
                runningSource = PiHostSource.HOT_UPDATE
                runningMeta = bundle.meta
            } else {
                runningSource = PiHostSource.BUILT_IN
                runningMeta = null
            }
            refreshStatusLocked()
        }
    }

    /**
     * Checks the remote manifest, validates protocol compatibility and version freshness,
     * downloads `host.js` to staging with streaming SHA-256 + byte-size verification,
     * performs basic content sanity checks, and atomically installs it into `active/`.
     */
    suspend fun checkAndInstallUpdate(): Result<PiHostUpdateOutcome> = withContext(ioDispatcher) {
        runCatching {
            val rawManifest = httpClient.fetchText(manifestUrl)
            val manifest = parseAndValidateManifest(rawManifest)

            if (manifest.bridgeVersion != expectedBridgeVersion) {
                return@runCatching PiHostUpdateOutcome.IncompatibleBridge(
                    remoteBridgeVersion = manifest.bridgeVersion,
                    expectedBridgeVersion = expectedBridgeVersion,
                )
            }

            val blacklist = synchronized(lock) { readBlacklistLocked() }
            if (manifest.sha256 in blacklist) {
                return@runCatching PiHostUpdateOutcome.Blacklisted(manifest)
            }

            val currentInstalled = synchronized(lock) { readInstalledMetaLocked() }
            val currentPiVersion = currentInstalled?.piVersion ?: builtInPiVersion
            val currentBundleVersion = currentInstalled?.bundleVersion ?: builtInBundleVersion
            val currentSha = currentInstalled?.sha256?.lowercase()

            if (currentSha != null && currentSha == manifest.sha256) {
                return@runCatching PiHostUpdateOutcome.UpToDate(currentPiVersion)
            }
            if (!isRemoteVersionNewer(
                    remotePiVersion = manifest.piVersion,
                    remoteBundleVersion = manifest.bundleVersion,
                    currentPiVersion = currentPiVersion,
                    currentBundleVersion = currentBundleVersion,
                )
            ) {
                return@runCatching PiHostUpdateOutcome.UpToDate(currentPiVersion)
            }

            stagingDir.mkdirs()
            val tempFile = File.createTempFile("host-", ".js.tmp", stagingDir)
            try {
                val (bytesRead, actualSha256, hasMarker) = downloadAndVerify(manifest, tempFile)
                if (bytesRead != manifest.size) {
                    throw IOException("引擎包大小校验失败（期望 ${manifest.size} 字节，实际 $bytesRead 字节）")
                }
                if (actualSha256 != manifest.sha256) {
                    throw IOException("引擎包 SHA-256 校验失败，已丢弃文件")
                }
                if (!hasMarker) {
                    throw IOException("引擎包内容完整性校验失败（缺少 ZaiHost 入口标记）")
                }

                val meta = PiHostInstalledMeta(
                    bridgeVersion = manifest.bridgeVersion,
                    piVersion = manifest.piVersion,
                    bundleVersion = manifest.bundleVersion,
                    sha256 = actualSha256,
                    size = bytesRead,
                    updatedAt = manifest.updatedAt,
                    installedAtMs = nowMs(),
                )
                installVerifiedFile(tempFile, meta)
                PiHostUpdateOutcome.Updated(meta)
            } catch (e: Throwable) {
                runCatching { tempFile.delete() }
                throw e
            }
        }.onFailure { if (it is CancellationException) throw it }
    }

    /**
     * Blacklists the failed hot-update SHA-256, removes active hot-update files,
     * and switches state back to the APK built-in bundle.
     */
    fun blacklistAndRollback(failedSha256: String?, reason: String) {
        synchronized(lock) {
            val shaToBlock = (failedSha256 ?: readInstalledMetaLocked()?.sha256)?.lowercase()
            if (!shaToBlock.isNullOrBlank() && SHA256_REGEX.matches(shaToBlock)) {
                appendBlacklistLocked(shaToBlock, reason)
            }
            clearActiveLocked()
            runningSource = PiHostSource.BUILT_IN
            runningMeta = null
            lastRollbackReason = reason
            refreshStatusLocked()
        }
    }

    /**
     * Manually removes the installed hot update without blacklisting it, restoring the built-in engine.
     */
    fun restoreBuiltIn() {
        synchronized(lock) {
            clearActiveLocked()
            runningSource = PiHostSource.BUILT_IN
            runningMeta = null
            lastRollbackReason = null
            refreshStatusLocked()
        }
    }

    fun blacklistedHashes(): Set<String> = synchronized(lock) { readBlacklistLocked() }

    fun hasInstalledHotUpdate(): Boolean = synchronized(lock) { readInstalledMetaLocked() != null }

    internal fun parseAndValidateManifest(rawJson: String): PiHostManifest {
        val parsed = runCatching { json.decodeFromString<PiHostManifest>(rawJson) }
            .getOrElse { throw IOException("引擎清单 JSON 解析失败：${it.message}", it) }
        val cleanSha = parsed.sha256.trim().lowercase()
        if (!SHA256_REGEX.matches(cleanSha)) {
            throw IOException("引擎清单缺少合法的 SHA-256 摘要")
        }
        if (parsed.size <= 0L || parsed.size > MAX_BUNDLE_BYTES) {
            throw IOException("引擎包体积超出允许范围（${parsed.size} 字节）")
        }
        if (parsed.piVersion.isBlank() || parsed.bundleVersion.isBlank()) {
            throw IOException("引擎清单缺少版本字段")
        }
        val cleanUrl = parsed.downloadUrl.trim()
        if (!isAllowedDownloadUrl(cleanUrl)) {
            throw IOException("拒绝从非信任源下载引擎包：$cleanUrl")
        }
        return parsed.copy(
            piVersion = parsed.piVersion.trim(),
            bundleVersion = parsed.bundleVersion.trim(),
            sha256 = cleanSha,
            downloadUrl = cleanUrl,
            updatedAt = parsed.updatedAt.trim(),
        )
    }

    private data class DownloadVerification(
        val bytesRead: Long,
        val sha256Hex: String,
        val hasZaiHostMarker: Boolean,
    )

    private fun downloadAndVerify(manifest: PiHostManifest, target: File): DownloadVerification {
        val digest = MessageDigest.getInstance("SHA-256")
        var totalBytes = 0L
        var hasMarker = false
        var tail = ""

        httpClient.openStream(manifest.downloadUrl).use { input ->
            FileOutputStream(target).use { output ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read < 0) break
                    if (read == 0) continue
                    totalBytes += read
                    if (totalBytes > MAX_BUNDLE_BYTES || totalBytes > manifest.size) {
                        throw IOException("引擎包实际体积超过清单声明（>${manifest.size} 字节）")
                    }
                    digest.update(buf, 0, read)
                    output.write(buf, 0, read)
                    if (!hasMarker) {
                        val chunkStr = String(buf, 0, read, Charsets.ISO_8859_1)
                        val combined = tail + chunkStr
                        if (combined.contains(REQUIRED_BUNDLE_MARKER)) {
                            hasMarker = true
                            tail = ""
                        } else {
                            tail = combined.takeLast(REQUIRED_BUNDLE_MARKER.length)
                        }
                    }
                }
                output.flush()
            }
        }
        val shaHex = digest.digest().joinToString("") { "%02x".format(it) }
        return DownloadVerification(totalBytes, shaHex, hasMarker)
    }

    private fun installVerifiedFile(stagedFile: File, meta: PiHostInstalledMeta) {
        synchronized(lock) {
            activeDir.mkdirs()
            val stagedHostInActive = File(activeDir, "host.js.new")
            moveOrCopyAtomically(stagedFile, stagedHostInActive)
            moveOrCopyAtomically(stagedHostInActive, activeHostFile)

            val metaTmp = File(activeDir, "meta.json.tmp")
            metaTmp.writeText(json.encodeToString(meta), Charsets.UTF_8)
            moveOrCopyAtomically(metaTmp, activeMetaFile)

            lastRollbackReason = null
            refreshStatusLocked()
        }
    }

    private fun moveOrCopyAtomically(src: File, dst: File) {
        if (src.renameTo(dst)) return
        src.copyTo(dst, overwrite = true)
        src.delete()
    }

    private fun readInstalledMetaLocked(): PiHostInstalledMeta? {
        if (!activeMetaFile.isFile) return null
        return runCatching {
            json.decodeFromString<PiHostInstalledMeta>(activeMetaFile.readText(Charsets.UTF_8))
        }.getOrNull()
    }

    private fun clearActiveLocked() {
        runCatching { activeHostFile.delete() }
        runCatching { activeMetaFile.delete() }
        runCatching { File(activeDir, "host.js.new").delete() }
        runCatching { File(activeDir, "meta.json.tmp").delete() }
    }

    private fun readBlacklistLocked(): Set<String> {
        if (!blacklistFile.isFile) return emptySet()
        return runCatching {
            json.decodeFromString<PiHostBlacklistStore>(blacklistFile.readText(Charsets.UTF_8))
                .entries
                .map { it.sha256.lowercase() }
                .filter { SHA256_REGEX.matches(it) }
                .toSet()
        }.getOrDefault(emptySet())
    }

    private fun appendBlacklistLocked(sha256: String, reason: String) {
        rootDir.mkdirs()
        val existing = if (blacklistFile.isFile) {
            runCatching {
                json.decodeFromString<PiHostBlacklistStore>(blacklistFile.readText(Charsets.UTF_8)).entries
            }.getOrDefault(emptyList())
        } else {
            emptyList()
        }
        val filtered = existing.filterNot { it.sha256.equals(sha256, ignoreCase = true) }
        val updated = (filtered + PiHostBlacklistEntry(sha256 = sha256, reason = reason, recordedAtMs = nowMs()))
            .takeLast(MAX_BLACKLIST_ENTRIES)
        val tmp = File(rootDir, "blacklist.json.tmp")
        tmp.writeText(json.encodeToString(PiHostBlacklistStore(updated)), Charsets.UTF_8)
        moveOrCopyAtomically(tmp, blacklistFile)
    }

    private fun refreshStatusLocked() {
        _status.value = computeStatus()
    }

    private fun computeStatus(): PiHostEngineStatus {
        val installed = readInstalledMetaLocked()
        val running = runningMeta
        val pending = if (installed != null && installed.sha256 != running?.sha256) installed else null
        return PiHostEngineStatus(
            source = runningSource,
            piVersion = running?.piVersion ?: builtInPiVersion,
            bundleVersion = running?.bundleVersion ?: builtInBundleVersion,
            activeSha256 = running?.sha256,
            pendingHotUpdate = pending,
            lastRollbackReason = lastRollbackReason,
        )
    }

    companion object {
        const val BUILTIN_PI_VERSION = "1.10.0"
        const val BUILTIN_BUNDLE_VERSION = "1.10.0-1"
        const val DEFAULT_MANIFEST_URL =
            "https://github.com/haaharden/toolbox-mobile/releases/download/pi-host-latest/pi-host-manifest.json"
        const val REQUIRED_BUNDLE_MARKER = "ZaiHost"
        const val MAX_BUNDLE_BYTES = 20L * 1024L * 1024L
        private const val MAX_BLACKLIST_ENTRIES = 32
        private val SHA256_REGEX = Regex("^[0-9a-f]{64}$")

        private val ALLOWED_GITHUB_ASSET_HOSTS = setOf(
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "github-releases.githubusercontent.com",
        )

        fun isAllowedDownloadUrl(rawUrl: String): Boolean {
            val uri = runCatching { URI(rawUrl.trim()) }.getOrNull() ?: return false
            if (!uri.scheme.equals("https", ignoreCase = true)) return false
            val host = uri.host?.lowercase() ?: return false
            val path = uri.rawPath.orEmpty()
            if (path.contains("..")) return false
            return when {
                host == "github.com" -> path.startsWith("/haaharden/toolbox-mobile/")
                host in ALLOWED_GITHUB_ASSET_HOSTS -> path.isNotEmpty()
                else -> false
            }
        }

        fun isRemoteVersionNewer(
            remotePiVersion: String,
            remoteBundleVersion: String,
            currentPiVersion: String,
            currentBundleVersion: String,
        ): Boolean {
            val piCmp = compareVersionStrings(remotePiVersion, currentPiVersion)
            if (piCmp != 0) return piCmp > 0
            return compareVersionStrings(remoteBundleVersion, currentBundleVersion) > 0
        }

        internal fun compareVersionStrings(a: String, b: String): Int {
            val partsA = tokenizeVersion(a)
            val partsB = tokenizeVersion(b)
            val maxLen = maxOf(partsA.size, partsB.size)
            for (i in 0 until maxLen) {
                val pa = partsA.getOrNull(i)
                val pb = partsB.getOrNull(i)
                if (pa == pb) continue
                if (pa == null) return -1
                if (pb == null) return 1
                val na = pa.toLongOrNull()
                val nb = pb.toLongOrNull()
                val cmp = when {
                    na != null && nb != null -> na.compareTo(nb)
                    na != null -> 1
                    nb != null -> -1
                    else -> pa.compareTo(pb)
                }
                if (cmp != 0) return cmp
            }
            return 0
        }

        private fun tokenizeVersion(raw: String): List<String> =
            raw.trim()
                .removePrefix("v")
                .split('.', '-', '_', '+')
                .filter { it.isNotBlank() }
    }
}
