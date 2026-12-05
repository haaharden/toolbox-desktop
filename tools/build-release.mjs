import { execFileSync, execSync } from 'node:child_process'
import { verify } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { canonicalPayload } from './bundle-format.mjs'
import { packPlugin } from './pack-plugin.mjs'

const projectDir = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)

function allowMissing(error) {
  if (error.code !== 'ENOENT') throw error
}

export async function stageBaselinePlugins(root, key = process.env.TOOLBOX_SIGNING_KEY, out = join(root, 'build', 'baseline_plugins')) {
  const plugins = join(root, 'plugins')
  const entries = await readdir(plugins, { withFileTypes: true }).catch(allowMissing) ?? []
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })

  const ids = new Set()
  let publicKey
  try {
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      const directory = join(plugins, entry.name)
      if (!(await lstat(join(directory, 'plugin.json')).catch(allowMissing))?.isFile()) continue
      // The packer handles the mobile keystore fallback, including linked worktrees.
      const { signed } = await packPlugin(directory, { key, out, versioned: false })
      const payload = JSON.parse(signed)
      if (ids.has(payload.id)) throw new Error('Duplicate desktop plugin id: ' + payload.id)
      ids.add(payload.id)
      publicKey ??= await readFile(join(root, 'keys', 'plugin-signing-public.pem'))
      if (!verify('sha256', Buffer.from(canonicalPayload(payload)), publicKey, Buffer.from(payload.signature, 'base64'))) {
        throw new Error('Signing key does not match the host public key for plugin ' + payload.id)
      }
      console.log('Signed desktop plugin ' + payload.id + '@' + payload.version)
    }
  } catch (error) {
    await rm(out, { recursive: true, force: true })
    throw error
  }
  if (!ids.size) console.log('No desktop plugin manifests found; building the host alone.')
  return out
}

export async function afterPack({ appOutDir }) {
  await mkdir(join(appOutDir, 'resources', 'baseline_plugins'), { recursive: true })
}

async function buildRelease() {
  const options = { cwd: projectDir, stdio: 'inherit' }
  execSync('npm run build:host', options)
  const baseline = await stageBaselinePlugins(projectDir)
  execFileSync(process.execPath, [
    require.resolve('electron-builder/cli.js'), '--win', '--x64', '--config', 'electron-builder.yml', '--publish', 'never',
  ], options)
  const release = join(projectDir, 'release')
  console.log('Windows installer: ' + join(release, 'ToolboxDesktop-Setup.exe'))
  console.log('Unpacked desktop app: ' + join(release, 'win-unpacked', 'ToolboxDesktop.exe'))
  const standalone = join(release, 'plugins')
  await rm(standalone, { recursive: true, force: true })
  await mkdir(standalone, { recursive: true })
  for (const manifest of await readdir(baseline)) {
    if (!manifest.endsWith('.tbdx.manifest.json')) continue
    const { id, version } = JSON.parse(await readFile(join(baseline, manifest), 'utf8'))
    const versioned = id + '-' + version + '.tbdx'
    await copyFile(join(baseline, id + '.tbdx'), join(standalone, versioned))
    await copyFile(join(baseline, manifest), join(standalone, versioned + '.manifest.json'))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2)
    if (args.length === 0) await buildRelease()
    else if (args.length === 1 && args[0] === '--baseline') {
      await stageBaselinePlugins(projectDir, undefined, join(projectDir, 'apps', 'host', 'dist', 'baseline_plugins'))
    } else throw new Error('Usage: node tools/build-release.mjs [--baseline]')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
