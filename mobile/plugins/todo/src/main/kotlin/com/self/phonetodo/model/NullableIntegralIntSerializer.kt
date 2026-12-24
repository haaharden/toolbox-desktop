package com.self.phonetodo.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive

/** Match desktop's JSON number and Number.isSafeInteger checks, but emit canonical integers. */
internal abstract class NullableIntegralIntSerializer : KSerializer<Int?> {
    private val wire = Long.serializer().nullable
    final override val descriptor = wire.descriptor

    final override fun deserialize(decoder: Decoder): Int? {
        val value = if (decoder is JsonDecoder) {
            val element = decoder.decodeJsonElement()
            if (element == JsonNull) return null
            val literal = element.jsonPrimitive
            require(!literal.isString && JSON_NUMBER.matches(literal.content))
            val number = literal.doubleOrNull
            require(number != null && number % 1.0 == 0.0)
            number.toLong()
        } else {
            wire.deserialize(decoder) ?: return null
        }
        require(value in -MAX_SAFE_JSON_INTEGER..MAX_SAFE_JSON_INTEGER)
        return normalize(value)
    }

    final override fun serialize(encoder: Encoder, value: Int?) =
        wire.serialize(encoder, value?.let { normalize(it.toLong()).toLong() })

    protected abstract fun normalize(value: Long): Int

    private companion object {
        const val MAX_SAFE_JSON_INTEGER = 9_007_199_254_740_991L
        val JSON_NUMBER = Regex("""-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?""")
    }
}
