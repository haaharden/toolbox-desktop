import { execFile } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import electron from 'electron'
import { build } from 'esbuild'
import { packPlugin } from './pack-plugin.mjs'

const parent = resolve('apps/host/build')
await mkdir(parent, { recursive: true })
const work = await mkdtemp(join(parent, 'electron-smoke-'))
try {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { format: 'pem', type: 'spki' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
  const key = join(work, 'temporary.pem')
  const signed = join(work, 'signed')
  await writeFile(key, privateKey, { mode: 0o600 })
  await Promise.all([
    packPlugin('tests/fixtures/sample', { key, out: signed }),
    packPlugin('plugins/todo', { key, out: join(work, 'todo-baseline') }),
  ])
  await rm(key)
  await Promise.all([
    cp('apps/host/dist/preload.cjs', join(work, 'preload.cjs')),
    cp('apps/host/dist/renderer', join(work, 'renderer'), { recursive: true }),
    writeFile(join(work, 'package.json'), JSON.stringify({ name: 'toolbox-electron-smoke', main: 'main.mjs' })),
    build({ bundle: true, entryPoints: ['tests/fixtures/electronSmoke.ts'], outfile: join(work, 'main.mjs'),
      platform: 'node', format: 'esm', target: 'node24', external: ['electron', 'yauzl'],
      define: { SMOKE_KEY: JSON.stringify(publicKey) } }),
  ])
  async function smoke(...args) {
    const { stdout, stderr } = await promisify(execFile)(electron, [work, '--silent', '--toolbox-smoke', ...args], { timeout: 30_000, windowsHide: true })
    if (stdout) process.stdout.write(stdout)
    if (stderr) process.stderr.write(stderr)
  }
  await smoke()
  await cp(join(work, 'todo-baseline'), join(work, 'baseline_plugins'), { recursive: true })
  await smoke('--todo-smoke')
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout)
  if (error.stderr) process.stderr.write(error.stderr)
  console.error(error.message)
  process.exitCode = 1
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  await rmdir(parent).catch(error => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error })
}
