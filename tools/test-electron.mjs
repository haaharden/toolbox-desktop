import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import electron from 'electron'
import { build } from 'esbuild'
import { build as buildRenderer } from 'vite'

const parent = resolve('apps/host/build')
await mkdir(parent, { recursive: true })
const work = await mkdtemp(join(parent, 'electron-smoke-'))
const renderer = join(work, 'renderer')
try {
  await Promise.all([
    cp('apps/host/dist/focusHudPreload.cjs', join(work, 'focusHudPreload.cjs')),
    cp('apps/host/dist/preload.cjs', join(work, 'preload.cjs')),
    writeFile(join(work, 'package.json'), JSON.stringify({ name: 'toolbox-electron-smoke', version: '0.3.0', main: 'main.mjs' })),
    build({ bundle: true, entryPoints: ['tests/fixtures/electronSmoke.ts'], outfile: join(work, 'main.mjs'),
      platform: 'node', format: 'esm', target: 'node24', external: ['electron'] }),
    buildRenderer({ configFile: resolve('apps/host/vite.config.ts'), logLevel: 'warn', build: { outDir: renderer }, plugins: [{
      name: 'sample-smoke-registry', enforce: 'pre',
      async load(id) {
        if (id.endsWith('/renderer/styles.css')) return (await readFile(id, 'utf8')) + '\n@source "../../../../tests/fixtures/sample";\n'
      },
      resolveId(id, importer) {
        if (id === './registry' && importer?.endsWith('/PluginSurface.tsx')) return resolve('tests/fixtures/sample/registry.ts')
      },
    }] }),
  ])
  const profile = join(work, 'profile')
  await mkdir(join(profile, 'Desktop', 'Self'), { recursive: true })
  const native = process.argv.includes('--native-windows')
  async function smoke(...args) {
    const env = { ...process.env, USERPROFILE: profile, APPDATA: join(profile, 'Roaming'), LOCALAPPDATA: join(profile, 'Local'),
      NODE_ENV: 'test', TOOLBOX_DISABLE_OS_NOTIFICATIONS: '1' }
    delete env.ELECTRON_RUN_AS_NODE
    const timeout = env.TOOLBOX_SMOKE_SCREENSHOT_DIR ? 120_000 : 45_000
    const { stdout, stderr } = await promisify(execFile)(electron, ['--noerrdialogs', '--disable-breakpad', '--user-data-dir=' + profile,
      ...(native ? [] : ['--force-device-scale-factor=1']), work, '--toolbox-smoke',
      ...(native ? ['--native-windows'] : []), ...args], { timeout, windowsHide: true, env })
    if (stdout) process.stdout.write(stdout)
    if (!native && !stdout.includes('Silent windows verified')) throw Error('Missing silent window verification')
    if (stderr) process.stderr.write(stderr)
  }
  await smoke()
  await rm(renderer, { recursive: true, force: true })
  await cp('apps/host/dist/renderer', renderer, { recursive: true })
  await smoke('--todo-smoke')
  for (const mode of ['legacy', 'life', 'both']) await smoke('--todo-smoke', '--relaunch=' + mode)
  await smoke('--focus-hud-smoke')
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout)
  if (error.stderr) process.stderr.write(error.stderr)
  console.error(error.message, { code: error.code, signal: error.signal })
  process.exitCode = 1
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  await rmdir(parent).catch(error => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error })
}
