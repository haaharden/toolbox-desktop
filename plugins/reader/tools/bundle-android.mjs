import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
if (!process.argv[2]) throw Error('Pass the mobile reader assets/reader directory')
const out = resolve(process.argv[2])
await mkdir(out, { recursive: true })
await build({
  entryPoints: ['plugins/reader/src/ui/mobile.tsx'],
  outfile: out + '/reader.js',
  bundle: true,
  minify: true,
  legalComments: 'eof',
  jsx: 'automatic',
  target: 'chrome100',
  define: { 'process.env.NODE_ENV': '"production"' },
})
await writeFile(out + '/LICENSES.txt', await readFile('plugins/reader/THIRD-PARTY.txt'))
