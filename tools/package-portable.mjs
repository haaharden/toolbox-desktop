// Run only against a freshly built --dir output. The published NSIS package is unchanged.
import { execFileSync } from 'node:child_process'
import { access, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'apps/host/package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid release version')
const dir = join(root, 'release-next/win-unpacked')
const output = join(root, 'release-next', 'ToolboxNext-' + version + '-win-x64.zip')
const temp = output + '.' + process.pid + '.tmp'
await access(join(dir, 'ToolboxNext.exe'))
await access(join(dir, 'resources/app.asar'))
await build({ entryPoints: [join(root, 'tools/import-local-data.mjs')], bundle: true,
  platform: 'node', format: 'esm', target: 'node24', outfile: join(dir, 'import-local-data.mjs') })
const launcher = await readFile(join(root, 'tools/Import-and-start.cmd'), 'utf8')
await writeFile(join(dir, 'Import-and-start.cmd'), launcher.replace(/\r?\n/g, '\r\n'), 'ascii')
const notes = `Toolbox Next ${version} · Windows x64
请完整解压，退出旧版后再启动。
从 Toolbox Next 升级时，直接运行 ToolboxNext.exe。已有账号和设置保留，饮食记录与照片会自动移入待办。
首次从 ToolboxDesktop 迁移本机待办、积分、习惯和反思时，请首次运行前双击 Import-and-start.cmd 并按 Y。需已安装 Node.js 24 或以上版本。已有的新版数据目录不会被覆盖。账号、授权和偏好设置需重新配置。
若想全新使用或仅从云端恢复，直接运行 ToolboxNext.exe。
在「待办 → 饮食」查看餐次。需要同步餐照时，在手机和电脑的全局设置中连接同一 Google 账号并选中「饮食与照片」。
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
