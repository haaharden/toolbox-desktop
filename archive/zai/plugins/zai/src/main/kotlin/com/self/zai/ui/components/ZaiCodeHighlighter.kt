package com.self.zai.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight

/**
 * Lightweight, zero-dependency lexical syntax highlighter tuned for Apple Light and Deep Space Dark themes.
 * Supports Kotlin, Java, Swift, Python, JS/TS, Go, Rust, C/C++, Bash/Shell, JSON, YAML, SQL, and Diff.
 */
object ZaiCodeHighlighter {

    private data class Palette(
        val plain: Color,
        val keyword: Color,
        val string: Color,
        val comment: Color,
        val number: Color,
        val type: Color,
        val function: Color,
        val annotation: Color,
        val property: Color,
        val diffAddBg: Color,
        val diffAddFg: Color,
        val diffDelBg: Color,
        val diffDelFg: Color,
        val diffHunkFg: Color,
    )

    private val LightPalette = Palette(
        plain = Color(0xFF1D1D1F),
        keyword = Color(0xFF9B2393),
        string = Color(0xFF1B7F37),
        comment = Color(0xFF7A828E),
        number = Color(0xFF0550AE),
        type = Color(0xFF0A7B83),
        function = Color(0xFF2855A8),
        annotation = Color(0xFF9A5B13),
        property = Color(0xFF0550AE),
        diffAddBg = Color(0x1E248A3D),
        diffAddFg = Color(0xFF1B7F37),
        diffDelBg = Color(0x1ED70015),
        diffDelFg = Color(0xFFC41A16),
        diffHunkFg = Color(0xFF007AFF),
    )

    private val DarkPalette = Palette(
        plain = Color(0xFFE6EDF3),
        keyword = Color(0xFFC792EA),
        string = Color(0xFF8CE99A),
        comment = Color(0xFF7D8590),
        number = Color(0xFF79C0FF),
        type = Color(0xFF64D2FF),
        function = Color(0xFF82AAFF),
        annotation = Color(0xFFFFCB6B),
        property = Color(0xFF79C0FF),
        diffAddBg = Color(0x2A30D158),
        diffAddFg = Color(0xFF6EE7B7),
        diffDelBg = Color(0x2AFF453A),
        diffDelFg = Color(0xFFFF8A80),
        diffHunkFg = Color(0xFF64D2FF),
    )

    private val CommonKeywords = setOf(
        "if", "else", "for", "while", "do", "when", "switch", "case", "default", "break", "continue",
        "return", "try", "catch", "finally", "throw", "throws", "class", "interface", "object",
        "struct", "enum", "sealed", "data", "abstract", "open", "final", "override", "private",
        "protected", "public", "internal", "static", "const", "val", "var", "let", "fun", "function",
        "def", "fn", "func", "async", "await", "suspend", "import", "export", "from", "package",
        "module", "namespace", "using", "new", "this", "super", "self", "true", "false", "null",
        "nil", "none", "None", "True", "False", "undefined", "void", "in", "is", "as", "not", "and",
        "or", "type", "typealias", "implements", "extends", "with", "yield", "lambda", "pass",
        "raise", "except", "elif", "go", "defer", "chan", "select", "range", "make", "mut", "pub",
        "impl", "trait", "match", "ref", "where", "companion", "init", "by", "get", "set",
    )

    private val ShellKeywords = setOf(
        "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until", "case",
        "esac", "function", "return", "exit", "export", "local", "readonly", "unset", "source",
        "echo", "printf", "cd", "ls", "cp", "mv", "rm", "mkdir", "cat", "grep", "sed", "awk",
        "find", "curl", "wget", "git", "adb", "sudo", "chmod", "chown", "docker", "npm", "npx",
        "pnpm", "yarn", "python", "python3", "pip", "node", "java", "gradle", "gradlew", "sh", "bash",
    )

    private val SqlKeywords = setOf(
        "select", "from", "where", "and", "or", "not", "in", "is", "null", "as", "join", "inner",
        "left", "right", "outer", "full", "on", "group", "by", "order", "asc", "desc", "limit",
        "offset", "having", "distinct", "insert", "into", "values", "update", "set", "delete",
        "create", "alter", "drop", "table", "index", "view", "primary", "key", "foreign",
        "references", "constraint", "default", "unique", "check", "union", "all", "case", "when",
        "then", "else", "end", "count", "sum", "avg", "min", "max", "like", "between", "exists",
    )

    fun highlight(code: String, language: String, isDark: Boolean): AnnotatedString {
        if (code.isEmpty()) return AnnotatedString("")
        val palette = if (isDark) DarkPalette else LightPalette
        val lang = language.trim().lowercase()

        // Guard against pathological huge blobs so mobile scrolling stays 120fps
        if (code.length > 16_000) {
            return AnnotatedString(code, SpanStyle(color = palette.plain))
        }

        return when (lang) {
            "diff", "patch" -> highlightDiff(code, palette)
            "json", "jsonc", "json5" -> highlightJson(code, palette)
            "yaml", "yml", "toml", "ini", "properties" -> highlightYaml(code, palette)
            "bash", "sh", "zsh", "shell", "powershell", "pwsh", "ps1", "cmd" -> highlightShell(code, palette)
            "sql", "sqlite", "postgres", "postgresql", "mysql" -> highlightSql(code, palette)
            "text", "txt", "plain", "plaintext" -> AnnotatedString(code, SpanStyle(color = palette.plain))
            else -> highlightGeneric(code, lang, palette)
        }
    }

    private fun highlightDiff(code: String, p: Palette): AnnotatedString = buildAnnotatedString {
        val lines = code.split('\n')
        lines.forEachIndexed { idx, line ->
            val style = when {
                line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ") ->
                    SpanStyle(color = p.comment, fontWeight = FontWeight.Medium)
                line.startsWith("@@") ->
                    SpanStyle(color = p.diffHunkFg, fontWeight = FontWeight.Medium)
                line.startsWith("+") ->
                    SpanStyle(color = p.diffAddFg, background = p.diffAddBg)
                line.startsWith("-") ->
                    SpanStyle(color = p.diffDelFg, background = p.diffDelBg)
                else -> SpanStyle(color = p.plain)
            }
            pushStyle(style)
            append(line)
            pop()
            if (idx < lines.lastIndex) append('\n')
        }
    }

    private fun highlightJson(code: String, p: Palette): AnnotatedString = buildAnnotatedString {
        pushStyle(SpanStyle(color = p.plain))
        var i = 0
        val n = code.length
        while (i < n) {
            val ch = code[i]
            when {
                ch == '/' && i + 1 < n && code[i + 1] == '/' -> {
                    val end = code.indexOf('\n', i).let { if (it < 0) n else it }
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '"' -> {
                    val end = scanQuoted(code, i, '"')
                    var look = end
                    while (look < n && (code[look] == ' ' || code[look] == '\t')) look++
                    val isKey = look < n && code[look] == ':'
                    pushStyle(SpanStyle(color = if (isKey) p.property else p.string))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isDigit() || (ch == '-' && i + 1 < n && code[i + 1].isDigit()) -> {
                    val end = scanNumber(code, i)
                    pushStyle(SpanStyle(color = p.number))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isLetter() -> {
                    val end = scanIdent(code, i)
                    val word = code.substring(i, end)
                    if (word == "true" || word == "false" || word == "null") {
                        pushStyle(SpanStyle(color = p.keyword, fontWeight = FontWeight.Medium))
                        append(word)
                        pop()
                    } else {
                        append(word)
                    }
                    i = end
                }
                else -> {
                    append(ch)
                    i++
                }
            }
        }
        pop()
    }

    private fun highlightYaml(code: String, p: Palette): AnnotatedString = buildAnnotatedString {
        val lines = code.split('\n')
        lines.forEachIndexed { idx, line ->
            val trimmed = line.trimStart()
            when {
                trimmed.startsWith("#") -> {
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(line)
                    pop()
                }
                else -> {
                    val colon = line.indexOf(':')
                    val eq = line.indexOf('=')
                    val sep = when {
                        colon > 0 && (eq < 0 || colon < eq) && !trimmed.startsWith("-") -> colon
                        eq > 0 -> eq
                        else -> -1
                    }
                    if (sep > 0) {
                        val keyPart = line.substring(0, sep)
                        val rest = line.substring(sep)
                        pushStyle(SpanStyle(color = p.property, fontWeight = FontWeight.Medium))
                        append(keyPart)
                        pop()
                        appendYamlValue(rest, p)
                    } else {
                        appendYamlValue(line, p)
                    }
                }
            }
            if (idx < lines.lastIndex) append('\n')
        }
    }

    private fun AnnotatedString.Builder.appendYamlValue(segment: String, p: Palette) {
        val commentIdx = segment.indexOf(" #")
        val valuePart = if (commentIdx >= 0) segment.substring(0, commentIdx) else segment
        val commentPart = if (commentIdx >= 0) segment.substring(commentIdx) else ""
        val trimmedVal = valuePart.trimStart(':', '=', ' ', '\t')
        val prefixLen = valuePart.length - trimmedVal.length
        pushStyle(SpanStyle(color = p.plain))
        append(valuePart.substring(0, prefixLen))
        pop()
        val valColor = when {
            trimmedVal.startsWith("\"") || trimmedVal.startsWith("'") -> p.string
            trimmedVal == "true" || trimmedVal == "false" || trimmedVal == "null" -> p.keyword
            trimmedVal.isNotEmpty() && (trimmedVal[0].isDigit() || (trimmedVal[0] == '-' && trimmedVal.length > 1 && trimmedVal[1].isDigit())) -> p.number
            else -> p.plain
        }
        pushStyle(SpanStyle(color = valColor))
        append(trimmedVal)
        pop()
        if (commentPart.isNotEmpty()) {
            pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
            append(commentPart)
            pop()
        }
    }

    private fun highlightShell(code: String, p: Palette): AnnotatedString = buildAnnotatedString {
        pushStyle(SpanStyle(color = p.plain))
        var i = 0
        val n = code.length
        while (i < n) {
            val ch = code[i]
            when {
                ch == '#' && (i == 0 || code[i - 1].isWhitespace()) -> {
                    val end = code.indexOf('\n', i).let { if (it < 0) n else it }
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '"' || ch == '\'' -> {
                    val end = scanQuoted(code, i, ch)
                    pushStyle(SpanStyle(color = p.string))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '$' -> {
                    var end = i + 1
                    if (end < n && code[end] == '{') {
                        val close = code.indexOf('}', end + 1)
                        end = if (close > 0) close + 1 else scanIdent(code, end)
                    } else {
                        end = scanIdent(code, end)
                    }
                    pushStyle(SpanStyle(color = p.property))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '-' && i + 1 < n && (code[i + 1] == '-' || code[i + 1].isLetter()) && (i == 0 || code[i - 1].isWhitespace()) -> {
                    var end = i + 1
                    while (end < n && (code[end].isLetterOrDigit() || code[end] == '-' || code[end] == '_')) end++
                    pushStyle(SpanStyle(color = p.annotation))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isLetter() || ch == '_' -> {
                    val end = scanIdent(code, i)
                    val word = code.substring(i, end)
                    if (word in ShellKeywords) {
                        pushStyle(SpanStyle(color = p.keyword, fontWeight = FontWeight.Medium))
                        append(word)
                        pop()
                    } else {
                        append(word)
                    }
                    i = end
                }
                ch.isDigit() -> {
                    val end = scanNumber(code, i)
                    pushStyle(SpanStyle(color = p.number))
                    append(code, i, end)
                    pop()
                    i = end
                }
                else -> {
                    append(ch)
                    i++
                }
            }
        }
        pop()
    }

    private fun highlightSql(code: String, p: Palette): AnnotatedString = buildAnnotatedString {
        pushStyle(SpanStyle(color = p.plain))
        var i = 0
        val n = code.length
        while (i < n) {
            val ch = code[i]
            when {
                ch == '-' && i + 1 < n && code[i + 1] == '-' -> {
                    val end = code.indexOf('\n', i).let { if (it < 0) n else it }
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '\'' || ch == '"' -> {
                    val end = scanQuoted(code, i, ch)
                    pushStyle(SpanStyle(color = p.string))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isDigit() -> {
                    val end = scanNumber(code, i)
                    pushStyle(SpanStyle(color = p.number))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isLetter() || ch == '_' -> {
                    val end = scanIdent(code, i)
                    val word = code.substring(i, end)
                    if (word.lowercase() in SqlKeywords) {
                        pushStyle(SpanStyle(color = p.keyword, fontWeight = FontWeight.Medium))
                        append(word)
                        pop()
                    } else {
                        append(word)
                    }
                    i = end
                }
                else -> {
                    append(ch)
                    i++
                }
            }
        }
        pop()
    }

    private fun highlightGeneric(code: String, lang: String, p: Palette): AnnotatedString = buildAnnotatedString {
        val hashComment = lang in setOf("python", "py", "ruby", "rb", "perl", "r", "makefile", "dockerfile")
        pushStyle(SpanStyle(color = p.plain))
        var i = 0
        val n = code.length
        while (i < n) {
            val ch = code[i]
            when {
                ch == '/' && i + 1 < n && code[i + 1] == '/' -> {
                    val end = code.indexOf('\n', i).let { if (it < 0) n else it }
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '/' && i + 1 < n && code[i + 1] == '*' -> {
                    val close = code.indexOf("*/", i + 2)
                    val end = if (close >= 0) close + 2 else n
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(code, i, end)
                    pop()
                    i = end
                }
                hashComment && ch == '#' -> {
                    val end = code.indexOf('\n', i).let { if (it < 0) n else it }
                    pushStyle(SpanStyle(color = p.comment, fontStyle = FontStyle.Italic))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '"' || ch == '\'' || ch == '`' -> {
                    val end = scanQuoted(code, i, ch)
                    pushStyle(SpanStyle(color = p.string))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch == '@' && i + 1 < n && code[i + 1].isLetter() -> {
                    val end = scanIdent(code, i + 1)
                    pushStyle(SpanStyle(color = p.annotation))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isDigit() -> {
                    val end = scanNumber(code, i)
                    pushStyle(SpanStyle(color = p.number))
                    append(code, i, end)
                    pop()
                    i = end
                }
                ch.isLetter() || ch == '_' -> {
                    val end = scanIdent(code, i)
                    val word = code.substring(i, end)
                    val nextNonSpace = run {
                        var k = end
                        while (k < n && code[k] == ' ') k++
                        if (k < n) code[k] else '\u0000'
                    }
                    when {
                        word in CommonKeywords -> {
                            pushStyle(SpanStyle(color = p.keyword, fontWeight = FontWeight.Medium))
                            append(word)
                            pop()
                        }
                        word[0].isUpperCase() && word.any { it.isLowerCase() } -> {
                            pushStyle(SpanStyle(color = p.type))
                            append(word)
                            pop()
                        }
                        nextNonSpace == '(' -> {
                            pushStyle(SpanStyle(color = p.function))
                            append(word)
                            pop()
                        }
                        else -> append(word)
                    }
                    i = end
                }
                else -> {
                    append(ch)
                    i++
                }
            }
        }
        pop()
    }

    private fun scanQuoted(code: String, start: Int, quote: Char): Int {
        val n = code.length
        // Triple quotes (""" or ''')
        if ((quote == '"' || quote == '\'') && start + 2 < n && code[start + 1] == quote && code[start + 2] == quote) {
            val marker = "$quote$quote$quote"
            val close = code.indexOf(marker, start + 3)
            return if (close >= 0) close + 3 else n
        }
        var i = start + 1
        while (i < n) {
            val c = code[i]
            if (c == '\\' && i + 1 < n) {
                i += 2
                continue
            }
            if (c == quote) return i + 1
            if (c == '\n' && quote != '`') return i
            i++
        }
        return n
    }

    private fun scanNumber(code: String, start: Int): Int {
        var i = start
        val n = code.length
        if (i < n && code[i] == '-') i++
        while (i < n && (code[i].isLetterOrDigit() || code[i] == '.' || code[i] == '_')) i++
        return i
    }

    private fun scanIdent(code: String, start: Int): Int {
        var i = start
        val n = code.length
        while (i < n && (code[i].isLetterOrDigit() || code[i] == '_')) i++
        return i
    }
}
