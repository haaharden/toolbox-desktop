// Run only against a freshly built --dir output. The published NSIS package is unchanged.
import { execFileSync } from 'node:child_process'
import { access, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'apps/host/package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid release version')
const dir = join(root, 'release-next/win-unpacked')
const output = join(root, 'release-next', 'ToolboxNext-' + version + '-win-x64.zip')
const temp = output + '.' + process.pid + '.tmp'
await access(join(dir, 'ToolboxNext.exe'))
await access(join(dir, 'resources/app.asar'))
const notes = `Toolbox Next ${version} · Windows x64
请完整解压，退出旧版后再运行 ToolboxNext.exe。
需要跨设备同步时，在全局设置中连接同一 Google 账号并选择需要同步的分组。
`
await writeFile(join(dir, '首次使用.txt'), '\uFEFF' + notes.replace(/\n/g, '\r\n'))
// Use the built-in Windows ZIP support. Pass paths via environment, never as expressions.
try {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::Open($env:TB_ZIP, 'Create')
    try {
      foreach ($file in [IO.Directory]::EnumerateFiles($env:TB_DIR, '*', 'AllDirectories')) {
        $relative = $file.Substring($env:TB_DIR.Length + 1).Replace('\\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file, "ToolboxNext/$relative") | Out-Null
      }
    } finally { $archive.Dispose() }
  `], { cwd: join(root, 'release-next'), windowsHide: true, stdio: 'inherit',
    env: { ...process.env, TB_ZIP: temp, TB_DIR: dir } })
  await rename(temp, output)
  console.log(output)
} finally {
  await rm(temp, { force: true })
}
