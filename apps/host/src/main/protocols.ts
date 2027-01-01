import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { protocol } from 'electron'

export const HOST_PAGE = 'toolbox://host/index.html'

export function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'toolbox', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  ])
}

const types: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', png: 'image/png', svg: 'image/svg+xml',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', woff2: 'font/woff2',
}
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; font-src 'self'; connect-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const blobPathRe = /^blobs\/(b-[a-f0-9]{64})$/

export type BlobReader = (key: string) => Promise<{ mime: string; bytes: Uint8Array } | null>

export function installProtocols(renderer: string, readBlob?: BlobReader, allowedRendererFiles?: ReadonlySet<string>) {
  protocol.handle('toolbox', async request => {
    const url = new URL(request.url)
    const name = url.pathname.slice(1)
    if (request.method === 'GET' && url.host === 'host' && !url.username && !url.password) {
      if (/^(?:index\.html|[a-z0-9_-]+\.(?:js|css|woff2|svg))$/i.test(name) &&
          (!allowedRendererFiles || allowedRendererFiles.has(name))) {
        try {
          const bytes = await readFile(join(renderer, name))
          const ext = name.split('.').at(-1)!.toLowerCase()
          return new Response(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { headers: {
            'Content-Type': types[ext] ?? 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': csp,
            'Cache-Control': 'no-cache',
          } })
        } catch { /* 404 */ }
      } else if (readBlob) {
        const blobMatch = blobPathRe.exec(name)
        if (blobMatch) {
          try {
            const blob = await readBlob(blobMatch[1]!)
            if (blob) {
              return new Response(new Uint8Array(blob.bytes), { headers: {
                'Content-Type': blob.mime,
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'public, max-age=31536000, immutable',
              } })
            }
          } catch { /* 404 */ }
        }
      }
    }
    return new Response(null, { status: 404 })
  })
}
