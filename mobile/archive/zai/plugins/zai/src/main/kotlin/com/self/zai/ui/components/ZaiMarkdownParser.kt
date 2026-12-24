package com.self.zai.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.sp

enum class TableAlign {
    LEFT,
    CENTER,
    RIGHT,
}

enum class CalloutKind(val defaultTitle: String) {
    NOTE("备注"),
    TIP("提示"),
    IMPORTANT("重要"),
    WARNING("注意"),
    CAUTION("警告"),
}

sealed interface MdBlock {
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Paragraph(val text: String) : MdBlock
    data class BulletItem(val text: String, val indent: Int = 0) : MdBlock
    data class OrderedItem(val number: String, val text: String, val indent: Int = 0) : MdBlock
    data class TaskItem(val text: String, val checked: Boolean, val indent: Int = 0) : MdBlock
    data class Quote(val text: String) : MdBlock
    data class Callout(val kind: CalloutKind, val title: String, val body: String) : MdBlock
    data class Table(
        val headers: List<String>,
        val alignments: List<TableAlign>,
        val rows: List<List<String>>,
    ) : MdBlock
    data class CodeBlock(val language: String, val code: String, val isClosed: Boolean = true) : MdBlock
    data object HorizontalRule : MdBlock
}

sealed interface MdInline {
    data class Text(val value: String) : MdInline
    data class Bold(val value: String) : MdInline
    data class Italic(val value: String) : MdInline
    data class BoldItalic(val value: String) : MdInline
    data class Code(val value: String) : MdInline
    data class Strike(val value: String) : MdInline
    data class Link(val label: String, val url: String) : MdInline
}

/**
 * Streaming-safe, zero-dependency GFM Markdown parser built for mobile LLM & Agent output.
 * Supports headings (H1-H6), paragraphs, GFM tables, checklists, nested lists, GitHub callouts,
 * full-height blockquotes, fenced code blocks (tolerant of unclosed streaming fences), and recursive inlines.
 */
object ZaiMarkdownParser {

    private val headingRegex = Regex("^(#{1,6})\\s+(.+)$")
    private val taskRegex = Regex("^(\\s*)[-*+•]\\s+\\[([ xX])]\\s+(.*)$")
    private val bulletRegex = Regex("^(\\s*)[-*+•]\\s+(.+)$")
    private val orderedRegex = Regex("^(\\s*)(\\d+)[.)]\\s+(.+)$")
    private val hrRegex = Regex("^([-*_])(\\s*\\1){2,}$")
    private val calloutHeaderRegex = Regex("^\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)]\\s*(.*)$", RegexOption.IGNORE_CASE)
    private val tableSeparatorCellRegex = Regex("^:?-{2,}:?$")

    fun parseBlocks(markdown: String): List<MdBlock> {
        if (markdown.isEmpty()) return emptyList()
        val lines = markdown.replace("\r\n", "\n").replace('\r', '\n').split('\n')
        val blocks = mutableListOf<MdBlock>()
        val paragraphLines = mutableListOf<String>()

        fun flushParagraph() {
            if (paragraphLines.isNotEmpty()) {
                blocks += MdBlock.Paragraph(paragraphLines.joinToString("\n"))
                paragraphLines.clear()
            }
        }

        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val trimmed = line.trim()

            // 1. Fenced code block (``` or ~~~) — tolerates unclosed fence during live streaming
            val fenceMarker = when {
                trimmed.startsWith("```") -> "```"
                trimmed.startsWith("~~~") -> "~~~"
                else -> null
            }
            if (fenceMarker != null) {
                flushParagraph()
                val lang = trimmed.removePrefix(fenceMarker).trim()
                val codeLines = mutableListOf<String>()
                var closed = false
                i++
                while (i < lines.size) {
                    if (lines[i].trim().startsWith(fenceMarker)) {
                        closed = true
                        i++
                        break
                    }
                    codeLines += lines[i]
                    i++
                }
                blocks += MdBlock.CodeBlock(language = lang, code = codeLines.joinToString("\n"), isClosed = closed)
                continue
            }

            // 2. Blank line
            if (trimmed.isEmpty()) {
                flushParagraph()
                i++
                continue
            }

            // 3. Horizontal rule
            if (hrRegex.matches(trimmed)) {
                flushParagraph()
                blocks += MdBlock.HorizontalRule
                i++
                continue
            }

            // 4. Headings (# .. ######)
            headingRegex.matchEntire(trimmed)?.let { m ->
                flushParagraph()
                val level = m.groupValues[1].length
                val title = m.groupValues[2].trimEnd('#').trim()
                blocks += MdBlock.Heading(level = level, text = title)
                i++
                continue
            }

            // 5. GFM Pipe Table (header row + separator row + 0..N body rows)
            if (i + 1 < lines.size && isTableHeaderAndSeparator(lines[i], lines[i + 1])) {
                flushParagraph()
                val headers = splitTableRow(lines[i])
                val alignments = parseTableAlignments(lines[i + 1], headers.size)
                val rows = mutableListOf<List<String>>()
                i += 2
                while (i < lines.size) {
                    val rowLine = lines[i].trim()
                    if (rowLine.isEmpty() || !rowLine.contains('|')) break
                    // Stop if another block starts
                    if (rowLine.startsWith("```") || rowLine.startsWith("~~~") || headingRegex.matches(rowLine)) break
                    val cells = splitTableRow(lines[i])
                    if (cells.isEmpty()) break
                    val normalized = List(headers.size) { col -> cells.getOrElse(col) { "" } }
                    rows += normalized
                    i++
                }
                blocks += MdBlock.Table(headers = headers, alignments = alignments, rows = rows)
                continue
            }

            // 6. Blockquote / GitHub Callout (> [!NOTE] ...)
            if (trimmed.startsWith(">")) {
                flushParagraph()
                val quoteLines = mutableListOf<String>()
                while (i < lines.size && lines[i].trim().startsWith(">")) {
                    quoteLines += lines[i].trim().removePrefix(">").trimStart()
                    i++
                }
                val firstLine = quoteLines.firstOrNull().orEmpty()
                val calloutMatch = calloutHeaderRegex.matchEntire(firstLine)
                if (calloutMatch != null) {
                    val kind = runCatching {
                        CalloutKind.valueOf(calloutMatch.groupValues[1].uppercase())
                    }.getOrDefault(CalloutKind.NOTE)
                    val customTitle = calloutMatch.groupValues[2].trim().ifEmpty { kind.defaultTitle }
                    val body = quoteLines.drop(1).joinToString("\n").trim()
                    blocks += MdBlock.Callout(kind = kind, title = customTitle, body = body)
                } else {
                    blocks += MdBlock.Quote(quoteLines.joinToString("\n"))
                }
                continue
            }

            // 7. GFM Task list item (- [ ] / - [x])
            taskRegex.matchEntire(line)?.let { m ->
                flushParagraph()
                val indent = (m.groupValues[1].length / 2).coerceIn(0, 3)
                val checked = m.groupValues[2].equals("x", ignoreCase = true)
                blocks += MdBlock.TaskItem(text = m.groupValues[3], checked = checked, indent = indent)
                i++
                continue
            }

            // 8. Bullet list item
            bulletRegex.matchEntire(line)?.let { m ->
                flushParagraph()
                val indent = (m.groupValues[1].length / 2).coerceIn(0, 3)
                blocks += MdBlock.BulletItem(text = m.groupValues[2], indent = indent)
                i++
                continue
            }

            // 9. Ordered list item
            orderedRegex.matchEntire(line)?.let { m ->
                flushParagraph()
                val indent = (m.groupValues[1].length / 2).coerceIn(0, 3)
                blocks += MdBlock.OrderedItem(
                    number = m.groupValues[2],
                    text = m.groupValues[3],
                    indent = indent,
                )
                i++
                continue
            }

            paragraphLines += line
            i++
        }

        flushParagraph()
        return blocks
    }

    private fun isTableHeaderAndSeparator(headerLine: String, separatorLine: String): Boolean {
        val h = headerLine.trim()
        val s = separatorLine.trim()
        if (!h.contains('|') || !s.contains('|')) return false
        val headerCells = splitTableRow(h)
        val sepCells = splitTableRow(s)
        if (headerCells.size < 2 || sepCells.size != headerCells.size) return false
        return sepCells.all { tableSeparatorCellRegex.matches(it.trim()) }
    }

    private fun splitTableRow(rawLine: String): List<String> {
        var s = rawLine.trim()
        if (s.startsWith("|")) s = s.substring(1)
        if (s.endsWith("|") && !s.endsWith("\\|")) s = s.dropLast(1)
        val cells = mutableListOf<String>()
        val cur = StringBuilder()
        var idx = 0
        while (idx < s.length) {
            if (s[idx] == '\\' && idx + 1 < s.length && s[idx + 1] == '|') {
                cur.append('|')
                idx += 2
            } else if (s[idx] == '|') {
                cells += cur.toString().trim()
                cur.setLength(0)
                idx++
            } else {
                cur.append(s[idx])
                idx++
            }
        }
        cells += cur.toString().trim()
        return cells
    }

    private fun parseTableAlignments(separatorLine: String, colCount: Int): List<TableAlign> {
        val cells = splitTableRow(separatorLine)
        return List(colCount) { idx ->
            val cell = cells.getOrElse(idx) { "---" }.trim()
            val left = cell.startsWith(":")
            val right = cell.endsWith(":")
            when {
                left && right -> TableAlign.CENTER
                right -> TableAlign.RIGHT
                else -> TableAlign.LEFT
            }
        }
    }

    /**
     * Flat inline token scanner (preserved for backward compatibility and quick assertions).
     */
    fun parseInlines(text: String): List<MdInline> {
        if (text.isEmpty()) return emptyList()
        val result = mutableListOf<MdInline>()
        val plain = StringBuilder()
        val len = text.length
        var i = 0

        fun flushPlain() {
            if (plain.isNotEmpty()) {
                result += MdInline.Text(plain.toString())
                plain.setLength(0)
            }
        }

        while (i < len) {
            val ch = text[i]

            // Escaped markdown punctuation
            if (ch == '\\' && i + 1 < len && text[i + 1] in "*_`~[]()\\") {
                plain.append(text[i + 1])
                i += 2
                continue
            }

            // Inline code `...`
            if (ch == '`') {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    flushPlain()
                    result += MdInline.Code(text.substring(i + 1, end))
                    i = end + 1
                    continue
                }
            }

            // Link [label](url)
            if (ch == '[') {
                val parsed = matchLink(text, i)
                if (parsed != null) {
                    flushPlain()
                    result += MdInline.Link(label = parsed.label, url = parsed.url)
                    i = parsed.nextIndex
                    continue
                }
            }

            // Bold + Italic ***...***
            if (ch == '*' && i + 2 < len && text[i + 1] == '*' && text[i + 2] == '*') {
                val end = text.indexOf("***", i + 3)
                if (end > i + 3) {
                    flushPlain()
                    result += MdInline.BoldItalic(text.substring(i + 3, end))
                    i = end + 3
                    continue
                }
            }

            // Bold **...** or __...__
            if ((ch == '*' || ch == '_') && i + 1 < len && text[i + 1] == ch) {
                val marker = if (ch == '*') "**" else "__"
                val end = text.indexOf(marker, i + 2)
                if (end > i + 2 && !text[i + 2].isWhitespace()) {
                    flushPlain()
                    result += MdInline.Bold(text.substring(i + 2, end))
                    i = end + 2
                    continue
                }
            }

            // Strikethrough ~~...~~
            if (ch == '~' && i + 1 < len && text[i + 1] == '~') {
                val end = text.indexOf("~~", i + 2)
                if (end > i + 2) {
                    flushPlain()
                    result += MdInline.Strike(text.substring(i + 2, end))
                    i = end + 2
                    continue
                }
            }

            // Italic *...* (avoid breaking math like "2 * 3 * 4")
            if (ch == '*' && i + 1 < len && !text[i + 1].isWhitespace() && text[i + 1] != '*') {
                val end = text.indexOf('*', i + 1)
                if (end > i + 1 && !text[end - 1].isWhitespace()) {
                    flushPlain()
                    result += MdInline.Italic(text.substring(i + 1, end))
                    i = end + 1
                    continue
                }
            }

            plain.append(ch)
            i++
        }

        flushPlain()
        return result
    }

    /**
     * Recursive inline AnnotatedString builder supporting nested formatting
     * (e.g. `**bold with `code`**`, `**[bold link](url)**`, `*italic **bold***`).
     */
    fun buildInlineAnnotatedString(
        text: String,
        inlineCodeBg: Color,
        inlineCodeFg: Color,
        linkColor: Color,
    ): AnnotatedString = buildAnnotatedString {
        appendRecursiveInlines(
            text = text,
            inlineCodeBg = inlineCodeBg,
            inlineCodeFg = inlineCodeFg,
            linkColor = linkColor,
            depth = 0,
        )
    }

    private fun AnnotatedString.Builder.appendRecursiveInlines(
        text: String,
        inlineCodeBg: Color,
        inlineCodeFg: Color,
        linkColor: Color,
        depth: Int,
    ) {
        if (text.isEmpty()) return
        if (depth >= 4) {
            append(text)
            return
        }
        val len = text.length
        var i = 0
        while (i < len) {
            val ch = text[i]

            // Escaped markdown characters
            if (ch == '\\' && i + 1 < len && text[i + 1] in "*_`~[]()\\") {
                append(text[i + 1])
                i += 2
                continue
            }

            // Inline code `...` (no recursive styling inside code)
            if (ch == '`') {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    pushStyle(
                        SpanStyle(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.5.sp,
                            color = inlineCodeFg,
                            background = inlineCodeBg,
                        ),
                    )
                    append("\u2009${text.substring(i + 1, end)}\u2009")
                    pop()
                    i = end + 1
                    continue
                }
            }

            // Link [label](url) — recursively styles label (e.g. [**bold**](url) or [`code`](url))
            if (ch == '[') {
                val parsed = matchLink(text, i)
                if (parsed != null) {
                    pushLink(
                        LinkAnnotation.Url(
                            url = parsed.url,
                            styles = TextLinkStyles(
                                style = SpanStyle(
                                    color = linkColor,
                                    fontWeight = FontWeight.Medium,
                                ),
                            ),
                        ),
                    )
                    appendRecursiveInlines(parsed.label, inlineCodeBg, inlineCodeFg, linkColor, depth + 1)
                    pop()
                    i = parsed.nextIndex
                    continue
                }
            }

            // Bold + Italic ***...***
            if (ch == '*' && i + 2 < len && text[i + 1] == '*' && text[i + 2] == '*') {
                val end = text.indexOf("***", i + 3)
                if (end > i + 3) {
                    pushStyle(SpanStyle(fontWeight = FontWeight.SemiBold, fontStyle = FontStyle.Italic))
                    appendRecursiveInlines(text.substring(i + 3, end), inlineCodeBg, inlineCodeFg, linkColor, depth + 1)
                    pop()
                    i = end + 3
                    continue
                }
            }

            // Bold **...** or __...__
            if ((ch == '*' || ch == '_') && i + 1 < len && text[i + 1] == ch) {
                val marker = if (ch == '*') "**" else "__"
                val end = text.indexOf(marker, i + 2)
                if (end > i + 2 && !text[i + 2].isWhitespace()) {
                    pushStyle(SpanStyle(fontWeight = FontWeight.SemiBold))
                    appendRecursiveInlines(text.substring(i + 2, end), inlineCodeBg, inlineCodeFg, linkColor, depth + 1)
                    pop()
                    i = end + 2
                    continue
                }
            }

            // Strikethrough ~~...~~
            if (ch == '~' && i + 1 < len && text[i + 1] == '~') {
                val end = text.indexOf("~~", i + 2)
                if (end > i + 2) {
                    pushStyle(SpanStyle(textDecoration = TextDecoration.LineThrough))
                    appendRecursiveInlines(text.substring(i + 2, end), inlineCodeBg, inlineCodeFg, linkColor, depth + 1)
                    pop()
                    i = end + 2
                    continue
                }
            }

            // Italic *...* (avoid breaking math like "2 * 3 * 4")
            if (ch == '*' && i + 1 < len && !text[i + 1].isWhitespace() && text[i + 1] != '*') {
                val end = text.indexOf('*', i + 1)
                if (end > i + 1 && !text[end - 1].isWhitespace()) {
                    pushStyle(SpanStyle(fontStyle = FontStyle.Italic))
                    appendRecursiveInlines(text.substring(i + 1, end), inlineCodeBg, inlineCodeFg, linkColor, depth + 1)
                    pop()
                    i = end + 1
                    continue
                }
            }

            append(ch)
            i++
        }
    }

    private data class ParsedLink(val label: String, val url: String, val nextIndex: Int)

    private fun matchLink(text: String, start: Int): ParsedLink? {
        val len = text.length
        var depth = 0
        var closeBracket = -1
        var idx = start
        while (idx < len) {
            when (text[idx]) {
                '[' -> depth++
                ']' -> {
                    depth--
                    if (depth == 0) {
                        closeBracket = idx
                        break
                    }
                }
            }
            idx++
        }
        if (closeBracket <= start + 1 || closeBracket + 1 >= len || text[closeBracket + 1] != '(') return null
        val closeParen = text.indexOf(')', closeBracket + 2)
        if (closeParen <= closeBracket + 2) return null
        val label = text.substring(start + 1, closeBracket)
        val url = text.substring(closeBracket + 2, closeParen).trim()
        if (!url.startsWith("http://") && !url.startsWith("https://") && !url.startsWith("mailto:")) return null
        return ParsedLink(label = label, url = url, nextIndex = closeParen + 1)
    }
}
