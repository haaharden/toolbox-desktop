package com.self.toolbox

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ToolboxUpdaterSecurityTest {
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
    }
}
