import { execFileSync, execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadBundleSigningKey } from './bundle-signing.mjs'

const projectDir = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const options = { cwd: projectDir, windowsHide: true, stdio: 'inherit', env: { ...process.env } }
const portable = process.argv.includes('--portable')

console.log('Running typecheck and unit tests before packaging the Windows release')
execSync('npm run typecheck', options)
execSync('npm test', options)
options.env.TOOLBOX_RELEASE_BUILD = '1'
execSync('npm run build', options)
if (!existsSync(join(projectDir, 'apps/host/dist/google-client.json'))) {
  throw new Error('Configure the publisher’s registered Google desktop OAuth client before packaging')
}
if (!portable && !await loadBundleSigningKey()) {
  throw new Error('Configure the publisher Ed25519 bundle signing key before packaging (node tools/bundle-signing.mjs --init)')
}
execFileSync(process.execPath, [
  require.resolve('electron-builder/cli.js'), '--win', '--x64', '--config', 'electron-builder.yml', '--publish', 'never',
  ...(portable ? ['--dir'] : []),
], options)
const release = join(projectDir, 'release-next')
if (portable) await import('./package-portable.mjs')
else {
  await import('./release-manifest.mjs')
  console.log('Windows installer: ' + join(release, 'ToolboxNext-Setup.exe'))
  console.log('Windows lightweight bundle: ' + join(release, 'ToolboxNext-Bundle.tbb'))
}
console.log('Unpacked desktop app: ' + join(release, 'win-unpacked', 'ToolboxNext.exe'))
