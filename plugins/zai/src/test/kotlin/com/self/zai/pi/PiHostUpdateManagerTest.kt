package com.self.zai.pi

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest

@OptIn(ExperimentalCoroutinesApi::class)
class PiHostUpdateManagerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private class FakeHttpClient(
        private val manifestJson: String,
        private val bundleBytes: ByteArray,
    ) : PiHostHttpClient {
        var downloadCalls: Int = 0

        override fun fetchText(url: String): String = manifestJson

        override fun openStream(url: String): InputStream {
            downloadCalls++
            return ByteArrayInputStream(bundleBytes)
        }
    }

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    private fun buildManifestJson(
        bridgeVersion: Int = PiBridgeCodec.PI_HOST_BRIDGE_VERSION,
        piVersion: String = "1.11.0",
        bundleVersion: String = "1.11.0-1",
        sha256: String,
        size: Long,
        downloadUrl: String = "https://github.com/haaharden/toolbox-mobile/releases/download/pi-host-latest/host.js",
        updatedAt: String = "2026-12-18T00:00:00Z",
    ): String = """
        {
          "bridgeVersion": $bridgeVersion,
          "piVersion": "$piVersion",
          "bundleVersion": "$bundleVersion",
          "sha256": "$sha256",
          "size": $size,
          "downloadUrl": "$downloadUrl",
          "updatedAt": "$updatedAt"
        }
    """.trimIndent()

    @Test
    fun `downloads verifies sha256 and installs valid hot update atomically`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "/* pi host */ globalThis.ZaiHost = { init() {} };".toByteArray(Charsets.UTF_8)
        val sha = sha256Hex(payload)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(piVersion = "1.11.0", bundleVersion = "1.11.0-1", sha256 = sha, size = payload.size.toLong()),
            bundleBytes = payload,
        )
        val root = File(tempFolder.root, "pi-host")
        val manager = PiHostUpdateManager(rootDir = root, httpClient = http, ioDispatcher = dispatcher)

        assertNull(manager.resolveActiveHotBundle())
        val outcome = manager.checkAndInstallUpdate().getOrThrow()
        assertTrue(outcome is PiHostUpdateOutcome.Updated)
        val installed = (outcome as PiHostUpdateOutcome.Updated).installed
        assertEquals("1.11.0", installed.piVersion)
        assertEquals("1.11.0-1", installed.bundleVersion)
        assertEquals(sha, installed.sha256)
        assertEquals(1, http.downloadCalls)

        val active = manager.resolveActiveHotBundle()
        assertNotNull(active)
        assertEquals(sha, active!!.meta.sha256)
        assertTrue(active.file.isFile)
        assertEquals(payload.size.toLong(), active.file.length())

        // Subsequent check with same manifest should be UpToDate without re-downloading
        val second = manager.checkAndInstallUpdate().getOrThrow()
        assertTrue(second is PiHostUpdateOutcome.UpToDate)
        assertEquals(1, http.downloadCalls)
    }

    @Test
    fun `rejects sha256 mismatch and deletes temporary staging file`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "globalThis.ZaiHost = {};".toByteArray(Charsets.UTF_8)
        val wrongSha = "0".repeat(64)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(sha256 = wrongSha, size = payload.size.toLong()),
            bundleBytes = payload,
        )
        val root = File(tempFolder.root, "pi-host")
        val manager = PiHostUpdateManager(rootDir = root, httpClient = http, ioDispatcher = dispatcher)

        val result = manager.checkAndInstallUpdate()
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains("SHA-256"))
        assertNull(manager.resolveActiveHotBundle())
        val stagingLeftovers = File(root, "staging").listFiles().orEmpty()
        assertEquals(0, stagingLeftovers.size)
    }

    @Test
    fun `rejects byte size mismatch and cleans up staging file`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "globalThis.ZaiHost = {};".toByteArray(Charsets.UTF_8)
        val sha = sha256Hex(payload)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(sha256 = sha, size = payload.size.toLong() + 10L),
            bundleBytes = payload,
        )
        val root = File(tempFolder.root, "pi-host")
        val manager = PiHostUpdateManager(rootDir = root, httpClient = http, ioDispatcher = dispatcher)

        val result = manager.checkAndInstallUpdate()
        assertTrue(result.isFailure)
        assertNull(manager.resolveActiveHotBundle())
        assertEquals(0, File(root, "staging").listFiles().orEmpty().size)
    }

    @Test
    fun `rejects bundle missing ZaiHost marker`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "console.log('corrupted bundle');".toByteArray(Charsets.UTF_8)
        val sha = sha256Hex(payload)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(sha256 = sha, size = payload.size.toLong()),
            bundleBytes = payload,
        )
        val root = File(tempFolder.root, "pi-host")
        val manager = PiHostUpdateManager(rootDir = root, httpClient = http, ioDispatcher = dispatcher)

        val result = manager.checkAndInstallUpdate()
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains("ZaiHost"))
        assertNull(manager.resolveActiveHotBundle())
    }

    @Test
    fun `rejects incompatible bridgeVersion without downloading`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "globalThis.ZaiHost = {};".toByteArray(Charsets.UTF_8)
        val sha = sha256Hex(payload)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(bridgeVersion = 2, sha256 = sha, size = payload.size.toLong()),
            bundleBytes = payload,
        )
        val manager = PiHostUpdateManager(
            rootDir = File(tempFolder.root, "pi-host"),
            httpClient = http,
            ioDispatcher = dispatcher,
        )

        val outcome = manager.checkAndInstallUpdate().getOrThrow()
        assertEquals(PiHostUpdateOutcome.IncompatibleBridge(remoteBridgeVersion = 2, expectedBridgeVersion = 1), outcome)
        assertEquals(0, http.downloadCalls)
    }

    @Test
    fun `rejects untrusted download URLs`() {
        assertTrue(PiHostUpdateManager.isAllowedDownloadUrl("https://github.com/haaharden/toolbox-mobile/releases/download/pi-host-latest/host.js"))
        assertTrue(PiHostUpdateManager.isAllowedDownloadUrl("https://objects.githubusercontent.com/github-production-release-asset/host.js"))
        assertFalse(PiHostUpdateManager.isAllowedDownloadUrl("http://github.com/haaharden/toolbox-mobile/releases/download/pi-host-latest/host.js"))
        assertFalse(PiHostUpdateManager.isAllowedDownloadUrl("https://github.com/other/repo/releases/download/pi-host-latest/host.js"))
        assertFalse(PiHostUpdateManager.isAllowedDownloadUrl("https://evil.example.com/host.js"))
        assertFalse(PiHostUpdateManager.isAllowedDownloadUrl("https://github.com/haaharden/toolbox-mobile/../other/host.js"))
    }

    @Test
    fun `blacklisted sha256 is skipped and active hot update is cleared on rollback`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "globalThis.ZaiHost = { broken: true };".toByteArray(Charsets.UTF_8)
        val sha = sha256Hex(payload)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(piVersion = "1.11.0", bundleVersion = "1.11.0-1", sha256 = sha, size = payload.size.toLong()),
            bundleBytes = payload,
        )
        val root = File(tempFolder.root, "pi-host")
        val manager = PiHostUpdateManager(rootDir = root, httpClient = http, ioDispatcher = dispatcher)

        assertTrue(manager.checkAndInstallUpdate().getOrThrow() is PiHostUpdateOutcome.Updated)
        assertNotNull(manager.resolveActiveHotBundle())

        manager.blacklistAndRollback(sha, "热更新引擎启动超时")
        assertNull(manager.resolveActiveHotBundle())
        assertTrue(sha in manager.blacklistedHashes())
        assertEquals(PiHostSource.BUILT_IN, manager.status.value.source)
        assertEquals("热更新引擎启动超时", manager.status.value.lastRollbackReason)

        // Next check sees the same bad sha256 and skips downloading
        val nextOutcome = manager.checkAndInstallUpdate().getOrThrow()
        assertTrue(nextOutcome is PiHostUpdateOutcome.Blacklisted)
        assertEquals(1, http.downloadCalls)
    }

    @Test
    fun `restoreBuiltIn clears active hot update without blacklisting`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        val payload = "globalThis.ZaiHost = { ok: true };".toByteArray(Charsets.UTF_8)
        val sha = sha256Hex(payload)
        val http = FakeHttpClient(
            manifestJson = buildManifestJson(piVersion = "1.11.0", bundleVersion = "1.11.0-1", sha256 = sha, size = payload.size.toLong()),
            bundleBytes = payload,
        )
        val manager = PiHostUpdateManager(
            rootDir = File(tempFolder.root, "pi-host"),
            httpClient = http,
            ioDispatcher = dispatcher,
        )

        assertTrue(manager.checkAndInstallUpdate().getOrThrow() is PiHostUpdateOutcome.Updated)
        manager.restoreBuiltIn()
        assertNull(manager.resolveActiveHotBundle())
        assertFalse(sha in manager.blacklistedHashes())

        // Can be re-installed again cleanly
        assertTrue(manager.checkAndInstallUpdate().getOrThrow() is PiHostUpdateOutcome.Updated)
        assertEquals(2, http.downloadCalls)
    }

    @Test
    fun `version comparison handles same piVersion bundle bump and built-in parity`() {
        assertFalse(PiHostUpdateManager.isRemoteVersionNewer("1.10.0", "1.10.0-1", "1.10.0", "1.10.0-1"))
        assertTrue(PiHostUpdateManager.isRemoteVersionNewer("1.10.0", "1.10.0-2", "1.10.0", "1.10.0-1"))
        assertTrue(PiHostUpdateManager.isRemoteVersionNewer("1.10.1", "1.10.1-1", "1.10.0", "1.10.0-9"))
        assertTrue(PiHostUpdateManager.isRemoteVersionNewer("1.11.0", "1.11.0-1", "1.10.0", "1.10.0-1"))
        assertFalse(PiHostUpdateManager.isRemoteVersionNewer("1.9.9", "1.9.9-9", "1.10.0", "1.10.0-1"))
    }

    @Test
    fun `boot guard rolls back once on startup timeout and never loops on built-in boot`() = runTest {
        val rollbacks = mutableListOf<Pair<String, String>>()
        val guard = PiHostBootGuard(
            scope = this,
            expectedBridgeVersion = 1,
            startupTimeoutMs = 10_000L,
            onRollbackToBuiltIn = { sha, reason -> rollbacks += sha to reason },
        )

        val badSha = "a".repeat(64)
        guard.beginBoot(bootId = 1L, hotBundleSha256 = badSha)
        advanceTimeBy(9_999L)
        runCurrent()
        assertTrue(rollbacks.isEmpty())

        advanceTimeBy(2L)
        runCurrent()
        assertEquals(1, rollbacks.size)
        assertEquals(badSha, rollbacks.single().first)
        assertTrue(rollbacks.single().second.contains("超时"))

        // Second boot loads built-in (hotBundleSha256 = null): never triggers rollback even after long delay
        guard.beginBoot(bootId = 2L, hotBundleSha256 = null)
        advanceTimeBy(60_000L)
        runCurrent()
        assertEquals(1, rollbacks.size)
        guard.cancel()
    }

    @Test
    fun `boot guard rolls back on bridgeVersion mismatch and renderer crash`() = runTest {
        val rollbacks = mutableListOf<Pair<String, String>>()
        val guard = PiHostBootGuard(
            scope = this,
            expectedBridgeVersion = 1,
            startupTimeoutMs = 10_000L,
            onRollbackToBuiltIn = { sha, reason -> rollbacks += sha to reason },
        )

        // 1. Bridge version mismatch on ready
        val sha1 = "b".repeat(64)
        guard.beginBoot(bootId = 1L, hotBundleSha256 = sha1)
        assertFalse(guard.onReadyReceived(bootId = 1L, bridgeVersion = 2))
        assertEquals(1, rollbacks.size)
        assertEquals(sha1, rollbacks[0].first)
        assertTrue(rollbacks[0].second.contains("协议版本"))
        // Advancing past timeout must not double-trigger rollback
        advanceTimeBy(20_000L)
        runCurrent()
        assertEquals(1, rollbacks.size)

        // 2. Renderer crash while hot update active
        val sha2 = "c".repeat(64)
        guard.beginBoot(bootId = 2L, hotBundleSha256 = sha2)
        assertTrue(guard.onRenderProcessGone(bootId = 2L))
        assertEquals(2, rollbacks.size)
        assertEquals(sha2, rollbacks[1].first)

        // 3. Renderer crash while built-in active returns false (no rollback)
        guard.beginBoot(bootId = 3L, hotBundleSha256 = null)
        assertFalse(guard.onRenderProcessGone(bootId = 3L))
        assertEquals(2, rollbacks.size)

        // 4. Valid ready cancels watchdog
        val sha3 = "d".repeat(64)
        guard.beginBoot(bootId = 4L, hotBundleSha256 = sha3)
        assertTrue(guard.onReadyReceived(bootId = 4L, bridgeVersion = 1))
        advanceTimeBy(20_000L)
        runCurrent()
        assertEquals(2, rollbacks.size)
        guard.cancel()
    }
}
