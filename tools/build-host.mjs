import { copyFile, rm } from 'node:fs/promises'
import { build } from 'esbuild'
import { provisionGoogleClient } from './provision-google.mjs'

const dist = 'apps/host/dist'
await rm(dist, { recursive: true, force: true })
const options = { bundle: true, platform: 'node', target: 'node24', external: ['electron'], minify: true, sourcemap: true }
await Promise.all([
  build({ ...options, minify:false, sourcemap:false, entryPoints:['tools/toolbox-ctl.mjs'],
    outfile: 'apps/host/build/tools/toolbox-ctl.mjs', format:'esm', target:'node22' }),
  build({ ...options, entryPoints: ['apps/host/src/main/index.ts'], outfile: dist + '/main.mjs', format: 'esm' }),
  build({ ...options, entryPoints: ['apps/host/src/focusHudPreload.ts'], outfile: dist + '/focusHudPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/guardPromptPreload.ts'], outfile: dist + '/guardPromptPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/healthPromptPreload.ts'], outfile: dist + '/healthPromptPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/preload.ts'], outfile: dist + '/preload.cjs', format: 'cjs' }),
])
await provisionGoogleClient(dist)
await copyFile('apps/host/assets/icon.png', dist + '/icon.png')
