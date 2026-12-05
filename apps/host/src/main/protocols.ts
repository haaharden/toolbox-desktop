import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { protocol } from 'electron'
import { safeBundlePath } from '../../../../tools/bundle-format.mjs'
import type { PluginManager } from './pluginManager'

export const HOST_PAGE = 'toolbox://host/index.html'

export function registerSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'toolbox', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    { scheme: 'toolbox-plugin', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ])
}

const types: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', json: 'application/json', png: 'image/png', svg: 'image/svg+xml',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', woff2: 'font/woff2',
}
const hostCsp = "default-src 'none'; script-src 'self' toolbox-plugin:; style-src 'self' toolbox-plugin:; img-src 'self' toolbox-plugin: data:; font-src 'self' toolbox-plugin:; connect-src toolbox-plugin:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
const pluginCsp = "default-src 'none'; script-src 'none'; sandbox"

function respond(bytes: Buffer, name: string, plugin = false) {
  const ext = name.split('.').at(-1)!.toLowerCase()
  return new Response(new Uint8Array(bytes), { headers: {
    'Content-Type': plugin && ext === 'html' ? 'application/octet-stream' : types[ext] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': plugin ? pluginCsp : hostCsp,
    'Cache-Control': plugin ? 'no-store' : 'no-cache',
    ...(plugin && { 'Access-Control-Allow-Origin': 'toolbox://host' }),
  } })
}

export function installProtocols(manager: PluginManager, renderer: string) {
  protocol.handle('toolbox', async request => {
    const url = new URL(request.url)
    const name = url.pathname.slice(1)
    if (request.method === 'GET' && url.host === 'host' && safeBundlePath(name)
      && (name === 'index.html' || name.startsWith('assets/'))) {
      try { return respond(await readFile(join(renderer, name)), name) } catch { /* 404 */ }
    }
    return new Response(null, { status: 404 })
  })
  protocol.handle('toolbox-plugin', async request => {
    try {
      const url = new URL(request.url)
      const name = decodeURIComponent(url.pathname.slice(1))
      if (request.method === 'GET' && !url.port && !url.username && !url.password) {
        const bytes = await manager.readRendererFile(url.hostname, name, url.searchParams.get('rev'))
        if (bytes) return respond(bytes, name, true)
      }
    } catch { /* 404 */ }
    return new Response(null, { status: 404 })
  })
}
