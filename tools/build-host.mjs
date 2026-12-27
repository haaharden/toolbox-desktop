import { copyFile, cp, mkdir, rm } from 'node:fs/promises'
import { build } from 'esbuild'
import { provisionGoogleClient } from './provision-google.mjs'

const dist = 'apps/host/dist'
const tools = 'apps/host/build/tools'
await rm(dist, { recursive: true, force: true })
await mkdir(tools, { recursive: true })
await rm(tools + '/skills/toolbox-dot', { recursive: true, force: true })
const options = { bundle: true, platform: 'node', target: 'node24', external: ['electron'], minify: true, sourcemap: true }
await Promise.all([
  copyFile('tools/toolbox-dot.mjs', tools + '/toolbox-dot.mjs'),
  cp('skills/toolbox-dot', tools + '/skills/toolbox-dot', { recursive: true }),
  build({ ...options, minify:false, sourcemap:false, entryPoints:['tools/toolbox-ctl.mjs'],
    outfile: tools + '/toolbox-ctl.mjs', format:'esm', target:'node22' }),
  build({ ...options, entryPoints: ['apps/host/src/main/index.ts'], outfile: dist + '/main.mjs', format: 'esm' }),
  build({ ...options, entryPoints: ['apps/host/src/focusHudPreload.ts'], outfile: dist + '/focusHudPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/guardPromptPreload.ts'], outfile: dist + '/guardPromptPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/healthPromptPreload.ts'], outfile: dist + '/healthPromptPreload.cjs', format: 'cjs' }),
  build({ ...options, entryPoints: ['apps/host/src/preload.ts'], outfile: dist + '/preload.cjs', format: 'cjs' }),
])
await provisionGoogleClient(dist)
await copyFile('apps/host/assets/icon.png', dist + '/icon.png')
