import { spawn } from 'node:child_process'
import { build } from 'esbuild'
import electron from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
const dir = process.env.READER_EVIDENCE
if (!dir) throw Error('Set READER_EVIDENCE to the isolated reader acceptance directory')
const runner = resolve(dir, 'reader-smoke-runner')
await mkdir(runner, { recursive: true })
await writeFile(
  join(runner, 'package.json'),
  JSON.stringify({ name: 'toolbox-reader-smoke', main: 'main.mjs', type: 'module' }),
)
await build({
  entryPoints: ['tests/fixtures/electronReaderSmoke.ts'],
  outfile: join(runner, 'main.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['electron'],
})
await build({
  entryPoints: ['tests/fixtures/readerDocuments.ts'],
  outfile: join(runner, 'document-fixtures.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'ReaderFixtures',
  target: 'chrome100',
})
const child = spawn(electron, [runner, '--toolbox-smoke', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'test' },
})
child.once('exit', (code) => {
  process.exitCode = code ?? 1
})
