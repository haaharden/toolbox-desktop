import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import project from '../google-project.json' with { type: 'json' }

// Keep only the registered installed application's exchange parameters in the package.
export async function provisionReaderClient(dist) {
  let json
  if (process.env.TOOLBOX_READER_INSTALLED_CLIENT_FILE) {
    json = await readFile(process.env.TOOLBOX_READER_INSTALLED_CLIENT_FILE, 'utf8')
  } else if (process.platform === 'win32' && process.env.TOOLBOX_RELEASE_BUILD === '1') {
    const encrypted = join(process.env.LOCALAPPDATA, 'ToolboxReader-Dev', 'GoogleDrive', 'windows-oauth.dpapi')
    if (existsSync(encrypted)) {
      const script = 'Add-Type -AssemblyName System.Security; $plain=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:TOOLBOX_READER_BUILD_INPUT),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Write([Text.Encoding]::UTF8.GetString($plain))'
      try {
        json = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          env: { ...process.env, TOOLBOX_READER_BUILD_INPUT: encrypted }, encoding: 'utf8', windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      } catch {
        throw Error('Unable to read the protected Reader desktop OAuth configuration')
      }
    }
  }
  if (!json) return
  let client
  try { client = JSON.parse(json.replace(/^\uFEFF/, '')).installed } catch { throw Error('Invalid Reader installed-app configuration') }
  if (client?.project_id !== project.project || client.client_id !== project.desktop || typeof client.client_secret !== 'string' || !client.client_secret) {
    throw Error('Reader OAuth configuration does not match the registered Windows application')
  }
  await writeFile(join(dist, 'reader-google-client.json'), JSON.stringify({ id: client.client_id, parameter: client.client_secret }), { mode: 0o600 })
}
