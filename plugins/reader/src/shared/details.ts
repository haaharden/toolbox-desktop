import type { Book, Chapter, Details, Document, Platform, Position } from './types'
import { json64, parse64 } from './types'
import { safeImage } from './document'
import { bookPreview } from './preview'

export function sourceName(source: string) {
  try {
    return new URL(source).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
export function locate(doc: Document, pos: Position | null) {
  if (!pos) return 0
  const wanted = Math.max(0, Math.min(doc.blocks.length - 1, pos.paragraph))
  const match = (i: number) => doc.blocks[i]?.spine === pos.spine && doc.blocks[i]?.anchor === pos.anchor
  if (match(wanted)) return wanted
  const exact = doc.blocks.findIndex((_, i) => match(i))
  if (exact !== -1) return exact
  if (doc.blocks[wanted]?.spine !== pos.spine) {
    const start = doc.blocks.findIndex((b) => b.spine === pos.spine)
    if (start >= 0) return start
  }
  return wanted
}
export function chapterAt(toc: Chapter[], paragraph: number) {
  let lo = 0,
    hi = toc.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (toc[mid]!.paragraph <= paragraph) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
export function progress(book: Book, details?: Details) {
  return book.position && details?.length
    ? Math.max(
        0,
        Math.min(100, Math.round((book.position.paragraph / Math.max(1, details.length - 1)) * 100)),
      )
    : undefined
}
export function excerpt(doc: Document) {
  return (
    doc.blocks
      .find((b) => b.tag === 'p' && b.text.length >= 16)
      ?.text.trim()
      .slice(0, 140) ||
    doc.blocks
      .find((b) => b.tag === 'p')
      ?.text.trim()
      .slice(0, 140)
  )
}
export function artwork(doc: Document, isArticle: boolean) {
  return isArticle ? doc.blocks.find((b) => b.tag === 'img' && safeImage(b.image))?.image : doc.cover
}
async function thumbnail(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  if (image.naturalWidth < 16 || image.naturalHeight < 16) return
  const ratio = Math.min(1, 320 / image.naturalWidth, 430 / image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * ratio)
  canvas.height = Math.round(image.naturalHeight * ratio)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.86)
}
// Small, disposable local indexes. Never write cover bytes into shelf or remote records.
export async function describe(platform: Platform, book: Book, doc: Document, library?: import('./library').Library): Promise<Details> {
  const article = book.kind === 'article',
    src = artwork(doc, article)
  const details: Details = {
    length: doc.blocks.length,
    toc: doc.toc.map((t) => ({ paragraph: t.paragraph, label: t.label.slice(0, 120) })),
    author: typeof doc.author === 'string' ? doc.author : undefined,
    excerpt: article ? excerpt(doc) : undefined,
    opening: article ? undefined : (bookPreview(doc) ?? null),
    image: safeImage(src) ? await thumbnail(src).catch(() => undefined) : undefined,
    missing: doc.blocks.filter((b) => b.tag === 'img' && !safeImage(b.image)).length,
  }
  const save = () => platform.write('m-' + book.id, json64(details))
  await (library ? library.saveIndex(book.id, save) : save()).catch(() => {})
  return details
}
export async function localDetails(platform: Platform, id: string): Promise<Details | undefined> {
  try {
    const data = await platform.read('m-' + id)
    const value = data && parse64(data)
    if (value?.length > 0 && Array.isArray(value.toc)) return value
  } catch {
    /* Rebuild locally on the next open. */
  }
}
