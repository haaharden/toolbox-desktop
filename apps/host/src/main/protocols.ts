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
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export function installProtocols(renderer: string) {
  protocol.handle('toolbox', async request => {
    const url = new URL(request.url)
    const name = url.pathname.slice(1)
    if (request.method === 'GET' && url.host === 'host' && !url.username && !url.password
      && /^(?:index\.html|assets\/[a-z0-9_@+-][a-z0-9_@+.-]*)$/i.test(name)) {
      try {
        const bytes = await readFile(join(renderer, name))
        const ext = name.split('.').at(-1)!.toLowerCase()
        const immutable = name.startsWith('assets/') && /-[A-Za-z0-9_-]{8}\.[^/]+$/.test(name)
        return new Response(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { headers: {
          'Content-Type': types[ext] ?? 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': csp,
          'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        } })
      } catch { /* 404 */ }
    }
    return new Response(null, { status: 404 })
  })
}
