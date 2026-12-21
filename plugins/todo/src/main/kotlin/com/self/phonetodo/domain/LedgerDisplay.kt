package com.self.phonetodo.domain

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

object LedgerDisplay {
    fun formatDetail(detail: String): String {
        val trimmed = detail.trim()
        if (trimmed.isEmpty()) return ""
        if (!trimmed.startsWith('{')) return trimmed
        val obj = runCatching { Json.parseToJsonElement(trimmed).jsonObject }.getOrNull() ?: return trimmed
        val parts = mutableListOf<String>()
        val content = obj["content"]?.jsonPrimitive?.content?.trim().orEmpty()
        if (content.isNotEmpty()) parts += content
        val globalUnlock = obj["globalUnlock"]?.jsonPrimitive?.booleanOrNull == true
        val duration = obj["durationMinutes"]?.jsonPrimitive?.intOrNull ?: 0
        if (globalUnlock && duration > 0) parts += "全局免打扰 $duration 分钟"
        if (obj["oneOff"]?.jsonPrimitive?.booleanOrNull == true) parts += "一次性兑换"
        return parts.joinToString(" · ")
    }
}
