import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import electron from 'electron'
import { build } from 'esbuild'
import { build as buildRenderer } from 'vite'

// Focused runs use current sources without replacing host/dist.
const plansOnly = process.argv.includes('--plans-only')
const todoOnly = process.argv.includes('--todo-only')
const recoveryOnly = process.argv.includes('--recovery-only')
const focused = plansOnly || todoOnly || recoveryOnly
const native = process.argv.includes('--native-windows')
if (focused && native) throw Error('Focused smoke checks require an offscreen window')
const parent = resolve('apps/host/build')
await mkdir(parent, { recursive: true })
const work = await mkdtemp(join(parent, 'electron-smoke-'))
const renderer = join(work, 'renderer')
const preload = name => focused
  ? build({ bundle: true, entryPoints: [`apps/host/src/${name}.ts`], outfile: join(work, name + '.cjs'),
    platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] })
  : cp(`apps/host/dist/${name}.cjs`, join(work, name + '.cjs'))
try {
  await Promise.all([
    preload('focusHudPreload'),
    preload('guardPromptPreload'),
    preload('healthPromptPreload'),
    preload('preload'),
    writeFile(join(work, 'package.json'), JSON.stringify({ name: 'toolbox-electron-smoke', version: '0.3.0', main: 'main.mjs' })),
    build({ bundle: true, entryPoints: ['tests/fixtures/electronSmoke.ts'], outfile: join(work, 'main.mjs'),
      platform: 'node', format: 'esm', target: 'node24', external: ['electron'] }),
    buildRenderer({ configFile: resolve('apps/host/vite.config.ts'), logLevel: 'warn', build: { outDir: renderer }, plugins: focused ? [] : [{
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
  async function smoke(...args) {
    const env = { ...process.env, USERPROFILE: profile, APPDATA: join(profile, 'Roaming'), LOCALAPPDATA: join(profile, 'Local'),
      HOME: profile, TEMP: profile, TMP: profile,
      NODE_ENV: 'test', TOOLBOX_DISABLE_OS_NOTIFICATIONS: '1' }
    delete env.ELECTRON_RUN_AS_NODE
    // The first todo run exercises every domain plus undo timers and the local Dot switch.
    const fullTodo = args.includes('--todo-smoke') && !args.some(arg => arg.startsWith('--relaunch='))
    const timeout = env.TOOLBOX_SMOKE_SCREENSHOT_DIR || fullTodo ? 120_000 : 45_000
    const { stdout, stderr } = await promisify(execFile)(electron, ['--noerrdialogs', '--disable-breakpad', '--user-data-dir=' + profile,
      ...(native ? [] : ['--force-device-scale-factor=1']), work, '--toolbox-smoke',
      ...(native ? ['--native-windows'] : []), ...args], { timeout, windowsHide: true, env })
    if (stdout) process.stdout.write(stdout)
    if (!native && !stdout.includes('Silent windows verified')) throw Error('Missing silent window verification')
    if (args.includes('--toolbox-recovery') && !stdout.includes('Recovery | backup, verification, confirmed restore'))
      throw Error('Recovery smoke exited before completing restore')
    if (stderr) process.stderr.write(stderr)
  }
  if (!focused) {
    await smoke()
    await rm(renderer, { recursive: true, force: true })
    await cp('apps/host/dist/renderer', renderer, { recursive: true })
  }
  if (!native && (!focused || recoveryOnly)) await smoke('--toolbox-recovery')
  if (!plansOnly && !recoveryOnly) {
    // Stage via a separate Node process. The production Electron plugin must
    // import before the first RPC, even if an older writer created data later.
    const file = join(work, 'manual.json')
    const cli = focused ? resolve('tools/toolbox-ctl.mjs') : resolve('apps/host/build/tools/toolbox-ctl.mjs')
    const ctl = async (...args) => {
      const { stdout } = await promisify(execFile)(process.execPath, [cli, 'diet', ...args], {
        windowsHide: true, env: { ...process.env, TOOLBOX_DATA_DIR:join(work, 'todo-userdata', 'plugins', 'todo', 'data') },
      })
      return JSON.parse(stdout)
    }
    const input = ['--source', 'smoke', '--file', file]
    let staged
    if (process.platform === 'win32') {
      await writeFile(file, JSON.stringify({
        title:'虚构手册', markdown:'# 虚构手册\n## 参考资料\n1. [示例](https://example.org/)\n<img src=x onerror=alert(1)>',
        items:[{kind:'ingredient', name:'虚构试验豆'}],
      }))
      staged = await ctl('import', ...input, '--stage')
      if (staged.state !== 'staged') throw Error('Failed to stage isolated manual')
    }
    await smoke('--todo-smoke')
    for (const mode of ['legacy', 'life', 'both']) await smoke('--todo-smoke', '--relaunch=' + mode)
    if (staged) {
      const result = await ctl('verify', ...input)
      if (!result.matches || result.state !== 'applied' || result.ticket !== staged.ticket || result.counts.inserted !== 2)
        throw Error('Staged manual was not received')
      console.log('Diet | encrypted CLI stage, Electron startup receipt and three restarts verified')
    }
  }
  if (!focused) await smoke('--focus-hud-smoke')
  if (!focused && !native) await smoke('--guard-smoke')
  if (!focused && !native) await smoke('--health-smoke')
  if (!native && !recoveryOnly) await smoke('--todo-smoke', '--plan-gestures')
} catch (error) {
  if (error.stdout) process.stdout.write(error.stdout)
  if (error.stderr) process.stderr.write(error.stderr)
  console.error(error.message, { code: error.code, signal: error.signal })
  process.exitCode = 1
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  await rmdir(parent).catch(error => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error })
}
