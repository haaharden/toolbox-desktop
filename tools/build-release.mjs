import { execFileSync, execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectDir = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const options = { cwd: projectDir, stdio: 'inherit' }

console.log('Running typecheck and unit tests before packaging the Windows release')
execSync('npm run typecheck', options)
execSync('npm test', options)
execSync('npm run build', options)
execFileSync(process.execPath, [
  require.resolve('electron-builder/cli.js'), '--win', '--x64', '--config', 'electron-builder.yml', '--publish', 'never',
], options)
const release = join(projectDir, 'release')
console.log('Windows installer: ' + join(release, 'ToolboxDesktop-Setup.exe'))
console.log('Unpacked desktop app: ' + join(release, 'win-unpacked', 'ToolboxDesktop.exe'))
