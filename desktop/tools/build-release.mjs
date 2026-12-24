import { execFileSync, execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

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
execFileSync(process.execPath, [
  require.resolve('electron-builder/cli.js'), '--win', '--x64', '--config', 'electron-builder.yml', '--publish', 'never',
  ...(portable ? ['--dir'] : []),
], options)
const release = join(projectDir, 'release-next')
if (portable) await import('./package-portable.mjs')
else {
  await import('./release-manifest.mjs')
  console.log('Windows installer: ' + join(release, 'ToolboxNext-Setup.exe'))
}
console.log('Unpacked desktop app: ' + join(release, 'win-unpacked', 'ToolboxNext.exe'))
