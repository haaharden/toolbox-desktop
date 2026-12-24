package com.self.zai.data

import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response
import java.io.IOException

/** Check the initial URL before DNS, and every redirect before OkHttp writes its headers. */
internal fun OkHttpClient.Builder.protectCredentials(): OkHttpClient.Builder =
    addInterceptor(CredentialTransport).addNetworkInterceptor(CredentialTransport)

private object CredentialTransport : Interceptor {
    private val loopbackHosts = setOf("localhost", "127.0.0.1", "::1")
    private val credentialHeaders = listOf("Authorization", "x-api-key", "x-goog-api-key")

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        if (!request.url.isHttps && request.url.host !in loopbackHosts &&
            credentialHeaders.any { name -> request.headers.values(name).any { it.isNotBlank() } }
        ) {
            throw IOException("API 密钥或访问令牌必须通过 https:// 发送。仅本机回环地址允许使用 http://。")
        }
        return chain.proceed(request)
    }
}
