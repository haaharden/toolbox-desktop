import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const entry = resolve(root, 'workspace-v2-src/editor/index.ts')
const out = resolve(root, 'workspace-v2/editor.js')

export async function buildEditor() {
  await build({
    entryPoints: [entry],
    outfile: out,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome114'],
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    define: {
      'process.env.NODE_ENV': '"production"',
    },
  })
  const info = await stat(out)
  return { out, size: info.size }
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}` || process.argv[1]?.endsWith('build-editor.mjs')) {
  const { size } = await buildEditor()
  console.log(`Built workspace-v2/editor.js (${(size / 1024).toFixed(1)} KB)`)
}
