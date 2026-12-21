package com.self.toolbox

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.self.toolbox.pluginapi.HostShellBridge
import com.self.toolbox.pluginapi.ToolboxServiceRegistry
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.URI
import java.security.MessageDigest
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import java.util.concurrent.TimeUnit

data class ToolboxReleaseInfo(
    val versionName: String,
    val releaseNotes: String,
    val apkDownloadUrl: String?,
    val htmlUrl: String,
    val isNewer: Boolean,
)

@Serializable
private data class GhReleaseDto(
    @SerialName("tag_name") val tagName: String = "",
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    val body: String? = null,
    @SerialName("html_url") val htmlUrl: String = "",
    val assets: List<GhAssetDto> = emptyList(),
)

@Serializable
private data class GhAssetDto(
    val name: String = "",
    @SerialName("browser_download_url") val downloadUrl: String = "",
)

internal data class ApkIdentity(
    val packageName: String,
    val signingDigests: Set<String>,
    val versionCode: Long,
) {
    fun requireValidUpdate(update: ApkIdentity) {
        require(update.packageName == packageName) { "下载的 APK 包名与当前应用不一致" }
        require(signingDigests.isNotEmpty() && update.signingDigests.isNotEmpty()) {
            "无法验证更新：当前应用或下载的 APK 缺少签名证书"
        }
        require(update.signingDigests == signingDigests) { "下载的 APK 签名证书与当前应用不一致" }
        require(update.versionCode > versionCode) {
            "更新 APK 的版本代码（${update.versionCode}）必须高于当前版本（$versionCode）"
        }
    }
}

private fun PackageInfo.apkIdentity(): ApkIdentity {
    val sha256 = MessageDigest.getInstance("SHA-256")
    // Signing history may include retired keys. Only current signers identify this APK.
    val signingDigests = signingInfo?.apkContentsSigners.orEmpty().mapTo(mutableSetOf()) {
        sha256.digest(it.toByteArray()).toHexString()
    }
    return ApkIdentity(packageName, signingDigests, longVersionCode)
}

object ToolboxUpdater {
    private val json = Json { ignoreUnknownKeys = true }
    internal val client = OkHttpClient.Builder()
        .protocols(listOf(Protocol.HTTP_1_1))
        .retryOnConnectionFailure(true)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    private val downloadClient = client.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    internal const val MAX_APK_BYTES = 250L * 1024L * 1024L
    private const val MAX_REDIRECTS = 5
    private val allowedDownloadHosts = setOf(
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github-production-release-asset-2e65be.s3.amazonaws.com",
    )

    internal fun validateDownloadUrl(rawUrl: String): String {
        val uri = runCatching { URI(rawUrl.trim()) }.getOrElse {
            throw IllegalArgumentException("下载链接格式无效")
        }
        val scheme = uri.scheme?.lowercase()
        val host = uri.host?.lowercase()
        require(
            scheme == "https" &&
                uri.userInfo == null &&
                uri.port == -1 &&
                host != null &&
                host in allowedDownloadHosts,
        ) { "下载链接必须使用受信任的 GitHub HTTPS 地址" }
        return uri.toASCIIString()
    }

    private val repoPattern = Regex("[A-Za-z0-9-]+/[A-Za-z0-9_.-]+")

    fun normalizeUpdateRepo(input: String): String? =
        input.trim().removePrefix("https://github.com/").trim('/').takeIf {
            repoPattern.matches(it) && it.substringAfter('/') !in listOf(".", "..")
        }

    // This repository also publishes APKs for another application ID.
    private const val TAG_PREFIX = "mobile-v"
    private val stableVersion = Regex("""(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}""")

    private data class Version(val major: Int, val minor: Int, val patch: Int) : Comparable<Version> {
        override fun compareTo(other: Version) = compareValuesBy(this, other, Version::major, Version::minor, Version::patch)
    }

    private fun parseVersion(text: String): Version? {
        if (!stableVersion.matches(text)) return null
        val (major, minor, patch) = text.split('.').map { it.toIntOrNull() ?: return null }
        return Version(major, minor, patch)
    }

    internal fun selectRelease(body: String, repo: String, currentVersionName: String): ToolboxReleaseInfo? {
        val current = requireNotNull(parseVersion(currentVersionName))
        val (version, release) = json.decodeFromString<List<GhReleaseDto>>(body)
            .mapNotNull { release ->
                if (release.draft || release.prerelease || !release.tagName.startsWith(TAG_PREFIX)) return@mapNotNull null
                val version = parseVersion(release.tagName.removePrefix(TAG_PREFIX)) ?: return@mapNotNull null
                version to release
            }
            .maxByOrNull { it.first } ?: return null
        val apk = release.assets.singleOrNull { it.name.endsWith(".apk", ignoreCase = true) }
        return ToolboxReleaseInfo(
            versionName = release.tagName.removePrefix(TAG_PREFIX),
            releaseNotes = release.body.orEmpty().trim(),
            apkDownloadUrl = apk?.downloadUrl?.let { runCatching { validateDownloadUrl(it) }.getOrNull() },
            htmlUrl = release.htmlUrl.ifBlank { "https://github.com/$repo/releases/tag/${release.tagName}" },
            isNewer = version > current,
        )
    }

    suspend fun checkLatestRelease(
        repoSlug: String,
        currentVersionName: String = BuildConfig.VERSION_NAME,
    ): Result<ToolboxReleaseInfo?> = withContext(Dispatchers.IO) {
        runCatching {
            val clean = normalizeUpdateRepo(repoSlug)
            require(clean != null) { "请输入 owner/repo，例如 ${ToolboxSettings.DEFAULT_UPDATE_REPO}" }

            val req = Request.Builder()
                .url("https://api.github.com/repos/$clean/releases?per_page=100")
                .header("Accept", "application/vnd.github+json")
                .header("Cache-Control", "no-cache")
                .header("User-Agent", "Toolbox/$currentVersionName")
                .get()
                .build()

            retryNetwork {
                client.newCall(req).execute().use { resp ->
                    if (resp.code == 404) error("找不到更新仓库（$clean）")
                    if (!resp.isSuccessful) error("检查更新失败：HTTP ${resp.code}")
                    selectRelease(resp.body?.string().orEmpty(), clean, currentVersionName)
                }
            }
        }.onFailure { if (it is CancellationException) throw it }
    }

    suspend fun downloadApk(
        context: Context,
        url: String,
        onProgress: (Float) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val initialUrl = validateDownloadUrl(url)
            val dir = File(context.cacheDir, "updates").apply { mkdirs() }
            retryNetwork {
                onProgress(0f)
                val outFile = File.createTempFile("toolbox-update-", ".apk", dir)

                try {
                    var currentUrl = initialUrl
                    var hops = 0
                    while (true) {
                        val req = Request.Builder()
                            .url(currentUrl)
                            .header("User-Agent", "Toolbox/${BuildConfig.VERSION_NAME}")
                            .get()
                            .build()
                        downloadClient.newCall(req).execute().use { resp ->
                            if (resp.code in setOf(301, 302, 303, 307, 308)) {
                                val location = resp.header("Location") ?: error("重定向缺少目标地址")
                                check(++hops <= MAX_REDIRECTS) { "下载重定向次数过多" }
                                val resolved = URI(currentUrl).resolve(location).toASCIIString()
                                currentUrl = validateDownloadUrl(resolved)
                                return@use
                            }
                            if (!resp.isSuccessful) error("下载失败：HTTP ${resp.code}")
                            val body = resp.body ?: error("响应为空")
                            val total = body.contentLength()
                            if (total > MAX_APK_BYTES) error("下载文件大小超出限制")
                            body.byteStream().use { input ->
                                outFile.outputStream().use { output ->
                                    val buf = ByteArray(16 * 1024)
                                    var copied = 0L
                                    var n: Int
                                    while (input.read(buf).also { n = it } >= 0) {
                                        ensureActive()
                                        copied += n
                                        if (copied > MAX_APK_BYTES) error("下载文件大小超出限制")
                                        output.write(buf, 0, n)
                                        if (total > 0L) {
                                            onProgress((copied.toFloat() / total.toFloat()).coerceIn(0f, 1f))
                                        }
                                    }
                                    if (copied == 0L) error("下载响应为空")
                                }
                            }
                            onProgress(1f)
                            return@retryNetwork outFile
                        }
                    }
                    error("下载未完成")
                } catch (e: Exception) {
                    outFile.delete()
                    throw e
                }
            }
        }.onFailure { if (it is CancellationException) throw it }
    }

    internal suspend fun <T> retryNetwork(operation: () -> T): T {
        try {
            return operation()
        } catch (first: IOException) {
            if (first is FileNotFoundException) throw first
            if (first is SSLHandshakeException || first is SSLPeerUnverifiedException) throw networkError(first)
            delay(500L)
            try {
                return operation()
            } catch (last: IOException) {
                if (last is FileNotFoundException) throw last
                throw networkError(last)
            }
        }
    }

    internal fun networkError(error: IOException): IOException {
        val hint = when (error) {
            is SocketTimeoutException -> "连接或读取超时，请检查网络或代理设置"
            is SSLHandshakeException, is SSLPeerUnverifiedException -> "安全连接失败，请检查网络或代理设置"
            else -> "网络连接失败，请检查网络或代理设置"
        }
        val detail = error.message.orEmpty().lineSequence().firstOrNull().orEmpty().take(100)
        return IOException(if (detail.isBlank()) hint else "$hint（$detail）", error)
    }

    enum class ApkInstallOutcome {
        SHIZUKU_SILENT_SUCCESS,
        SYSTEM_INSTALLER_LAUNCHED,
        PERMISSION_REQUIRED,
    }

    /**
     * Attempts silent APK installation via Shizuku when [HostShellBridge] is authorized and ready,
     * falling back cleanly to Android's standard package installer otherwise.
     */
    suspend fun installApkSmart(
        context: Context,
        services: ToolboxServiceRegistry,
        apkFile: File,
    ): Result<ApkInstallOutcome> = runCatching {
        withContext(Dispatchers.IO) {
            val pm = context.packageManager
            val flags = PackageManager.GET_SIGNING_CERTIFICATES
            val archive = requireNotNull(pm.getPackageArchiveInfo(apkFile.absolutePath, flags)) {
                "无法读取更新 APK 或验证其签名，请重新下载"
            }
            val installed = pm.getPackageInfo(context.packageName, flags)
            installed.apkIdentity().requireValidUpdate(archive.apkIdentity())
        }

        val shell = services.find(HostShellBridge::class.java)
        when {
            shell?.installApk(apkFile)?.isSuccess == true -> ApkInstallOutcome.SHIZUKU_SILENT_SUCCESS
            launchSystemInstaller(context, apkFile) -> ApkInstallOutcome.SYSTEM_INSTALLER_LAUNCHED
            else -> ApkInstallOutcome.PERMISSION_REQUIRED
        }
    }.onFailure { if (it is CancellationException) throw it }

    private fun launchSystemInstaller(context: Context, apkFile: File): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !context.packageManager.canRequestPackageInstalls()
        ) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(permIntent)
            return false
        }

        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return true
    }

}
