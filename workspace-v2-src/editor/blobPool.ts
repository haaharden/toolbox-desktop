// In-memory blob URL pool for embedded data:image URIs.
// Keeps ProseMirror DOM, transactions, and undo snapshots free of multi-MB base64 strings,
// while transparently restoring exact original data URIs on serialization / persistence / sync.

const DATA_IMG_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*$/i
const DATA_IMG_GLOBAL_RE = /data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*/gi
const BLOB_URL_GLOBAL_RE = /blob:[^"'\s<>)]+/gi

const dataToBlob = new Map<string, string>()
const blobToData = new Map<string, string>()

export function isLocalImageDataUri(src: string | null | undefined): src is string {
  return typeof src === 'string' && DATA_IMG_RE.test(src)
}

export function isManagedBlobUrl(src: string | null | undefined): src is string {
  return typeof src === 'string' && blobToData.has(src)
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function toBlobUrl(src: string): string {
  if (!src) return ''
  if (blobToData.has(src)) return src
  if (!isLocalImageDataUri(src)) return src
  const existing = dataToBlob.get(src)
  if (existing) return existing
  // Only convert images large enough to benefit (> 4 KB) or when URL.createObjectURL exists
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || src.length < 4096) {
    return src
  }
  try {
    const comma = src.indexOf(',')
    const header = src.slice(5, comma) // image/png;base64
    const mime = header.split(';')[0] || 'image/png'
    const bytes = decodeBase64ToBytes(src.slice(comma + 1))
    const blob = new Blob([bytes], { type: mime })
    const url = URL.createObjectURL(blob)
    dataToBlob.set(src, url)
    blobToData.set(url, src)
    return url
  } catch {
    return src
  }
}

export function toDataUri(src: string | null | undefined): string {
  if (!src) return ''
  const mapped = blobToData.get(src)
  if (mapped) return mapped
  return isLocalImageDataUri(src) ? src : ''
}

export function hydrateHtml(html: string): string {
  if (!html || !html.includes('data:image/')) return html
  return html.replace(DATA_IMG_GLOBAL_RE, match => toBlobUrl(match))
}

export function dehydrateHtml(html: string): string {
  if (!html || !html.includes('blob:')) return html
  return html.replace(BLOB_URL_GLOBAL_RE, match => blobToData.get(match) || match)
}

export function readFileAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(?:png|jpeg|webp|gif)$/i.test(file.type)) {
      reject(new Error('请选择 PNG、JPEG、WebP 或 GIF 图片。'))
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('这张图片超过 8 MB，请先压缩。'))
      return
    }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('图片读取失败，请重新选择。'))
    reader.onload = () => {
      const result = String(reader.result || '')
      if (!isLocalImageDataUri(result)) {
        reject(new Error('图片格式不受支持。'))
        return
      }
      resolve(result)
    }
    reader.readAsDataURL(file)
  })
}

export function blobPoolStats() {
  return { count: dataToBlob.size }
}
