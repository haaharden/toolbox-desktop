import { isLocalBlobRef, isLocalImageDataUri, toDataUri } from './blobPool'

const tags = new Set(
  'p div br hr h1 h2 h3 h4 h5 h6 strong em u s sub sup mark blockquote pre code ul ol li table caption thead tbody tfoot tr th td figure figcaption img a span'.split(' '),
)
const aliases = new Map<string, string>([
  ['b', 'strong'],
  ['i', 'em'],
  ['strike', 's'],
  ['del', 's'],
  ['article', 'div'],
  ['section', 'div'],
])
const skip = new Set(
  'form input script style iframe object embed noscript svg math template head link meta base audio video canvas textarea title select button'.split(' '),
)
const single = new Set(['br', 'hr', 'img'])
const blocks = new Set('p div h1 h2 h3 h4 h5 h6 hr pre blockquote li ul ol table tr figure figcaption'.split(' '))
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const highlightColors = new Set(['yellow', 'green', 'blue', 'pink', 'purple'])
const textColors = new Set(['gray', 'red', 'orange', 'green', 'blue', 'purple', 'pink'])
const calloutKinds = new Set(['note', 'tip', 'warning', 'danger', 'quote'])
const aligns = new Set(['left', 'center', 'right', 'full'])
const textAligns = new Set(['left', 'center', 'right'])

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => entities[c] || c)
}

export function inert(html: string): DocumentFragment {
  const template = document.createElement('template')
  template.innerHTML = String(html ?? '')
  return template.content
}

export function urlOf(input: unknown): string {
  const raw = String(input || '').trim()
  if (!/^(?:https?:\/\/|mailto:)/i.test(raw)) return ''
  try {
    const url = new URL(raw)
    if (url.username || url.password || !['https:', 'http:', 'mailto:'].includes(url.protocol)) return ''
    return url.href
  } catch {
    return ''
  }
}

export function localImage(src: unknown): boolean {
  return typeof src === 'string' && (isLocalImageDataUri(src) || isLocalBlobRef(src))
}

const verified = new WeakMap<Node, string>()

function safeNoteId(raw: string | null): string {
  if (!raw) return ''
  return /^[A-Za-z0-9_:%.~-]{1,200}$/.test(raw) && !['__proto__', 'prototype', 'constructor'].includes(raw) ? raw : ''
}

function safeTagName(raw: string | null): string {
  if (!raw) return ''
  return /^[\p{L}\p{N}_/-]{1,64}$/u.test(raw) ? raw : ''
}

function safeWidth(raw: string | null): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  const pct = /^(100|[2-9]\d)%$/.exec(trimmed)
  if (pct) return `${pct[1]}%`
  const px = /^(\d{2,4})px$/.exec(trimmed)
  if (px) {
    const n = Number(px[1])
    if (n >= 60 && n <= 2400) return `${n}px`
  }
  return ''
}

function safeLang(raw: string | null): string {
  if (!raw) return ''
  const cleaned = raw.trim().toLowerCase().replace(/^language-/, '')
  if (cleaned === 'plaintext' || cleaned === 'text' || cleaned === 'txt') return ''
  return /^[a-z0-9_+-]{1,24}$/.test(cleaned) ? cleaned : ''
}

export function serialize(parent: Node, depth = 0): string {
  if (depth > 80) return escapeHtml(parent.textContent)
  let output = ''
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      output += escapeHtml((node as Text).data)
      continue
    }
    if (node.nodeType !== 1 || (node as Element).namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    const el = node as HTMLElement
    const raw = el.localName
    if (skip.has(raw)) continue
    if (el.hasAttribute('data-te-ui') || el.classList.contains('te-ui-chrome')) continue
    const tag = aliases.get(raw) || raw
    let body = serialize(el, depth + 1)

    if (tag === 'span') {
      const tagAttr = safeTagName(el.getAttribute('data-tag'))
      if (tagAttr) {
        output += `<span data-tag="${escapeHtml(tagAttr)}" class="te-tag">${body || '#' + escapeHtml(tagAttr)}</span>`
        continue
      }
      const colorAttr = el.getAttribute('data-color')
      if (colorAttr && textColors.has(colorAttr)) {
        output += `<span data-color="${colorAttr}">${body}</span>`
        continue
      }
      const style = el.style
      if (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) body = '<strong>' + body + '</strong>'
      if (style.fontStyle === 'italic') body = '<em>' + body + '</em>'
      if (style.textDecorationLine.includes('underline')) body = '<u>' + body + '</u>'
      if (style.textDecorationLine.includes('line-through')) body = '<s>' + body + '</s>'
      if (style.backgroundColor && !['transparent', 'rgba(0, 0, 0, 0)'].includes(style.backgroundColor)) {
        body = '<mark>' + body + '</mark>'
      }
      output += body
      continue
    }

    if (!tags.has(tag)) {
      output += body
      continue
    }

    let attrs = ''
    if (tag === 'a') {
      const noteId = safeNoteId(el.getAttribute('data-note-id'))
      if (noteId) {
        attrs = ` data-note-id="${escapeHtml(noteId)}" class="te-wikilink"`
      } else {
        const href = urlOf(el.getAttribute('href'))
        if (!href) {
          output += body
          continue
        }
        attrs = ' href="' + escapeHtml(href) + '" rel="noopener noreferrer"'
      }
    } else if (tag === 'img') {
      const rawSrc = el.getAttribute('src')
      const resolved = toDataUri(rawSrc)
      const alt = escapeHtml(el.getAttribute('alt') || '')
      if (!resolved && verified.get(el) !== rawSrc) {
        output += alt
        continue
      }
      const src = resolved || rawSrc || ''
      if (verified.get(el) !== src && !localImage(src)) {
        output += alt
        continue
      }
      verified.set(el, src)
      attrs = ' src="' + src + '" alt="' + alt + '"'
      const w = safeWidth(el.getAttribute('data-width'))
      if (w) attrs += ' data-width="' + w + '"'
    } else if (tag === 'figure') {
      const align = el.getAttribute('data-align')
      if (align && aligns.has(align)) attrs += ' data-align="' + align + '"'
      const w = safeWidth(el.getAttribute('data-width'))
      if (w) attrs += ' data-width="' + w + '"'
    } else if (tag === 'mark') {
      const color = el.getAttribute('data-color')
      if (color && highlightColors.has(color) && color !== 'yellow') attrs += ' data-color="' + color + '"'
    } else if (tag === 'div') {
      const callout = el.getAttribute('data-callout')
      if (callout && calloutKinds.has(callout)) {
        attrs += ' data-callout="' + callout + '"'
        const title = (el.getAttribute('data-title') || '').trim().slice(0, 120)
        if (title) attrs += ' data-title="' + escapeHtml(title) + '"'
        if (el.getAttribute('data-collapsed') === 'true') attrs += ' data-collapsed="true"'
      }
    } else if (tag === 'pre') {
      const lang = safeLang(el.getAttribute('data-lang') || el.querySelector('code')?.className?.match(/language-([a-z0-9_+-]+)/i)?.[1] || null)
      if (lang) attrs += ' data-lang="' + lang + '"'
    } else if (tag === 'code') {
      const lang = safeLang(el.getAttribute('data-lang') || el.className?.match(/language-([a-z0-9_+-]+)/i)?.[1] || null)
      if (lang) attrs += ' class="language-' + lang + '"'
    } else if (tag === 'ul') {
      if (el.getAttribute('data-type') === 'taskList') attrs += ' data-type="taskList"'
    } else if (tag === 'li') {
      if (el.getAttribute('data-type') === 'taskItem') {
        attrs += ' data-type="taskItem" data-checked="' + (el.getAttribute('data-checked') === 'true' ? 'true' : 'false') + '"'
      }
    } else if (tag === 'td' || tag === 'th') {
      for (const name of ['rowspan', 'colspan']) {
        const count = Number(el.getAttribute(name))
        if (Number.isInteger(count) && count > 1 && count <= 100) attrs += ' ' + name + '="' + count + '"'
      }
      const colwidth = el.getAttribute('colwidth')
      if (colwidth && /^\d{1,4}(?:,\d{1,4})*$/.test(colwidth)) attrs += ' colwidth="' + colwidth + '"'
      const align = el.getAttribute('data-align')
      if (align && ['left', 'center', 'right'].includes(align)) attrs += ' data-align="' + align + '"'
    } else if (tag === 'ol' && /^-?\d{1,8}$/.test(el.getAttribute('start') || '')) {
      attrs += ' start="' + el.getAttribute('start') + '"'
    } else if (tag === 'p' || /^h[1-6]$/.test(tag)) {
      const align = el.getAttribute('data-align')
      if (align && textAligns.has(align) && align !== 'left') attrs += ' data-align="' + align + '"'
    }

    output += '<' + tag + attrs + '>' + (single.has(tag) ? '' : body + '</' + tag + '>')
  }
  return output
}

export function clean(html: string): string {
  return serialize(inert(html))
}

/**
 * Normalize legacy notes where images/figures were wrapped inside EMPTY list items
 * (e.g. `<ul><li>Zephyr<ul><li><img ...></li></ul></li></ul>`), which caused ProseMirror
 * to synthesize an orphan empty bullet right above the image.
 * Instead of breaking the list in half, attaches orphan images cleanly to the preceding
 * non-empty list item (keeping list numbering & hierarchy intact!), and only lifts to
 * top-level when there is no preceding text list item to attach to.
 */
export function liftOrphanListFigures(html: string): string {
  if (!/<(?:ul|ol)\b/i.test(html) || !/<(?:img|figure)\b/i.test(html)) return html
  const frag = inert(html)
  const isWhitespaceOnly = (node: Node): boolean => {
    if (node.nodeType === 3) return !(node.textContent || '').trim()
    if (node.nodeType !== 1) return true
    const el = node as HTMLElement
    if (el.localName === 'br') return true
    if (el.localName === 'p' || el.localName === 'div' || el.localName === 'span') {
      return Array.from(el.childNodes).every(isWhitespaceOnly)
    }
    return false
  }
  const hasRealText = (el: HTMLElement): boolean => {
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && (child.textContent || '').trim()) return true
      if (child.nodeType === 1) {
        const sub = child as HTMLElement
        const t = sub.localName
        if (t === 'figure' || t === 'img' || t === 'ul' || t === 'ol') continue
        if (hasRealText(sub)) return true
      }
    }
    return false
  }
  const asLeftFigure = (el: Element): HTMLElement => {
    if (el.localName === 'figure') {
      if (!el.getAttribute('data-align')) el.setAttribute('data-align', 'left')
      return el as HTMLElement
    }
    const wrap = document.createElement('figure')
    wrap.setAttribute('data-align', 'left')
    wrap.append(el)
    return wrap
  }

  let mutated = false

  const normalizeList = (list: HTMLElement, parentLi: HTMLElement | null): HTMLElement[] => {
    const liftedTop: HTMLElement[] = []
    for (const li of Array.from(list.children)) {
      if (li.localName !== 'li') continue
      const liEl = li as HTMLElement
      // Unwrap `<p><img ...></p>` inside `<li>` if the paragraph has only image + whitespace
      for (const p of Array.from(liEl.querySelectorAll(':scope > p'))) {
        const imgs = Array.from(p.children).filter(c => c.localName === 'img')
        if (imgs.length && Array.from(p.childNodes).every(n => imgs.includes(n as Element) || isWhitespaceOnly(n))) {
          mutated = true
          p.replaceWith(...imgs.map(asLeftFigure))
        }
      }
      // First normalize nested lists inside this <li>; any orphan images from nested empty <li> attach right onto this parent liEl!
      for (const child of Array.from(liEl.children)) {
        if (child.localName === 'ul' || child.localName === 'ol') {
          const orphaned = normalizeList(child as HTMLElement, liEl)
          if (orphaned.length) {
            mutated = true
            child.after(...orphaned)
          }
          if (!child.children.length) {
            mutated = true
            child.remove()
          }
        }
      }
    }

    // Now scan direct <li> children: if a <li> has NO real text (only empty whitespace + figure/img),
    // attach its figures to the previous sibling <li> (or parentLi, or bubble up to top-level if none exists).
    let prevTextLi: HTMLElement | null = null
    for (const li of Array.from(list.children)) {
      if (li.localName !== 'li') continue
      const liEl = li as HTMLElement
      if (hasRealText(liEl)) {
        // Convert any bare direct <img> inside this text <li> to left-aligned <figure>
        for (const img of Array.from(liEl.children).filter(c => c.localName === 'img')) {
          mutated = true
          img.replaceWith(asLeftFigure(img))
        }
        prevTextLi = liEl
        continue
      }
      const figs = Array.from(liEl.children).filter(c => c.localName === 'figure' || c.localName === 'img')
      if (!figs.length) continue
      const hasSubList = Boolean(liEl.querySelector(':scope > ul, :scope > ol'))
      if (hasSubList) continue
      mutated = true
      const wrapped = figs.map(asLeftFigure)
      liEl.remove()
      if (prevTextLi) prevTextLi.append(...wrapped)
      else if (parentLi) parentLi.append(...wrapped)
      else liftedTop.push(...wrapped)
    }
    return liftedTop
  }

  for (const child of Array.from(frag.children)) {
    if (child.localName === 'ul' || child.localName === 'ol') {
      const lifted = normalizeList(child as HTMLElement, null)
      if (lifted.length) {
        mutated = true
        for (const fig of lifted) {
          if (fig.getAttribute('data-align') === 'left') fig.setAttribute('data-align', 'center')
        }
        child.before(...lifted)
        if (!child.children.length) child.remove()
      }
    }
  }
  return mutated ? serialize(frag) : html
}

export function text(html: string): string {
  const singleMatch = /^<p>([^<&\0]*)<\/p>$/.exec(html)
  if (singleMatch) return singleMatch[1]!.replace(/\s+/g, ' ').trim()
  const fragment = inert(clean(html))
  for (const img of fragment.querySelectorAll('img')) img.replaceWith(img.alt || '图片')
  for (const elem of fragment.querySelectorAll('br,hr,p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,tr,td,th,figcaption')) {
    elem.after(' ')
  }
  return (fragment.textContent || '').replace(/\s+/g, ' ').trim()
}

export function exportHTML(title: string, html: string): string {
  const label = escapeHtml(title || '未命名笔记')
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">' +
    '<title>' + label + '</title><style>' +
    'body{max-width:44em;margin:7vh auto;padding:0 5vw;color:#1e2320;background:#fcfbf8;font:16.5px/1.85 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}' +
    'h1,h2,h3{line-height:1.4}a{color:#bd5635}a.te-wikilink{background:#bd563518;padding:0 .3em;border-radius:4px;text-decoration:none}' +
    '.te-tag{color:#bd5635;background:#bd563516;padding:.05em .45em;border-radius:99px;font-size:.88em}' +
    'pre,code{background:#f2f0ea;border-radius:5px;white-space:pre-wrap;font-family:"Cascadia Mono",Consolas,monospace}pre{padding:1em 1.15em;border:1px solid #e4e1d8}pre code{background:none;padding:0}code{padding:.12em .35em}' +
    'blockquote{border-left:3px solid #bd5635;margin-left:0;padding:.15em 0 .15em 1.05em;color:#5a5750}' +
    '[data-callout]{border-left:3px solid #bd5635;background:#f4f1ea;border-radius:0 8px 8px 0;padding:.75em 1em;margin:1.1em 0}' +
    '[data-callout]::before{content:attr(data-title);display:block;font-weight:650;color:#bd5635;margin-bottom:.35em}' +
    'ul[data-type="taskList"]{list-style:none;padding-left:.4em}li[data-type="taskItem"]::before{content:"☐ ";color:#bd5635}li[data-type="taskItem"][data-checked="true"]::before{content:"☑ "}li[data-type="taskItem"][data-checked="true"]{text-decoration:line-through;opacity:.7}' +
    'table{border-collapse:collapse;width:100%;margin:1.1em 0}th,td{border:1px solid #dedad0;padding:.45em .7em;text-align:left}th{background:#f2f0ea}' +
    'figure{margin:1.3em auto;text-align:center;border:1px solid #e4e1d8;border-radius:10px;padding:8px;background:#fff}figure img{max-width:100%;height:auto;border-radius:6px;display:block;margin:0 auto}' +
    'img{max-width:100%;height:auto;border-radius:6px}figcaption{font-size:.86em;color:#6e6a62;margin-top:.55em;text-align:center}' +
    'mark{background:#f9e6a9;color:#2c2410;padding:.05em .2em;border-radius:3px}mark[data-color="green"]{background:#cdecd8}mark[data-color="blue"]{background:#cfe5f8}mark[data-color="pink"]{background:#fad4d8}mark[data-color="purple"]{background:#e4d7f7}' +
    'span[data-color="gray"]{color:#76726a}span[data-color="red"]{color:#c43c3c}span[data-color="orange"]{color:#c46d1f}span[data-color="green"]{color:#257a52}span[data-color="blue"]{color:#2b6cb0}span[data-color="purple"]{color:#7349b8}span[data-color="pink"]{color:#c03f7a}' +
    '[data-align="center"]{text-align:center}[data-align="right"]{text-align:right}' +
    '</style></head><body><h1>' + label + '</h1>' + clean(html) + '</body></html>'
  )
}

function ticks(value: string, min: number): string {
  for (const run of value.matchAll(/`+/g)) min = Math.max(min, run[0].length + 1)
  return '`'.repeat(min)
}

const mdText = (value: string) => value.replace(/[\\`*_\[\]~|=#]/g, '\\$&').replace(/^(\s*)([-+>]) /gm, '$1\\$2 ')

export function markdown(html: string): string {
  function children(elem: Node, depth = 0): string {
    const pieces: string[] = []
    for (const node of elem.childNodes) {
      let piece = visit(node, depth)
      if (pieces.at(-1)?.endsWith('\n\n')) piece = piece.replace(/^\n{1,2}/, '')
      if (piece) pieces.push(piece)
    }
    return pieces.join('')
  }
  function visit(node: Node, depth: number): string {
    if (node.nodeType === 3) return mdText((node as Text).data)
    const elem = node as HTMLElement
    const tag = elem.localName
    if (tag === 'br') return '  \n'
    if (tag === 'hr') return '\n\n---\n\n'
    if (tag === 'span' && elem.getAttribute('data-tag')) {
      return '#' + elem.getAttribute('data-tag')
    }
    if (tag === 'a' && elem.getAttribute('data-note-id')) {
      return '[[' + (elem.textContent || '').trim() + ']]'
    }
    if (tag === 'figure') {
      const img = elem.querySelector('img')
      const cap = elem.querySelector('figcaption')?.textContent?.trim() || ''
      if (img) {
        const dest = (img.getAttribute('src') || '').replace(/\(/g, '%28').replace(/\)/g, '%29')
        const alt = mdText(cap || img.alt || '图片')
        return '\n\n![' + alt + '](' + dest + ')\n\n'
      }
      return children(elem, depth)
    }
    if (tag === 'div' && elem.getAttribute('data-callout')) {
      const kind = elem.getAttribute('data-callout') || 'note'
      const title = elem.getAttribute('data-title') || ''
      const inner = children(elem, depth).trim()
      const header = `> [!${kind}]` + (title ? ' ' + title : '')
      const bodyLines = inner ? '\n' + inner.replace(/^/gm, '> ') : ''
      return '\n\n' + header + bodyLines + '\n\n'
    }
    if (tag === 'img' || tag === 'a') {
      const dest = (elem.getAttribute(tag === 'a' ? 'href' : 'src') || '').replace(/\(/g, '%28').replace(/\)/g, '%29')
      return (tag === 'a' ? '[' + children(elem) : '![' + mdText((elem as HTMLImageElement).alt)) + '](' + dest + ')'
    }
    if (tag === 'pre' || tag === 'code') {
      const copy = elem.cloneNode(true) as HTMLElement
      for (const br of copy.querySelectorAll('br')) br.replaceWith('\n')
      const raw = copy.textContent || ''
      const fence = ticks(raw, tag === 'pre' ? 3 : 1)
      if (tag === 'pre') {
        const lang = safeLang(elem.getAttribute('data-lang') || elem.querySelector('code')?.className?.match(/language-([a-z0-9_+-]+)/i)?.[1] || null)
        return '\n\n' + fence + lang + '\n' + raw + '\n' + fence + '\n\n'
      }
      return fence + raw + fence
    }
    if (tag === 'ul' || tag === 'ol') {
      let n = (elem as HTMLOListElement).start || 1
      const pad = '    '.repeat(depth)
      const isTask = tag === 'ul' && elem.getAttribute('data-type') === 'taskList'
      const lines = Array.from(elem.children, li => {
        const checked = li.getAttribute('data-checked') === 'true'
        const marker = isTask ? (checked ? '- [x] ' : '- [ ] ') : tag === 'ol' ? n++ + '. ' : '- '
        const content = children(li, depth + 1).trim()
        return pad + marker + content.replace(/\n{2,}/g, '\n')
      })
      return (depth ? '\n' : '\n\n') + lines.join('\n') + (depth ? '' : '\n\n')
    }
    if (tag === 'table') {
      const rows = Array.from((elem as HTMLTableElement).rows)
      if (!rows.length) return ''
      const width = rows.reduce((max, row) => Math.max(max, row.cells.length), 0)
      const lines = rows.map(row => {
        const values = Array.from({ length: width }, (_, idx) =>
          row.cells[idx] ? children(row.cells[idx]!).trim().replace(/\n+/g, '<br>') : '',
        )
        return '| ' + values.join(' | ') + ' |'
      })
      lines.splice(1, 0, '| ' + Array(width).fill('---').join(' | ') + ' |')
      return '\n\n' + lines.join('\n') + '\n\n'
    }
    const inner = children(elem, depth)
    if (tag === 'blockquote') return '\n\n' + inner.trim().replace(/^/gm, '> ') + '\n\n'
    if (/^h[1-6]$/.test(tag)) return '\n\n' + '#'.repeat(Number(tag[1])) + ' ' + inner.trim() + '\n\n'
    const marker = ({ strong: '**', em: '*', s: '~~', mark: '==' } as Record<string, string>)[tag]
    if (marker) return marker + inner + marker
    if (['u', 'sub', 'sup'].includes(tag)) return '<' + tag + '>' + inner + '</' + tag + '>'
    return blocks.has(tag) ? inner + '\n\n' : inner
  }
  return children(inert(clean(html))).trim()
}

function inline(value: string, level = 0): string {
  if (level > 8) return escapeHtml(value)
  if (value.length > 16384) {
    let content = ''
    let offset = 0
    const images = /!\[([^\]\n]{0,512})\]\((data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*)\)/gi
    for (const match of value.matchAll(images)) {
      const idx = match.index ?? 0
      content += inline(value.slice(offset, idx), level + 1)
      content += '<img src="' + match[2] + '" alt="' + escapeHtml(match[1]) + '">'
      offset = idx + match[0].length
    }
    return content + (offset ? inline(value.slice(offset), level + 1) : escapeHtml(value))
  }
  const tokens =
    /\\([\\`*_\[\]~|=#\-+>])|(!?)\[([^\]\n]{0,512})\]\(([^)\n]*)\)|(`+)([^`\n]+)\5|(\*\*|__|~~|==|\*|_)(?=\S)(.+?)\7|<(u|sub|sup)>(.+?)<\/\9>|<br\s*\/?>/g
  let result = ''
  let last = 0
  let m: RegExpExecArray | null
  while ((m = tokens.exec(value))) {
    result += escapeHtml(value.slice(last, m.index))
    if (m[1]) result += escapeHtml(m[1])
    else if (m[3] !== undefined) {
      const href = urlOf(m[4])
      const alt = escapeHtml(m[3])
      if (m[2] && localImage(m[4])) result += '<img src="' + m[4] + '" alt="' + alt + '">'
      else if (href) result += '<a href="' + escapeHtml(href) + '">' + (alt || escapeHtml(href)) + '</a>'
      else result += alt
    } else if (m[5]) result += '<code>' + escapeHtml(m[6]) + '</code>'
    else if (m[7] || m[9]) {
      const tag = m[9] || ({ '**': 'strong', __: 'strong', '~~': 's', '==': 'mark', '*': 'em', _: 'em' } as Record<string, string>)[m[7]!]
      result += '<' + tag + '>' + inline(m[8] || m[10] || '', level + 1) + '</' + tag + '>'
    } else result += '<br>'
    last = tokens.lastIndex
  }
  return result + escapeHtml(value.slice(last))
}

export function fromMarkdown(raw: unknown): string {
  const lines = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  let index = 0
  let html = ''
  const taskRe = /^(\s*)[-+*]\s+\[([ xX])\]\s+(.*)$/
  const listRe = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/
  const tableRow = (line: string, tag: string) => {
    const cells = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/)
    return '<tr>' + cells.map(cell => '<' + tag + '>' + inline(cell.trim()) + '</' + tag + '>').join('') + '</tr>'
  }
  function taskBlock(indent: number): string {
    let content = '<ul data-type="taskList">'
    while (index < lines.length) {
      const m = lines[index]!.match(taskRe)
      if (!m || m[1]!.length !== indent) break
      index++
      const checked = m[2]!.toLowerCase() === 'x'
      content += `<li data-type="taskItem" data-checked="${checked}"><p>${inline(m[3]!)}</p></li>`
    }
    return content + '</ul>'
  }
  function listBlock(indent: number, depth = 0): string {
    const firstMatch = lines[index]!.match(listRe)!
    const number = parseInt(firstMatch[2]!, 10)
    const tag = Number.isInteger(number) ? 'ol' : 'ul'
    let content = '<' + tag + (tag === 'ol' && number !== 1 ? ' start="' + number + '"' : '') + '>'
    while (index < lines.length) {
      if (taskRe.test(lines[index]!)) break
      const item = lines[index]!.match(listRe)
      if (!item || item[1]!.length !== indent || (/^\d/.test(item[2]!) ? 'ol' : 'ul') !== tag) break
      index++
      content += '<li>' + inline(item[3]!)
      const next = lines[index]?.match(listRe)
      if (next && !taskRe.test(lines[index]!) && next[1]!.length > indent && depth < 12) {
        content += listBlock(next[1]!.length, depth + 1)
      }
      content += '</li>'
    }
    return content + '</' + tag + '>'
  }
  let paragraph: string[] = []
  function flush() {
    if (paragraph.length) html += '<p>' + paragraph.map(line => inline(line.trimEnd())).join('<br>') + '</p>'
    paragraph = []
  }
  while (index < lines.length) {
    const line = lines[index]!
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})\s*([a-z0-9_+-]*)/i)
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    const task = line.match(taskRe)
    const item = task ? null : line.match(listRe)
    const table = line.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1] || '')
    if (line.trim() && !fence && !heading && !task && !item && !table && !/^(>|\s*(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(line)) {
      paragraph.push(line)
      index++
      continue
    }
    flush()
    if (fence) {
      const lang = safeLang(fence[2] || null)
      index++
      const code: string[] = []
      while (index < lines.length && !lines[index]!.trim().startsWith(fence[1]!)) code.push(lines[index++]!)
      html += '<pre' + (lang ? ' data-lang="' + lang + '"' : '') + '>' + escapeHtml(code.join('\n')) + '</pre>'
      index++
    } else if (table) {
      html += '<table><thead>' + tableRow(line, 'th') + '</thead><tbody>'
      index += 2
      while (index < lines.length && lines[index]!.includes('|')) html += tableRow(lines[index++]!, 'td')
      html += '</tbody></table>'
    } else if (task) html += taskBlock(task[1]!.length)
    else if (item) html += listBlock(item[1]!.length)
    else if (line.startsWith('>')) {
      const callout = line.match(/^>\s*\[!(note|tip|warning|danger|quote)\]\s*(.*)$/i)
      if (callout) {
        const kind = callout[1]!.toLowerCase()
        const title = (callout[2] || '').trim()
        index++
        const body: string[] = []
        while (index < lines.length && lines[index]!.startsWith('>')) body.push(lines[index++]!.replace(/^> ?/, ''))
        html += `<div data-callout="${kind}"${title ? ` data-title="${escapeHtml(title)}"` : ''}><p>${body.map(l => inline(l)).join('<br>')}</p></div>`
      } else {
        const quote: string[] = []
        while (index < lines.length && lines[index]!.startsWith('>')) quote.push(inline(lines[index++]!.replace(/^> ?/, '')))
        html += '<blockquote>' + quote.join('<br>') + '</blockquote>'
      }
    } else {
      if (heading) {
        const tag = 'h' + heading[1]!.length
        html += '<' + tag + '>' + inline(heading[2]!) + '</' + tag + '>'
      } else if (line.trim()) html += '<hr>'
      index++
    }
  }
  flush()
  return clean(html)
}

export function matches(root: HTMLElement | null, term: string): Range[] {
  if (!root || !term) return []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const hits: Range[] = []
  const nodes: Array<{ node: Text; start: number; end: number }> = []
  let block: Element | null = null
  let content = ''
  const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  function scan() {
    let i = 0
    let m: RegExpExecArray | null
    re.lastIndex = 0
    while (hits.length < 5000 && (m = re.exec(content))) {
      const end = m.index + m[0].length
      while (nodes[i]!.end <= m.index) i++
      const range = document.createRange()
      range.setStart(nodes[i]!.node, m.index - nodes[i]!.start)
      while (nodes[i]!.end < end) i++
      range.setEnd(nodes[i]!.node, end - nodes[i]!.start)
      hits.push(range)
    }
    nodes.length = 0
    content = ''
  }
  for (let node: Node | null; (node = walker.nextNode()) && hits.length < 5000; ) {
    const parentEl = node.parentElement
    if (
      !parentEl ||
      parentEl.closest(
        '[data-te-ui], .te-ui-chrome, .bn-side-menu, .bn-toolbar, .bn-suggestion-menu, .bn-file-panel, .bn-table-handles, .bn-add-file-button',
      )
    ) {
      continue
    }
    const parent = parentEl.closest('p,div,li,td,th,h1,h2,h3,h4,h5,h6,pre,blockquote,figcaption')
    if (block !== parent || node.previousSibling?.nodeName === 'BR') scan()
    block = parent
    const textNode = node as Text
    nodes.push({ node: textNode, start: content.length, end: content.length + textNode.length })
    content += textNode.data
  }
  scan()
  return hits
}
