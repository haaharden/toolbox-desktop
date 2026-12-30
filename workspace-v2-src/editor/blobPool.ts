// Local image URL pool + protocol-served local blob bridge.
// 1. Persisted toolbox-local-blob://b-<sha256> refs hydrate to same-origin /blobs/b-<sha256> URLs
//    so Chromium / Android WebView loads and caches binary images natively without base64 IPC copies.
// 2. Newly pasted data:image/... URIs hydrate to in-memory blob: URLs (LRU-capped) until saved.

const DATA_IMG_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*$/i
const DATA_IMG_GLOBAL_RE = /data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+=*/gi
const BLOB_URL_GLOBAL_RE = /blob:[^"'\s<>)]+/gi
const LOCAL_BLOB_REF_RE = /^toolbox-local-blob:\/\/(b-[a-f0-9]{64})$/
const LOCAL_BLOB_REF_GLOBAL_RE = /toolbox-local-blob:\/\/(b-[a-f0-9]{64})/g
const SERVED_BLOB_URL_RE = /^(?:(?:toolbox:\/\/host|https:\/\/workspace\.toolbox\.invalid))?\/blobs\/(b-[a-f0-9]{64})$/
const SERVED_BLOB_URL_GLOBAL_RE = /(?:(?:toolbox:\/\/host|https:\/\/workspace\.toolbox\.invalid))?\/blobs\/(b-[a-f0-9]{64})/g
const MAX_POOL_SIZE = 200

const dataToBlob = new Map<string, string>()
const blobToData = new Map<string, string>()

function supportsProtocolBlobs(): boolean {
  try {
    const p = typeof location !== 'undefined' ? location.protocol : ''
    return p === 'toolbox:' || p === 'https:'
  } catch {
    return false
  }
}

export function isLocalImageDataUri(src: string | null | undefined): src is string {
  return typeof src === 'string' && DATA_IMG_RE.test(src)
}

export function isLocalBlobRef(src: string | null | undefined): src is string {
  return typeof src === 'string' && LOCAL_BLOB_REF_RE.test(src)
}

export function isManagedBlobUrl(src: string | null | undefined): src is string {
  return typeof src === 'string' && (blobToData.has(src) || SERVED_BLOB_URL_RE.test(src))
}

function decodeBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function evictIfNeeded() {
  while (dataToBlob.size >= MAX_POOL_SIZE) {
    const oldest = dataToBlob.entries().next().value as [string, string] | undefined
    if (!oldest) break
    dataToBlob.delete(oldest[0])
    blobToData.delete(oldest[1])
    try { URL.revokeObjectURL(oldest[1]) } catch { /* ignore */ }
  }
}

export function toBlobUrl(src: string): string {
  if (!src) return ''
  const refMatch = LOCAL_BLOB_REF_RE.exec(src)
  if (refMatch) return supportsProtocolBlobs() ? '/blobs/' + refMatch[1] : src
  if (SERVED_BLOB_URL_RE.test(src) || blobToData.has(src)) return src
  if (!isLocalImageDataUri(src)) return src
  const existing = dataToBlob.get(src)
  if (existing) {
    // Refresh LRU order
    dataToBlob.delete(src)
    dataToBlob.set(src, existing)
    return existing
  }
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || src.length < 4096) {
    return src
  }
  try {
    evictIfNeeded()
    const comma = src.indexOf(',')
    const header = src.slice(5, comma)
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
  const served = SERVED_BLOB_URL_RE.exec(src)
  if (served) return 'toolbox-local-blob://' + served[1]
  if (LOCAL_BLOB_REF_RE.test(src)) return src
  const mapped = blobToData.get(src)
  if (mapped) return mapped
  return isLocalImageDataUri(src) ? src : ''
}

export function hydrateHtml(html: string): string {
  if (!html) return html
  let out = html
  if (supportsProtocolBlobs() && out.includes('toolbox-local-blob://b-')) {
    out = out.replace(LOCAL_BLOB_REF_GLOBAL_RE, (_m, key: string) => '/blobs/' + key)
  }
  if (out.includes('data:image/')) {
    out = out.replace(DATA_IMG_GLOBAL_RE, match => toBlobUrl(match))
  }
  return out
}

export function dehydrateHtml(html: string): string {
  if (!html) return html
  let out = html
  if (out.includes('/blobs/b-')) {
    out = out.replace(SERVED_BLOB_URL_GLOBAL_RE, (_m, key: string) => 'toolbox-local-blob://' + key)
  }
  if (out.includes('blob:')) {
    out = out.replace(BLOB_URL_GLOBAL_RE, match => blobToData.get(match) || match)
  }
  return out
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
