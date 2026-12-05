import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { protocol } from 'electron'
import { safeBundlePath } from '../../../../tools/bundle-format.mjs'
import type { PluginManager } from './pluginManager'

export const HOST_PAGE = 'toolbox://host/index.html'

export function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'toolbox', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
    { scheme: 'toolbox-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true } },
  ])
}

const types: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', png: 'image/png', svg: 'image/svg+xml',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', woff2: 'font/woff2',
}
const hostCsp = "default-src 'none'; script-src 'self' toolbox-plugin:; style-src 'self' toolbox-plugin:; img-src 'self' toolbox-plugin: data:; font-src 'self' toolbox-plugin:; connect-src toolbox-plugin:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const pluginCsp = "default-src 'none'; script-src 'none'; sandbox"

function respond(bytes: Buffer<ArrayBuffer>, name: string, immutable: boolean, plugin = false) {
  const ext = name.split('.').at(-1)!.toLowerCase()
  return new Response(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { headers: {
    'Content-Type': plugin && ext === 'html' ? 'application/octet-stream' : types[ext] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': plugin ? pluginCsp : hostCsp,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : plugin ? 'no-store' : 'no-cache',
    ...(plugin && { 'Access-Control-Allow-Origin': 'toolbox://host' }),
  } })
}

export function installProtocols(manager: PluginManager, renderer: string) {
  protocol.handle('toolbox', async request => {
    const url = new URL(request.url)
    const name = url.pathname.slice(1)
    if (request.method === 'GET' && url.host === 'host' && safeBundlePath(name)
      && (name === 'index.html' || name.startsWith('assets/'))) {
      const immutable = name.startsWith('assets/') && /-[A-Za-z0-9_-]{8}\.[^/]+$/.test(name)
      try { return respond(await readFile(join(renderer, name)), name, immutable) } catch { /* 404 */ }
    }
    return new Response(null, { status: 404 })
  })
  protocol.handle('toolbox-plugin', async request => {
    try {
      const url = new URL(request.url)
      const name = decodeURIComponent(url.pathname.slice(1))
      if (request.method === 'GET' && !url.port && !url.username && !url.password) {
        const revision = url.searchParams.get('rev')
        const bytes = await manager.readRendererFile(url.hostname, name, revision)
        if (bytes) return respond(bytes, name, Boolean(revision), true)
      }
    } catch { /* 404 */ }
    return new Response(null, { status: 404 })
  })
}
