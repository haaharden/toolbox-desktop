package com.self.phonetodo.domain

import com.google.gson.JsonParseException
import com.google.gson.JsonParser
import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.IOException
import java.io.StringReader

/** The kotlinx JSON decoder accepts some unquoted literals, even in unknown fields. */
internal fun validateJsonDocument(text: String) {
    try {
        JsonReader(StringReader(text)).use { reader ->
            reader.strictness = Strictness.STRICT
            require(
                JsonParser.parseReader(reader).isJsonObject &&
                    reader.peek() == JsonToken.END_DOCUMENT
            )
        }
    } catch (error: JsonParseException) {
        throw IllegalArgumentException("Invalid JSON document", error)
    } catch (error: IOException) {
        throw IllegalArgumentException("Invalid JSON document", error)
    }
}
