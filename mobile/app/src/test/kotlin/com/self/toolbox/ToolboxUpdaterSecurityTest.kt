package com.self.toolbox

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.io.File
import java.security.MessageDigest
import java.util.Base64

class ToolboxUpdaterSecurityTest {
    private fun sha512Base64(bytes: ByteArray): String =
        Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-512").digest(bytes))

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    @Test
    fun `trusted GitHub HTTPS download urls pass`() {
        val urls = listOf(
            "https://github.com/haaharden/toolbox-desktop/releases/download/mobile-v0.2.18/app.apk",
            "https://objects.githubusercontent.com/github-production-release-asset/12345",
            "https://release-assets.githubusercontent.com/asset.apk",
            "https://github-production-release-asset-2e65be.s3.amazonaws.com/asset.apk",
        )
        for (url in urls) {
            assertEquals(url, ToolboxUpdater.validateDownloadUrl(url))
        }
    }

    @Test
    fun `untrusted scheme host port or credentials are rejected`() {
        val badUrls = listOf(
            "http://github.com/owner/repo/releases/download/mobile-v1.0.0/app.apk",
            "https://evil.example.com/app.apk",
            "https://github.com.evil.com/app.apk",
            "https://user:pass@github.com/owner/repo/app.apk",
            "https://github.com:8443/owner/repo/app.apk",
            "file:///data/local/tmp/app.apk",
            "not a url",
        )
        for (url in badUrls) {
            assertThrows(IllegalArgumentException::class.java) {
                ToolboxUpdater.validateDownloadUrl(url)
            }
        }
    }

    @Test
    fun `selectRelease drops apk urls outside trusted hosts`() {
        val json = """
            [
              {
                "tag_name": "mobile-v0.2.99",
                "draft": false,
                "prerelease": false,
                "body": "notes",
                "html_url": "https://github.com/haaharden/toolbox-desktop/releases/tag/mobile-v0.2.99",
                "assets": [
                  { "name": "toolbox.apk", "browser_download_url": "https://evil.example.com/toolbox.apk" }
                ]
              }
            ]
        """.trimIndent()
        val release = ToolboxUpdater.selectRelease(json, "haaharden/toolbox-desktop", "0.2.18")
        assertNull(release?.apkDownloadUrl)
        assertNull(release?.manifestUrl)
    }

    @Test
    fun `selectRelease accepts trusted latest json manifest and rejects untrusted or duplicate manifest`() {
        val validJson = """
            [
              {
                "tag_name": "mobile-v0.2.20",
                "draft": false,
                "prerelease": false,
                "body": "notes",
                "html_url": "https://github.com/haaharden/toolbox-mobile/releases/tag/mobile-v0.2.20",
                "assets": [
                  { "name": "app-release.apk", "browser_download_url": "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/app-release.apk" },
                  { "name": "latest.json", "browser_download_url": "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/latest.json" }
                ]
              }
            ]
        """.trimIndent()
        val valid = ToolboxUpdater.selectRelease(validJson, "haaharden/toolbox-mobile", "0.2.19")
        assertEquals("app-release.apk", valid?.apkFileName)
        assertEquals(
            "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/latest.json",
            valid?.manifestUrl,
        )
        assertEquals(
            "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/app-release.apk",
            valid?.apkDownloadUrl,
        )

        val untrustedManifestJson = """
            [
              {
                "tag_name": "mobile-v0.2.20",
                "draft": false,
                "prerelease": false,
                "body": "notes",
                "html_url": "https://github.com/haaharden/toolbox-mobile/releases/tag/mobile-v0.2.20",
                "assets": [
                  { "name": "app-release.apk", "browser_download_url": "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/app-release.apk" },
                  { "name": "latest.json", "browser_download_url": "https://evil.example.com/latest.json" }
                ]
              }
            ]
        """.trimIndent()
        val rejected = ToolboxUpdater.selectRelease(untrustedManifestJson, "haaharden/toolbox-mobile", "0.2.19")
        assertNull(rejected?.manifestUrl)
        assertNull(rejected?.apkDownloadUrl)

        val duplicateManifestJson = """
            [
              {
                "tag_name": "mobile-v0.2.20",
                "draft": false,
                "prerelease": false,
                "body": "notes",
                "html_url": "https://github.com/haaharden/toolbox-mobile/releases/tag/mobile-v0.2.20",
                "assets": [
                  { "name": "app-release.apk", "browser_download_url": "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/app-release.apk" },
                  { "name": "latest.json", "browser_download_url": "https://github.com/haaharden/toolbox-mobile/releases/download/mobile-v0.2.20/latest.json" },
                  { "name": "latest.json", "browser_download_url": "https://objects.githubusercontent.com/latest.json" }
                ]
              }
            ]
        """.trimIndent()
        val duplicated = ToolboxUpdater.selectRelease(duplicateManifestJson, "haaharden/toolbox-mobile", "0.2.19")
        assertNull(duplicated?.manifestUrl)
        assertNull(duplicated?.apkDownloadUrl)
    }

    @Test
    fun `parseAndValidateManifest enforces version file size and digest formats`() {
        val sample = "toolbox-apk-sample".toByteArray(Charsets.UTF_8)
        val validSha512 = sha512Base64(sample)
        val validSha256 = sha256Hex(sample)

        val validRaw = """
            {
              "versionName": "0.2.20",
              "versionCode": 52,
              "file": "app-release.apk",
              "size": ${sample.size},
              "sha512": "$validSha512",
              "sha256": "$validSha256"
            }
        """.trimIndent()
        val parsed = ToolboxUpdater.parseAndValidateManifest(validRaw, "0.2.20", "app-release.apk")
        assertEquals("0.2.20", parsed.versionName)
        assertEquals(52L, parsed.versionCode)
        assertEquals(sample.size.toLong(), parsed.size)
        assertEquals(validSha512, parsed.sha512Base64)
        assertEquals(validSha256, parsed.sha256Hex)

        val badCases = listOf(
            validRaw.replace("\"0.2.20\"", "\"0.2.19\""),
            validRaw.replace("52", "0"),
            validRaw.replace("\"app-release.apk\"", "\"../other.apk\""),
            validRaw.replace("${sample.size}", "0"),
            validRaw.replace("${sample.size}", "${ToolboxUpdater.MAX_APK_BYTES + 1}"),
            validRaw.replace(validSha512, "not-base64"),
            validRaw.replace(validSha256, "XYZ"),
            validRaw.replace(validSha256, validSha256.uppercase()),
            validRaw + " ".repeat(ToolboxUpdater.MAX_MANIFEST_BYTES.toInt() + 1),
        )
        for (bad in badCases) {
            assertThrows(IllegalArgumentException::class.java) {
                ToolboxUpdater.parseAndValidateManifest(bad, "0.2.20", "app-release.apk")
            }
        }

        val withoutSha256 = """
            {
              "versionName": "0.2.20",
              "versionCode": 52,
              "file": "app-release.apk",
              "size": ${sample.size},
              "sha512": "$validSha512"
            }
        """.trimIndent()
        assertNull(ToolboxUpdater.parseAndValidateManifest(withoutSha256, "0.2.20", "app-release.apk").sha256Hex)
    }

    @Test
    fun `verifyFileDigest passes on matching file and fails on mismatch`() {
        val sample = "verified-release-bytes".toByteArray(Charsets.UTF_8)
        val tmp = File.createTempFile("updater-digest-", ".apk")
        try {
            tmp.writeBytes(sample)
            val manifest = ApkManifest(
                versionName = "0.2.20",
                versionCode = 52L,
                file = "app-release.apk",
                size = sample.size.toLong(),
                sha512Base64 = sha512Base64(sample),
                sha256Hex = sha256Hex(sample),
            )
            ToolboxUpdater.verifyFileDigest(tmp, manifest)

            val wrongSha512 = manifest.copy(sha512Base64 = sha512Base64("tampered-release-bytes".toByteArray()))
            assertThrows(IllegalStateException::class.java) {
                ToolboxUpdater.verifyFileDigest(tmp, wrongSha512)
            }

            val wrongSha256 = manifest.copy(sha256Hex = sha256Hex("tampered-release-bytes".toByteArray()))
            assertThrows(IllegalStateException::class.java) {
                ToolboxUpdater.verifyFileDigest(tmp, wrongSha256)
            }

            val wrongSize = manifest.copy(size = sample.size.toLong() + 1L)
            assertThrows(IllegalStateException::class.java) {
                ToolboxUpdater.verifyFileDigest(tmp, wrongSize)
            }
        } finally {
            tmp.delete()
        }
    }
}
