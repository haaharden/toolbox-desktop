import { copyFile, rm } from 'node:fs/promises'
import { build } from 'esbuild'
import { provisionReaderClient } from '../plugins/reader/tools/provision-google.mjs'

const dist = 'apps/host/dist'
await rm(dist, { recursive: true, force: true })
const options = { bundle: true, platform: 'node', target: 'node24', external: ['electron'], minify: true, sourcemap: true }
await Promise.all([
  build({ ...options, entryPoints: ['apps/host/src/main/index.ts'], outfile: dist + '/main.mjs', format: 'esm' }),
  build({ ...options, entryPoints: ['apps/host/src/focusHudPreload.ts'], outfile: dist + '/focusHudPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/preload.ts'], outfile: dist + '/preload.cjs', format: 'cjs' }),
])
await provisionReaderClient(dist)
await copyFile('plugins/reader/THIRD-PARTY.txt', dist + '/reader-licenses.txt')
await copyFile('apps/host/assets/icon.png', dist + '/icon.png')
