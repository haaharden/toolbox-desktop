// Deterministic, UUID-free bidirectional codec between Toolbox's clean semantic HTML
// and BlockNote's block tree. Preserves 100% compatibility with legacy notes,
// knowledge.js (wikilinks/tags), model.js, Android WebView, and Google Drive sync.
import { isLocalBlobRef, isLocalImageDataUri, isManagedBlobUrl, toBlobUrl, toDataUri } from './blobPool'
import { clean, escapeHtml, inert, urlOf } from './sanitize'
import type { CalloutKind } from './schema'

const VALID_TEXT_COLORS = new Set(['gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'])
const VALID_BG_COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple', 'gray', 'red', 'orange', 'brown'])
const VALID_CALLOUT_KINDS = new Set<CalloutKind>(['note', 'tip', 'warning', 'danger', 'quote'])

export type CodecInlineStyle = {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  code?: boolean
  subscript?: boolean
  superscript?: boolean
  textColor?: string
  backgroundColor?: string
}

export type CodecInlineNode =
  | { type: 'text'; text: string; styles: CodecInlineStyle }
  | { type: 'link'; href: string; content: Array<{ type: 'text'; text: string; styles: CodecInlineStyle }> }
  | { type: 'wikiLink'; props: { noteId: string; title: string } }
  | { type: 'tag'; props: { tag: string } }

export interface CodecTableCell {
  type: 'tableCell'
  content: CodecInlineNode[]
  props: {
    colspan: number
    rowspan: number
    textAlignment: 'left' | 'center' | 'right' | 'justify'
    backgroundColor: string
    textColor: string
  }
}

export interface CodecTableContent {
  type: 'tableContent'
  columnWidths: Array<number | undefined>
  headerRows?: number
  rows: Array<{ cells: CodecTableCell[] }>
}

export interface CodecBlock {
  type: string
  props?: Record<string, unknown>
  content?: CodecInlineNode[] | CodecTableContent | string
  children?: CodecBlock[]
}

function validImageSrc(raw: string | null | undefined): string {
  if (!raw) return ''
  if (isManagedBlobUrl(raw)) return raw
  if (isLocalBlobRef(raw) || isLocalImageDataUri(raw)) return toBlobUrl(raw)
  return ''
}

function parseAlignAttr(raw: string | null | undefined): 'left' | 'center' | 'right' {
  if (raw === 'center' || raw === 'right') return raw
  return 'left'
}

function parseImageWidthPx(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  const px = /^(\d{2,4})px$/.exec(trimmed)
  if (px) {
    const n = Number(px[1])
    if (n >= 60 && n <= 2400) return n
  }
  const pct = /^(100|[2-9]\d)%$/.exec(trimmed)
  if (pct) {
    const p = Number(pct[1])
    if (p < 100) return Math.round((720 * p) / 100)
  }
  return undefined
}

function cloneStyles(styles: CodecInlineStyle): CodecInlineStyle {
  const out: CodecInlineStyle = {}
  if (styles.bold) out.bold = true
  if (styles.italic) out.italic = true
  if (styles.underline) out.underline = true
  if (styles.strike) out.strike = true
  if (styles.code) out.code = true
  if (styles.subscript) out.subscript = true
  if (styles.superscript) out.superscript = true
  if (styles.textColor && styles.textColor !== 'default') out.textColor = styles.textColor
  if (styles.backgroundColor && styles.backgroundColor !== 'default') out.backgroundColor = styles.backgroundColor
  return out
}

function sameStyles(a: CodecInlineStyle, b: CodecInlineStyle): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strike) === Boolean(b.strike) &&
    Boolean(a.code) === Boolean(b.code) &&
    Boolean(a.subscript) === Boolean(b.subscript) &&
    Boolean(a.superscript) === Boolean(b.superscript) &&
    (a.textColor || '') === (b.textColor || '') &&
    (a.backgroundColor || '') === (b.backgroundColor || '')
  )
}

function pushText(out: CodecInlineNode[], text: string, styles: CodecInlineStyle) {
  if (!text) return
  const prev = out[out.length - 1]
  if (prev && prev.type === 'text' && sameStyles(prev.styles, styles)) {
    prev.text += text
  } else {
    out.push({ type: 'text', text, styles: cloneStyles(styles) })
  }
}

function parseStyledTextOnly(
  node: Node,
  styles: CodecInlineStyle,
  out: Array<{ type: 'text'; text: string; styles: CodecInlineStyle }>,
) {
  if (node.nodeType === 3) {
    const val = (node as Text).data
    if (val) {
      const prev = out[out.length - 1]
      if (prev && sameStyles(prev.styles, styles)) prev.text += val
      else out.push({ type: 'text', text: val, styles: cloneStyles(styles) })
    }
    return
  }
  if (node.nodeType !== 1) return
  const el = node as HTMLElement
  const tag = el.localName
  if (tag === 'br') {
    const prev = out[out.length - 1]
    if (prev && sameStyles(prev.styles, styles)) prev.text += '\n'
    else out.push({ type: 'text', text: '\n', styles: cloneStyles(styles) })
    return
  }
  const next = applyTagStyles(el, styles)
  for (const child of el.childNodes) parseStyledTextOnly(child, next, out)
}

function applyTagStyles(el: HTMLElement, base: CodecInlineStyle): CodecInlineStyle {
  const next = cloneStyles(base)
  const tag = el.localName
  if (tag === 'strong' || tag === 'b') next.bold = true
  else if (tag === 'em' || tag === 'i') next.italic = true
  else if (tag === 'u') next.underline = true
  else if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true
  else if (tag === 'code') next.code = true
  else if (tag === 'sub') next.subscript = true
  else if (tag === 'sup') next.superscript = true
  else if (tag === 'mark') {
    const c = el.getAttribute('data-color')
    next.backgroundColor = c && VALID_BG_COLORS.has(c) ? c : 'yellow'
  } else if (tag === 'span') {
    const c = el.getAttribute('data-color')
    if (c && VALID_TEXT_COLORS.has(c)) next.textColor = c
  }
  return next
}

function extractInline(parent: Node, styles: CodecInlineStyle = {}, out: CodecInlineNode[] = []): CodecInlineNode[] {
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      pushText(out, (node as Text).data, styles)
      continue
    }
    if (node.nodeType !== 1) continue
    const el = node as HTMLElement
    const tag = el.localName
    if (tag === 'br') {
      pushText(out, '\n', styles)
      continue
    }
    if (tag === 'a') {
      const noteId = el.getAttribute('data-note-id')
      if (noteId) {
        out.push({
          type: 'wikiLink',
          props: { noteId, title: (el.textContent || '').trim() || noteId },
        })
        continue
      }
      const href = urlOf(el.getAttribute('href'))
      if (href) {
        const linkContent: Array<{ type: 'text'; text: string; styles: CodecInlineStyle }> = []
        for (const child of el.childNodes) parseStyledTextOnly(child, styles, linkContent)
        if (!linkContent.length) linkContent.push({ type: 'text', text: href, styles: cloneStyles(styles) })
        out.push({ type: 'link', href, content: linkContent })
        continue
      }
    }
    if (tag === 'span') {
      const tagAttr = el.getAttribute('data-tag')
      if (tagAttr) {
        out.push({ type: 'tag', props: { tag: tagAttr } })
        continue
      }
    }
    if (tag === 'img') {
      // Bare inline images inside text flow are handled at block level when possible;
      // fallback keeps alt text if nested deeply inside inline formatting.
      const alt = el.getAttribute('alt')
      if (alt) pushText(out, alt, styles)
      continue
    }
    const next = applyTagStyles(el, styles)
    extractInline(el, next, out)
  }
  return out
}

function inlineHasContent(nodes: CodecInlineNode[]): boolean {
  return nodes.some(n => (n.type === 'text' ? n.text.trim().length > 0 : true))
}

function imageBlockFromElement(el: HTMLElement, defaultAlign: 'left' | 'center' = 'center'): CodecBlock | null {
  const isFigure = el.localName === 'figure'
  const img = isFigure ? el.querySelector('img') : el.localName === 'img' ? el : null
  if (!img) return null
  const url = validImageSrc(img.getAttribute('src'))
  if (!url) return null
  const caption = isFigure ? (el.querySelector('figcaption')?.textContent || '').trim() : ''
  const rawAlign = isFigure ? el.getAttribute('data-align') : null
  const align =
    rawAlign === 'left' || rawAlign === 'center' || rawAlign === 'right'
      ? rawAlign
      : rawAlign === 'full'
        ? 'center'
        : defaultAlign
  const previewWidth =
    rawAlign === 'full'
      ? undefined
      : parseImageWidthPx((isFigure ? el.getAttribute('data-width') : null) || img.getAttribute('data-width'))
  const props: Record<string, unknown> = {
    url,
    caption,
    name: img.getAttribute('alt') || '',
    textAlignment: align,
  }
  if (previewWidth) props.previewWidth = previewWidth
  return { type: 'image', props }
}

function parseParagraphWithImages(el: HTMLElement, defaultImgAlign: 'left' | 'center' = 'center'): CodecBlock[] {
  const align = parseAlignAttr(el.getAttribute('data-align'))
  const imgs = Array.from(el.querySelectorAll('img'))
  if (!imgs.length) {
    const content = extractInline(el)
    const props = align !== 'left' ? { textAlignment: align } : undefined
    return [{ type: 'paragraph', ...(props ? { props } : {}), content }]
  }
  // Split paragraph around any embedded <img> so no image is ever dropped.
  const out: CodecBlock[] = []
  let inlineBuf: CodecInlineNode[] = []
  const flushInline = () => {
    if (inlineHasContent(inlineBuf)) {
      const props = align !== 'left' ? { textAlignment: align } : undefined
      out.push({ type: 'paragraph', ...(props ? { props } : {}), content: inlineBuf })
    }
    inlineBuf = []
  }
  const walk = (parent: Node, styles: CodecInlineStyle) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 1 && (child as HTMLElement).localName === 'img') {
        flushInline()
        const imgBlock = imageBlockFromElement(child as HTMLElement, defaultImgAlign)
        if (imgBlock) out.push(imgBlock)
        continue
      }
      if (child.nodeType === 1 && (child as HTMLElement).querySelector('img')) {
        walk(child, applyTagStyles(child as HTMLElement, styles))
        continue
      }
      if (child.nodeType === 3) {
        pushText(inlineBuf, (child as Text).data, styles)
      } else if (child.nodeType === 1) {
        const tmp = document.createDocumentFragment()
        tmp.append(child.cloneNode(true))
        extractInline(tmp, styles, inlineBuf)
      }
    }
  }
  walk(el, {})
  flushInline()
  return out
}

function parseTable(tableEl: HTMLElement): CodecBlock | null {
  const trEls = Array.from(tableEl.querySelectorAll('tr'))
  if (!trEls.length) return null
  const theadRows = tableEl.querySelectorAll('thead tr').length
  let headerRows = theadRows
  if (!headerRows && trEls[0] && Array.from(trEls[0].children).every(c => c.localName === 'th')) {
    headerRows = 1
  }

  let colCount = 0
  const widths: Array<number | undefined> = []
  const rows: Array<{ cells: CodecTableCell[] }> = []

  for (const tr of trEls) {
    const cellEls = Array.from(tr.children).filter(c => c.localName === 'td' || c.localName === 'th') as HTMLElement[]
    if (!cellEls.length) continue
    const cells: CodecTableCell[] = []
    let colIdx = 0
    for (const cell of cellEls) {
      const colspan = Math.max(1, Number(cell.getAttribute('colspan')) || 1)
      const rowspan = Math.max(1, Number(cell.getAttribute('rowspan')) || 1)
      const align = parseAlignAttr(cell.getAttribute('data-align'))
      const colwidth = cell.getAttribute('colwidth')
      if (colwidth) {
        const parsed = colwidth.split(',').map(v => Number(v))
        for (let i = 0; i < colspan; i++) {
          const w = parsed[i]
          if (w && w > 20 && widths[colIdx + i] === undefined) widths[colIdx + i] = w
        }
      }
      // Extract inline content across child paragraphs/nodes inside the cell
      const content: CodecInlineNode[] = []
      const directPs = Array.from(cell.children).filter(c => c.localName === 'p')
      if (directPs.length) {
        directPs.forEach((p, idx) => {
          if (idx > 0) pushText(content, '\n', {})
          extractInline(p, {}, content)
        })
      } else {
        extractInline(cell, {}, content)
      }
      cells.push({
        type: 'tableCell',
        content,
        props: {
          colspan,
          rowspan,
          textAlignment: align,
          backgroundColor: 'default',
          textColor: 'default',
        },
      })
      colIdx += colspan
    }
    if (colIdx > colCount) colCount = colIdx
    rows.push({ cells })
  }
  if (!rows.length) return null
  while (widths.length < colCount) widths.push(undefined)
  return {
    type: 'table',
    content: {
      type: 'tableContent',
      columnWidths: widths,
      ...(headerRows ? { headerRows } : {}),
      rows,
    },
  }
}

function parseList(listEl: HTMLElement): CodecBlock[] {
  const isOrdered = listEl.localName === 'ol'
  const isTask = !isOrdered && listEl.getAttribute('data-type') === 'taskList'
  const startAttr = isOrdered ? Number(listEl.getAttribute('start')) : NaN
  const blocks: CodecBlock[] = []

  let orderIndex = 0
  for (const child of Array.from(listEl.children)) {
    if (child.localName !== 'li') continue
    const li = child as HTMLElement
    const isTaskItem = isTask || li.getAttribute('data-type') === 'taskItem'
    const itemType = isTaskItem ? 'checkListItem' : isOrdered ? 'numberedListItem' : 'bulletListItem'

    const primaryInline: CodecInlineNode[] = []
    const extraChildren: CodecBlock[] = []
    let primaryCaptured = false

    const flushInlineBufToPrimary = (buf: CodecInlineNode[]) => {
      if (!buf.length) return
      if (!primaryCaptured) {
        primaryInline.push(...buf)
        primaryCaptured = true
      } else if (inlineHasContent(buf)) {
        extraChildren.push({ type: 'paragraph', content: buf })
      }
    }

    let looseInline: CodecInlineNode[] = []
    const flushLoose = () => {
      if (looseInline.length) {
        flushInlineBufToPrimary(looseInline)
        looseInline = []
      }
    }

    for (const node of Array.from(li.childNodes)) {
      if (node.nodeType === 3) {
        if ((node.textContent || '').trim() || looseInline.length) {
          pushText(looseInline, (node as Text).data, {})
        }
        continue
      }
      if (node.nodeType !== 1) continue
      const el = node as HTMLElement
      const tag = el.localName
      if (tag === 'ul' || tag === 'ol') {
        flushLoose()
        extraChildren.push(...parseList(el))
      } else if (tag === 'figure' || tag === 'img') {
        flushLoose()
        const imgBlock = imageBlockFromElement(el, 'left')
        if (imgBlock) extraChildren.push(imgBlock)
      } else if (tag === 'p' || tag === 'div') {
        if (tag === 'div' && el.getAttribute('data-callout')) {
          flushLoose()
          extraChildren.push(...parseElementToBlocks(el))
          continue
        }
        const parsed = parseParagraphWithImages(el, 'left')
        if (parsed.length === 1 && parsed[0]!.type === 'paragraph') {
          const pContent = (parsed[0]!.content as CodecInlineNode[]) || []
          if (!primaryCaptured) {
            // Only capture if non-empty; empty leading <p></p> before <figure> should NOT claim primary!
            if (inlineHasContent(pContent)) {
              flushLoose()
              primaryInline.push(...pContent)
              primaryCaptured = true
            }
          } else {
            flushLoose()
            extraChildren.push(parsed[0]!)
          }
        } else {
          flushLoose()
          for (const b of parsed) {
            if (!primaryCaptured && b.type === 'paragraph' && inlineHasContent((b.content as CodecInlineNode[]) || [])) {
              primaryInline.push(...((b.content as CodecInlineNode[]) || []))
              primaryCaptured = true
            } else {
              extraChildren.push(b)
            }
          }
        }
      } else if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'hr'].includes(tag)) {
        flushLoose()
        extraChildren.push(...parseElementToBlocks(el))
      } else {
        // Inline elements directly under <li>
        const tmp = document.createDocumentFragment()
        tmp.append(el.cloneNode(true))
        extractInline(tmp, {}, looseInline)
      }
    }
    flushLoose()

    const hasText = inlineHasContent(primaryInline)

    // Eliminate legacy orphan bullet items that ONLY hold images (e.g. `<li><p></p><figure>...</figure></li>`):
    // attach those images cleanly as nested children of the preceding list item so no empty bullet floats above!
    if (!hasText && extraChildren.length > 0 && extraChildren.every(c => c.type === 'image')) {
      const prev = blocks[blocks.length - 1]
      if (prev) {
        prev.children = [...(prev.children || []), ...extraChildren]
        continue
      }
      // First item in list with only images: return raw image blocks (if nested in parent <li> they become direct children!)
      blocks.push(...extraChildren)
      continue
    }

    const props: Record<string, unknown> = {}
    if (isTaskItem) props.checked = li.getAttribute('data-checked') === 'true'
    if (isOrdered && orderIndex === 0 && Number.isInteger(startAttr) && startAttr !== 1) {
      props.start = startAttr
    }
    orderIndex++

    const itemBlock: CodecBlock = {
      type: itemType,
      ...(Object.keys(props).length ? { props } : {}),
      content: primaryInline,
      ...(extraChildren.length ? { children: extraChildren } : {}),
    }
    blocks.push(itemBlock)
  }

  return blocks
}

function parseElementToBlocks(el: HTMLElement): CodecBlock[] {
  const tag = el.localName
  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(6, Math.max(1, Number(tag[1]) || 1))
    const align = parseAlignAttr(el.getAttribute('data-align'))
    return [
      {
        type: 'heading',
        props: { level, ...(align !== 'left' ? { textAlignment: align } : {}) },
        content: extractInline(el),
      },
    ]
  }
  if (tag === 'p') return parseParagraphWithImages(el, 'center')
  if (tag === 'figure' || tag === 'img') {
    const imgBlock = imageBlockFromElement(el, 'center')
    return imgBlock ? [imgBlock] : []
  }
  if (tag === 'hr') return [{ type: 'divider' }]
  if (tag === 'pre') {
    const codeEl = el.querySelector('code')
    const rawLang =
      el.getAttribute('data-lang') ||
      codeEl?.className?.match(/language-([a-z0-9_+-]+)/i)?.[1] ||
      'text'
    const textContent = (codeEl || el).textContent || ''
    return [
      {
        type: 'codeBlock',
        props: { language: rawLang },
        content: textContent ? [{ type: 'text', text: textContent, styles: {} }] : [],
      },
    ]
  }
  if (tag === 'blockquote') {
    const innerBlocks = parseNodesToBlocks(el.childNodes)
    if (!innerBlocks.length) return [{ type: 'quote', content: [] }]
    const first = innerBlocks[0]!
    if (first.type === 'paragraph') {
      const rest = [...(first.children || []), ...innerBlocks.slice(1)]
      return [
        {
          type: 'quote',
          content: (first.content as CodecInlineNode[]) || [],
          ...(rest.length ? { children: rest } : {}),
        },
      ]
    }
    return [{ type: 'quote', content: [], children: innerBlocks }]
  }
  if (tag === 'div' && el.getAttribute('data-callout')) {
    const rawKind = el.getAttribute('data-callout') as CalloutKind
    const kind: CalloutKind = VALID_CALLOUT_KINDS.has(rawKind) ? rawKind : 'note'
    const title = (el.getAttribute('data-title') || '').trim()
    const innerBlocks = parseNodesToBlocks(el.childNodes)
    if (!innerBlocks.length) {
      return [{ type: 'callout', props: { kind, title }, content: [] }]
    }
    const first = innerBlocks[0]!
    if (first.type === 'paragraph') {
      const rest = [...(first.children || []), ...innerBlocks.slice(1)]
      return [
        {
          type: 'callout',
          props: { kind, title },
          content: (first.content as CodecInlineNode[]) || [],
          ...(rest.length ? { children: rest } : {}),
        },
      ]
    }
    return [{ type: 'callout', props: { kind, title }, content: [], children: innerBlocks }]
  }
  if (tag === 'ul' || tag === 'ol') return parseList(el)
  if (tag === 'table') {
    const tbl = parseTable(el)
    return tbl ? [tbl] : []
  }
  if (tag === 'div') {
    const nested = parseNodesToBlocks(el.childNodes)
    if (nested.length) return nested
    const inline = extractInline(el)
    return inlineHasContent(inline) ? [{ type: 'paragraph', content: inline }] : []
  }
  // Fallback for unexpected inline wrappers at root
  const inline = extractInline(el)
  return inlineHasContent(inline) ? [{ type: 'paragraph', content: inline }] : []
}

function parseNodesToBlocks(nodes: NodeListOf<ChildNode> | ChildNode[]): CodecBlock[] {
  const blocks: CodecBlock[] = []
  let looseInline: CodecInlineNode[] = []
  const flushLoose = () => {
    if (inlineHasContent(looseInline)) {
      blocks.push({ type: 'paragraph', content: looseInline })
    }
    looseInline = []
  }
  for (const node of Array.from(nodes)) {
    if (node.nodeType === 3) {
      if ((node.textContent || '').trim() || looseInline.length) {
        pushText(looseInline, (node as Text).data, {})
      }
      continue
    }
    if (node.nodeType !== 1) continue
    const el = node as HTMLElement
    const tag = el.localName
    if (
      ['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'hr', 'ul', 'ol', 'table', 'figure', 'img'].includes(
        tag,
      )
    ) {
      flushLoose()
      blocks.push(...parseElementToBlocks(el))
    } else {
      const tmp = document.createDocumentFragment()
      tmp.append(el.cloneNode(true))
      extractInline(tmp, {}, looseInline)
    }
  }
  flushLoose()
  return blocks
}

export function htmlToBlocks(rawHtml: string): CodecBlock[] {
  const cleaned = clean(rawHtml || '')
  if (!cleaned.trim()) return [{ type: 'paragraph', content: [] }]
  const frag = inert(cleaned)
  const blocks = parseNodesToBlocks(frag.childNodes)
  return blocks.length ? blocks : [{ type: 'paragraph', content: [] }]
}

// --- Deterministic BlockNote Blocks -> Clean Semantic HTML ---

function serializeTextWithStyles(text: string, styles: CodecInlineStyle | undefined): string {
  if (!text) return ''
  let html = escapeHtml(text).replace(/\n/g, '<br>')
  if (!styles) return html
  if (styles.code) html = `<code>${html}</code>`
  if (styles.subscript) html = `<sub>${html}</sub>`
  if (styles.superscript) html = `<sup>${html}</sup>`
  if (styles.strike) html = `<s>${html}</s>`
  if (styles.underline) html = `<u>${html}</u>`
  if (styles.italic) html = `<em>${html}</em>`
  if (styles.bold) html = `<strong>${html}</strong>`
  if (styles.textColor && styles.textColor !== 'default' && VALID_TEXT_COLORS.has(styles.textColor)) {
    html = `<span data-color="${styles.textColor}">${html}</span>`
  }
  if (styles.backgroundColor && styles.backgroundColor !== 'default' && VALID_BG_COLORS.has(styles.backgroundColor)) {
    const attr = styles.backgroundColor === 'yellow' ? '' : ` data-color="${styles.backgroundColor}"`
    html = `<mark${attr}>${html}</mark>`
  }
  return html
}

function serializeInline(content: unknown): string {
  if (typeof content === 'string') return escapeHtml(content).replace(/\n/g, '<br>')
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const item of content as Array<Record<string, unknown>>) {
    if (!item || typeof item !== 'object') continue
    if (item.type === 'text') {
      out += serializeTextWithStyles(String(item.text || ''), item.styles as CodecInlineStyle | undefined)
    } else if (item.type === 'link') {
      const href = urlOf(item.href)
      const inner = serializeInline(item.content)
      if (href) out += `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inner || escapeHtml(href)}</a>`
      else out += inner
    } else if (item.type === 'wikiLink') {
      const props = (item.props || {}) as Record<string, unknown>
      const noteId = String(props.noteId || '')
      const title = String(props.title || noteId || '未命名笔记')
      if (noteId) out += `<a data-note-id="${escapeHtml(noteId)}" class="te-wikilink">${escapeHtml(title)}</a>`
      else out += escapeHtml(title)
    } else if (item.type === 'tag') {
      const props = (item.props || {}) as Record<string, unknown>
      const tag = String(props.tag || '').trim()
      if (tag) out += `<span data-tag="${escapeHtml(tag)}" class="te-tag">#${escapeHtml(tag)}</span>`
    }
  }
  return out
}

function serializeTable(content: Record<string, unknown>): string {
  const rows = Array.isArray(content.rows) ? (content.rows as Array<{ cells?: unknown[] }>) : []
  if (!rows.length) return ''
  const headerRows = Number(content.headerRows) || 0
  const colWidths = Array.isArray(content.columnWidths) ? (content.columnWidths as Array<number | undefined>) : []

  const renderRow = (row: { cells?: unknown[] }, isHeader: boolean) => {
    const cells = Array.isArray(row.cells) ? row.cells : []
    let colIdx = 0
    const tag = isHeader ? 'th' : 'td'
    const htmlCells = cells.map(rawCell => {
      const isObj = rawCell && typeof rawCell === 'object' && !Array.isArray(rawCell) && (rawCell as Record<string, unknown>).type === 'tableCell'
      const cellObj = isObj ? (rawCell as Record<string, unknown>) : null
      const props = (cellObj?.props || {}) as Record<string, unknown>
      const colspan = Math.max(1, Number(props.colspan) || 1)
      const rowspan = Math.max(1, Number(props.rowspan) || 1)
      const align = String(props.textAlignment || 'left')
      let attrs = ''
      if (colspan > 1) attrs += ` colspan="${colspan}"`
      if (rowspan > 1) attrs += ` rowspan="${rowspan}"`
      const widthsForCell = colWidths.slice(colIdx, colIdx + colspan)
      if (widthsForCell.length && widthsForCell.every(w => typeof w === 'number' && w > 0)) {
        attrs += ` colwidth="${widthsForCell.map(w => Math.round(w!)).join(',')}"`
      }
      if (align === 'center' || align === 'right') attrs += ` data-align="${align}"`
      colIdx += colspan
      const body = serializeInline(cellObj ? cellObj.content : rawCell)
      return `<${tag}${attrs}><p>${body}</p></${tag}>`
    })
    return `<tr>${htmlCells.join('')}</tr>`
  }

  let html = '<table>'
  if (headerRows > 0) {
    html += '<thead>' + rows.slice(0, headerRows).map(r => renderRow(r, true)).join('') + '</thead>'
  }
  const bodyRows = rows.slice(headerRows)
  if (bodyRows.length) {
    html += '<tbody>' + bodyRows.map(r => renderRow(r, false)).join('') + '</tbody>'
  }
  return html + '</table>'
}

function alignAttr(props: Record<string, unknown> | undefined): string {
  const align = String(props?.textAlignment || 'left')
  return align === 'center' || align === 'right' ? ` data-align="${align}"` : ''
}

function serializeBlocksList(blocks: readonly CodecBlock[]): string {
  let out = ''
  let i = 0
  while (i < blocks.length) {
    const block = blocks[i]!
    const type = block.type
    if (type === 'bulletListItem' || type === 'numberedListItem' || type === 'checkListItem' || type === 'toggleListItem') {
      const groupType = type === 'toggleListItem' ? 'bulletListItem' : type
      const group: CodecBlock[] = []
      while (i < blocks.length) {
        const cur = blocks[i]!
        const curKind = cur.type === 'toggleListItem' ? 'bulletListItem' : cur.type
        if (curKind !== groupType) break
        group.push(cur)
        i++
      }
      const isOrdered = groupType === 'numberedListItem'
      const isTask = groupType === 'checkListItem'
      const rawStart = isOrdered ? group[0]?.props?.start : undefined
      const firstStart = typeof rawStart === 'number' && Number.isInteger(rawStart) && rawStart >= 1 ? rawStart : 1
      const listTag = isOrdered ? 'ol' : 'ul'
      const listAttrs = isTask
        ? ' data-type="taskList"'
        : isOrdered && firstStart !== 1
          ? ` start="${firstStart}"`
          : ''
      const itemsHtml = group
        .map(item => {
          const itemAttrs = isTask
            ? ` data-type="taskItem" data-checked="${item.props?.checked === true ? 'true' : 'false'}"`
            : ''
          const inner = serializeInline(item.content)
          const childHtml = item.children?.length ? serializeBlocksList(item.children) : ''
          return `<li${itemAttrs}><p${alignAttr(item.props)}>${inner}</p>${childHtml}</li>`
        })
        .join('')
      out += `<${listTag}${listAttrs}>${itemsHtml}</${listTag}>`
      continue
    }

    i++
    const props = block.props || {}
    const childrenHtml = block.children?.length ? serializeBlocksList(block.children) : ''

    if (type === 'paragraph') {
      const inner = serializeInline(block.content)
      out += `<p${alignAttr(props)}>${inner}</p>${childrenHtml}`
    } else if (type === 'heading') {
      const lv = Math.min(6, Math.max(1, Number(props.level) || 1))
      out += `<h${lv}${alignAttr(props)}>${serializeInline(block.content)}</h${lv}>${childrenHtml}`
    } else if (type === 'quote') {
      out += `<blockquote><p>${serializeInline(block.content)}</p>${childrenHtml}</blockquote>`
    } else if (type === 'callout') {
      const rawKind = String(props.kind || 'tip') as CalloutKind
      const kind = VALID_CALLOUT_KINDS.has(rawKind) ? rawKind : 'tip'
      const title = String(props.title || '').trim().slice(0, 120)
      const attrs = ` data-callout="${kind}"${title ? ` data-title="${escapeHtml(title)}"` : ''}`
      out += `<div${attrs}><p>${serializeInline(block.content)}</p>${childrenHtml}</div>`
    } else if (type === 'codeBlock') {
      const lang = String(props.language || '').trim().toLowerCase()
      const langAttr = lang && lang !== 'text' && lang !== 'plaintext' ? ` data-lang="${escapeHtml(lang)}"` : ''
      const rawText = Array.isArray(block.content)
        ? (block.content as Array<{ text?: string }>).map(x => x.text || '').join('')
        : typeof block.content === 'string'
          ? block.content
          : ''
      out += `<pre${langAttr}><code>${escapeHtml(rawText)}</code></pre>${childrenHtml}`
    } else if (type === 'divider') {
      out += `<hr>${childrenHtml}`
    } else if (type === 'table') {
      if (block.content && typeof block.content === 'object' && !Array.isArray(block.content)) {
        out += serializeTable(block.content as unknown as Record<string, unknown>) + childrenHtml
      }
    } else if (type === 'image') {
      const rawUrl = String(props.url || '')
      const persistedUrl = toDataUri(rawUrl) || (isLocalBlobRef(rawUrl) || isLocalImageDataUri(rawUrl) ? rawUrl : '')
      if (persistedUrl) {
        const align = String(props.textAlignment || 'center')
        const validAlign = align === 'left' || align === 'center' || align === 'right' ? align : 'center'
        const pw = Number(props.previewWidth)
        const widthAttr = Number.isFinite(pw) && pw >= 60 && pw <= 2400 ? ` data-width="${Math.round(pw)}px"` : ''
        const alt = escapeHtml(String(props.name || ''))
        const caption = String(props.caption || '').trim()
        const capHtml = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''
        out += `<figure data-align="${validAlign}"${widthAttr}><img src="${persistedUrl}" alt="${alt}">${capHtml}</figure>${childrenHtml}`
      } else if (childrenHtml) {
        out += childrenHtml
      }
    } else {
      const inner = serializeInline(block.content)
      if (inner) out += `<p>${inner}</p>`
      out += childrenHtml
    }
  }
  return out
}

export function blocksToCleanHtml(blocks: readonly CodecBlock[]): string {
  const html = serializeBlocksList(blocks)
  return clean(html).replace(/(?:<p><\/p>)+$/, '')
}
