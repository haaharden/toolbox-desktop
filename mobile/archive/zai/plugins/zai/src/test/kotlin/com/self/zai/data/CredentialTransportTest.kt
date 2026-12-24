package com.self.zai.data

import com.self.zai.mcp.StreamableHttpMcpClient
import com.self.zai.pi.NativeHttp
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.atomic.AtomicInteger

class CredentialTransportTest {
    @Test
    fun `all credentialed clients reject a public HTTP endpoint`() = runBlocking {
        val url = "http://example.com"
        val modelError = ModelDiscoveryClient.fetchModels(url, "secret").exceptionOrNull()
        assertTrue(modelError?.message.orEmpty().contains("https://"))
        val mcpError = StreamableHttpMcpClient().discoverTools(url, "secret").exceptionOrNull()
        assertTrue(mcpError?.message.orEmpty().contains("https://"))
        val nativeError = CompletableDeferred<String>()
        val native = NativeHttp(this, { _, _, _, _ -> }, { _, _ -> }, {}, { _, msg -> nativeError.complete(msg) })
        native.execute("call", "GET", url, JSONObject().put("X-API-Key", "secret"), null)
        assertTrue(withTimeout(5_000) { nativeError.await() }.contains("https://"))
    }

    @Test
    fun `https and literal loopback addresses accept keys while public HTTP accepts anonymous requests`() {
        val client = OkHttpClient.Builder().protectCredentials().addInterceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200)
                .message("OK").body("".toResponseBody()).build()
        }.build()
        for (url in listOf("https://example.com", "http://127.0.0.1:8080", "http://localhost", "http://[::1]")) {
            val req = Request.Builder().url(url).header("Authorization", "Bearer secret").build()
            client.newCall(req).execute().use { assertEquals(200, it.code) }
        }
        client.newCall(Request.Builder().url("http://example.com").build()).execute().use { assertEquals(200, it.code) }
    }

    @Test
    fun `a redirect from loopback never sends the key to a public HTTP host`() {
        val reachedDestination = AtomicInteger()
        val address = InetAddress.getByName("127.0.0.1")
        val server = HttpServer.create(InetSocketAddress(address, 0), 0)
        val port = server.address.port
        server.createContext("/start") { exchange ->
            exchange.responseHeaders.add("Location", "http://example.com:$port/end")
            exchange.sendResponseHeaders(302, -1)
            exchange.close()
        }
        server.createContext("/end") { exchange ->
            reachedDestination.incrementAndGet()
            exchange.sendResponseHeaders(200, -1)
            exchange.close()
        }
        server.start()
        try {
            val localDns = object : Dns {
                override fun lookup(hostname: String) = listOf(address)
            }
            val client = OkHttpClient.Builder().proxy(Proxy.NO_PROXY).dns(localDns).protectCredentials().build()
            val request = Request.Builder().url("http://127.0.0.1:$port/start").header("x-api-key", "secret").build()
            val error = runCatching { client.newCall(request).execute().close() }.exceptionOrNull()
            assertTrue(error is IOException && error.message.orEmpty().contains("https://"))
            assertEquals(0, reachedDestination.get())
        } finally {
            server.stop(0)
        }
    }
}
