import { EPUB } from 'foliate-js/epub.js'
import { fromRange, joinIndir } from 'foliate-js/epubcfi.js'
import { unzipSync } from 'fflate'
import { Readability } from '@mozilla/readability'
import { base64, bytes64, checked, MAX_BYTES } from './types'
import type { Block, Document as ReaderDocument, Kind, Platform } from './types'

export function decode(bytes: Uint8Array, charset?: string) {
  const encoding =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
        ? 'utf-16be'
        : charset || 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gb18030', { fatal: true }).decode(bytes)
    } catch {
      throw Error('文本编码无法识别，请另存为 UTF-8 后重试')
    }
  }
}
const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
function imageData(bytes: Uint8Array) {
  const s = String.fromCharCode(...bytes.slice(0, 12))
  const type = s.startsWith('\x89PNG\r\n\x1a\n')
    ? 0
    : s.startsWith('\xff\xd8\xff')
      ? 1
      : /^GIF8[79]a/.test(s)
        ? 2
        : /^RIFF....WEBP/s.test(s)
          ? 3
          : -1
  if (type < 0) throw Error('不支持此图片格式')
  return `data:${imageTypes[type]};base64,${base64(bytes)}`
}
export const safeImage = (s: unknown): s is string =>
  typeof s === 'string' && /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(s)
const forbidden =
  'script,style,template,noscript,iframe,frame,object,embed,form,svg,math,link,meta,head,nav,aside,footer,button'
// Walk inert documents and emit an explicit vocabulary. Imported markup never enters the live document.
function blocksOf(root: Element, spine: string, cfi = '') {
  const blocks: (Block & { ref?: string; fragment?: string })[] = []
  const walk = (el: Element, frontMatter = false) => {
    if (el.matches(forbidden)) return
    if (cfi && !frontMatter) {
      const semantics =
        el.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ||
        el.getAttribute('epub:type') ||
        el.getAttribute('role') ||
        ''
      frontMatter =
        /(?:^|\s)(?:doc-)?(?:frontmatter|cover|titlepage|halftitlepage|copyright-page|toc|imprint|colophon|dedication|bibliography|index)(?:\s|$)/i.test(
          semantics,
        )
    }
    const name = el.localName.toLowerCase()
    const tag: Block['tag'] =
      name === 'img'
        ? 'img'
        : name === 'pre'
          ? 'pre'
          : name === 'figcaption'
            ? 'figcaption'
            : /^h[12]$/.test(name)
              ? 'h2'
              : /^h[3-6]$/.test(name)
                ? 'h3'
                : 'p'
    let firstNode: Node | undefined
    const push = (text: string, ref?: string) => {
      if (!text.trim() && !ref) return
      let anchor = 'p-' + blocks.length
      if (cfi) {
        const range = el.ownerDocument.createRange()
        range.selectNodeContents(firstNode ?? el)
        range.collapse(true)
        anchor = joinIndir(cfi, fromRange(range))
      }
      blocks.push({
        tag,
        text:
          tag === 'pre'
            ? text.trimEnd()
            : cfi
              ? text.replace(/\s+/g, ' ').trim()
              : text
                  .replace(/[^\S\n]+/g, ' ')
                  .replace(/ *\n */g, '\n')
                  .trim(),
        spine,
        anchor,
        ref,
        ...(frontMatter ? { frontMatter: true } : {}),
        fragment: el.closest('[id]')?.id,
      })
    }
    if (tag === 'img') {
      push(
        el.getAttribute('alt') || '插图',
        el.getAttribute('data-src') ||
          el.getAttribute('data-original') ||
          el.getAttribute('src') ||
          el.getAttribute('srcset')?.split(/[ ,]/)[0],
      )
      return
    }
    if (tag === 'pre') {
      push(el.textContent || '')
      return
    }
    const plain = (text: string) => text.replace(/\s+/g, ' ')
    let buf = ''
    for (const node of el.childNodes) {
      if (node.nodeType === 3 || node.nodeType === 4) {
        if (!buf) firstNode = node
        buf += plain(node.textContent || '')
      } else if (node.nodeType === 1) {
        const child = node as Element
        if (child.matches(forbidden)) continue
        if (child.localName === 'br') buf += '\n'
        else if (
          child.matches(
            'p,div,section,article,main,figure,figcaption,h1,h2,h3,h4,h5,h6,pre,img,li,ul,ol,blockquote,table,tr,td',
          ) ||
          child.querySelector('p,img,pre,div,section')
        ) {
          push(buf)
          buf = ''
          walk(child, frontMatter)
        } else {
          if (!buf) firstNode = child
          buf += plain(child.textContent || '')
        }
      }
    }
    push(buf)
  }
  walk(root)
  return blocks
}
function chapterHeading(value: string) {
  const title = value.trim()
  if (title.length >= 100) return false
  if (
    /^第[零〇一二三四五六七八九十百千萬万两兩廿卅0-9０-９]+[章节回卷節篇部](?:\s|$|[、：:]|[^，。！？；]{1,40}$)/.test(
      title,
    )
  )
    return true
  return /^(?:卷[一二三四五六七八九十百\d]+|chapter\s+\w+|序[言章]?|尾声|后记)(?:\s|$|[、：:])/i.test(title)
}
function txt(bytes: Uint8Array, title: string): ReaderDocument {
  const text = decode(bytes)
  if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw Error('文件不是可读文本，请检查格式或转换为 UTF-8')
  const blocks: Block[] = text
    .split(/\r\n|[\r\n]/)
    .filter((s) => s.trim())
    .map((s, i) => ({
      tag: chapterHeading(s) ? 'h2' : 'p',
      text: s,
      spine: '',
      anchor: 'p-' + i,
    }))
  return {
    title,
    blocks,
    toc: blocks.flatMap((b, i) => (b.tag === 'h2' ? [{ label: b.text, paragraph: i }] : [])),
  }
}
function contributor(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(contributor).filter(Boolean).join('、')
  if (value && typeof value === 'object')
    return contributor('name' in value ? value.name : Object.values(value)[0])
  return ''
}
async function epub(bytes: Uint8Array, title: string): Promise<ReaderDocument> {
  let size = 0,
    count = 0
  const files = unzipSync(bytes, {
    filter: (file) => {
      size += file.originalSize
      if (++count > 10000 || size > 96 * 1024 * 1024 || file.originalSize > MAX_BYTES)
        throw Error('EPUB 解压后过大')
      return !file.name.endsWith('/')
    },
  })
  const get = (path: string) => (Object.hasOwn(files, path) ? files[path] : undefined)
  const book = await new EPUB({
    loadText: (path) => {
      const data = get(path)
      return data && decode(data)
    },
    loadBlob: (path) => {
      const data = get(path)
      return data && new Blob([new Uint8Array(data)])
    },
    getSize: (path) => get(path)?.length || 0,
    sha1: (s) => crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)),
  }).init()
  try {
    const blocks: Block[] = [],
      targets = new Map<string, number>()
    for (const section of book.sections) {
      const doc = await section.createDocument()
      const root = doc.querySelector('body')
      if (!root) continue
      targets.set(section.id, blocks.length)
      for (const { ref, fragment, ...block } of blocksOf(root, section.id, section.cfi)) {
        const key = section.id + '#' + fragment
        if (fragment && !targets.has(key)) targets.set(key, blocks.length)
        if (ref) {
          const data = get(section.resolveHref(ref))
          if (data)
            try {
              block.image = imageData(data)
            } catch {
              /* retain alternative text */
            }
        }
        blocks.push(block)
      }
    }
    const toc: ReaderDocument['toc'] = []
    function visit(items: NonNullable<typeof book.toc>) {
      for (const entry of items) {
        const paragraph = targets.get(entry.href) ?? targets.get(entry.href?.split('#')[0] || '')
        if (paragraph !== undefined) toc.push({ label: entry.label, paragraph })
        if (entry.subitems) visit(entry.subitems)
      }
    }
    visit(book.toc || [])
    // Some public-domain EPUBs mark an entire novel as a single section. Keep
    // each original CFI and paragraph intact when identifying chapter headings.
    if (toc.length < 3) {
      const headings = blocks.flatMap((b, i) => (b.tag === 'p' && chapterHeading(b.text) ? [i] : []))
      if (headings.length > toc.length) {
        for (const i of headings) {
          const block = blocks[i]!
          block.tag = 'h2'
          if (!toc.some((t) => t.paragraph === i)) toc.push({ label: block.text, paragraph: i })
        }
      }
    }
    let cover: string | undefined
    try {
      const blob = await book.getCover()
      if (blob && blob.size <= MAX_BYTES) cover = imageData(new Uint8Array(await blob.arrayBuffer()))
    } catch {
      // An invalid optional cover must never prevent reading the original book.
    }
    return {
      cover,
      author: contributor(book.metadata.author),
      title:
        (typeof book.metadata.title === 'string'
          ? book.metadata.title
          : Object.values(book.metadata.title || {})[0]) || title,
      blocks,
      toc,
    }
  } finally {
    book.destroy()
  }
}
export function markdown(source:string, title:string): ReaderDocument {
  const blocks:Block[] = [], toc:ReaderDocument['toc'] = []
  let code:string[] | undefined, fence='', missing=0, section=''
  const occurrences = new Map<string,number>()
  function add(tag:Block['tag'], text:string, image?:string) {
    let key = 2166136261
    for (let i=0;i<text.length;i++) key=Math.imul(key^text.charCodeAt(i),16777619)
    const base = tag + '-' + (key>>>0).toString(16)
    const n=occurrences.get(base) ?? 0
    occurrences.set(base,n+1)
    blocks.push({tag,text,spine:section,anchor:base+'-'+n,image})
  }
  for (const line of source.replace(/\r\n?/g,'\n').split('\n')) {
    if (code) {
      if (line.trim()===fence) { add('pre',code.join('\n')); code=undefined }
      else code.push(line)
      continue
    }
    const start=line.match(/^ *(`{3,}|~{3,})/)
    if (start) { code=[]; fence=start[1]!; continue }
    if (!line.trim()) continue
    const header=line.match(/^(#{1,6})\s+(.+)/)
    if (header) {
      const label=header[2]!.trim(), level=header[1]!.length
      toc.push({label:'　'.repeat(level-1)+label,paragraph:blocks.length})
      if (level<=2) section=label
      add(level<3?'h2':'h3',label)
      continue
    }
    const picture=line.trim().match(/^!\[([^\]]*)\]\((.+)\)$/)
    if (picture) {
      const image=picture[2]
      if (!safeImage(image)) missing++
      add('img',picture[1] || '插图',safeImage(image)?image:undefined)
      if (picture[1]) add('figcaption',picture[1])
    } else add('p',line.replace(/^[-*] /,'• '))
  }
  if (code) add('pre',code.join('\n'))
  return {title,blocks,toc,missing}
}

export async function openDocument(kind: Kind, bytes: Uint8Array, title: string): Promise<ReaderDocument> {
  const result =
    kind === 'epub'
      ? await epub(bytes, title)
      : kind === 'md' ? markdown(decode(bytes),title) : kind === 'txt'
        ? txt(bytes, title)
        : JSON.parse(decode(bytes))
  if (
    !Array.isArray(result.blocks) ||
    !result.blocks.length ||
    !result.blocks.every(
      (b: Block) =>
        b &&
        typeof b.text === 'string' &&
        typeof b.anchor === 'string' &&
        ['p', 'h2', 'h3', 'pre', 'img', 'figcaption'].includes(b.tag),
    )
  )
    throw Error('没有可阅读的正文')
  const doc: ReaderDocument = result
  const chapters = (Array.isArray(doc.toc) ? doc.toc : []).filter(
    (t) =>
      t &&
      typeof t.label === 'string' &&
      t.label.trim() &&
      Number.isInteger(t.paragraph) &&
      t.paragraph >= 0 &&
      t.paragraph < doc.blocks.length,
  )
  doc.toc = chapters.length
    ? chapters.sort((a, b) => a.paragraph - b.paragraph)
    : doc.blocks.flatMap((b, i) =>
        b.tag === 'h2' || b.tag === 'h3' ? [{ label: b.text, paragraph: i }] : [],
      )
  if (kind === 'article') doc.title = title
  return doc
}
export function publicUrl(value: string, base?: string) {
  let url: URL
  try {
    url = new URL(value.trim(), base)
  } catch {
    throw Error('请粘贴完整的文章链接，包含 https:// 或 http://')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw Error('请输入 HTTP(S) 公开文章链接')
  url.hash = ''
  return url.href
}
export async function article(
  platform: Platform,
  value: string,
  signal?: AbortSignal,
  onProgress?: (message: string) => void,
) {
  const response = await platform.request('article', { url: publicUrl(value) })
  signal?.throwIfAborted()
  if ([401, 403].includes(response.status)) throw Error('网站限制了访问，请换一篇公开文章')
  checked(response)
  if (!/html/i.test(response.type)) throw Error('此地址没有返回 HTML 文章')
  const html = decode(bytes64(response.body), response.type.match(/charset=["']?([\w-]+)/i)?.[1])
  // Template contents are inert, including images. Readability needs a detached HTMLDocument.
  const template = document.createElement('template')
  template.innerHTML = html
  const doc = document.implementation.createHTMLDocument('')
  const base = doc.createElement('base')
  base.href = response.url
  doc.head.append(base)
  doc.body.append(template.content.cloneNode(true))
  const heading = doc.querySelector('article h1,main h1') || doc.querySelector('h1')
  const h1 = heading?.textContent
    ?.replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s*#\s*$/, '')
    .trim()
  const title =
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('body title')?.textContent?.trim()
  if (title) doc.title = title
  doc
    .querySelectorAll(
      'script,style,iframe,form,button,nav,aside,.header-anchor,[aria-hidden="true"],[hidden],.advertisement,.related-posts',
    )
    .forEach((e) => e.remove())
  // Resolve common lazy-loading attributes before Readability rewrites <img> URLs.
  doc.querySelectorAll('img').forEach((img) => {
    const src =
      img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src')
    if (src) img.setAttribute('src', src)
  })
  const readable = new Readability(doc, { charThreshold: 80, maxElemsToParse: 60000 }).parse()
  if (
    !readable?.content ||
    !readable.textContent ||
    readable.textContent.trim().length < 40 ||
    /^(just a moment|access denied|访问被拒绝|请验证|checking your browser)/i.test(
      (h1 || readable.title || '').trim(),
    )
  )
    throw Error('未能提取正文，请确认文章公开可读后重试')
  template.innerHTML = readable.content
  const root = document.createElement('main')
  root.append(template.content)
  const refs = blocksOf(root, '')
  // The reader supplies an editable masthead. Keep real section headings,
  // but avoid saving the source H1 twice when Readability turns it into H2.
  const first = refs[0]
  if (first?.tag === 'h2' && first.text.replace(/\s*#$/, '') === h1) {
    refs.shift()
    refs.forEach((block, index) => {
      block.anchor = 'p-' + index
    })
  }
  if (!refs.length) throw Error('未能提取正文，请确认文章公开可读后重试')
  const images = new Map<string, string | null>()
  const photos = refs.filter((b) => b.tag === 'img')
  let missing = 0,
    total = 0,
    done = 0
  for (const b of photos) {
    signal?.throwIfAborted()
    onProgress?.(`正在保存配图 ${++done} / ${photos.length}`)
    try {
      if (safeImage(b.ref)) {
        const bytes = bytes64(b.ref.split(',')[1]!)
        if (total + bytes.length > MAX_BYTES * 0.65) throw Error()
        b.image = imageData(bytes)
        total += bytes.length
        continue
      }
      const url = publicUrl(b.ref ?? '', response.url)
      if (!b.ref || url === response.url || total >= MAX_BYTES * 0.65 || images.size >= 80) throw Error()
      if (!images.has(url)) {
        images.set(url, null)
        const data = bytes64(checked(await platform.request('article', { url })).body)
        if (total + data.length <= MAX_BYTES * 0.65) images.set(url, imageData(data))
      }
      const image = images.get(url)
      if (!image || total + image.length * 0.75 > MAX_BYTES * 0.65) throw Error()
      total += image.length * 0.75
      b.image = image
    } catch {
      missing++
    }
  }
  signal?.throwIfAborted()
  return {
    v: 1,
    title: h1 || readable.title?.trim() || title || new URL(response.url).hostname,
    source: response.url,
    missing,
    blocks: refs.map(({ ref: _ref, fragment: _fragment, ...b }) => b),
    toc: refs.flatMap((b, i) => (b.tag === 'h2' || b.tag === 'h3' ? [{ label: b.text, paragraph: i }] : [])),
  }
}
