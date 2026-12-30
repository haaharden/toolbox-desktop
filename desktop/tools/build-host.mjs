import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { build } from 'esbuild'
import { buildEditor } from './build-editor.mjs'
import { provisionGoogleClient } from './provision-google.mjs'

await buildEditor()
const dist = 'apps/host/dist'
const workspace = 'workspace-v2'
for (const name of ['index.html', 'boot.js', 'workspace.js', 'model.js', 'migration.js', 'editor.js', 'pickers.js', 'workspace.css', 'editor.css']) {
  await stat(workspace + '/' + name)
}
await rm(dist, { recursive: true, force: true })
await mkdir(dist + '/renderer', { recursive: true })
const options = { bundle: true, platform: 'node', target: 'node24', external: ['electron'], minify: true, sourcemap: true }
await Promise.all([
  build({
    ...options,
    entryPoints: ['apps/host/src/main/index.ts'],
    outfile: dist + '/main.mjs',
    format: 'esm',
    external: ['electron', './app.mjs'],
  }),
  build({
    ...options,
    entryPoints: ['apps/host/src/main/workspaceHost.ts'],
    outfile: dist + '/app.mjs',
    format: 'esm',
  }),
  build({
    ...options,
    entryPoints: ['apps/host/src/workspacePreload.ts'],
    outfile: dist + '/preload.cjs',
    format: 'cjs',
  }),
  ...(await readdir(workspace)).filter(name => /^(?:index\.html|[a-z0-9_-]+\.(?:css|js|woff2|svg))$/i.test(name))
    .map(name => copyFile(workspace + '/' + name, dist + '/renderer/' + name)),
])
await provisionGoogleClient(dist)
await copyFile('apps/host/assets/icon.png', dist + '/icon.png')
