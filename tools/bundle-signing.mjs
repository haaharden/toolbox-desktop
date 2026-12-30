import { execFileSync } from 'node:child_process'
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const desktopRoot = resolve(import.meta.dirname, '..')
const publicKeyFile = join(desktopRoot, 'apps/host/src/main/bundle-public-key.json')
const keyId = 'toolbox-ed25519-v1'

export function defaultDpapiKeyPath() {
  if (!process.env.LOCALAPPDATA) return ''
  return join(process.env.LOCALAPPDATA, 'ToolboxNext-Dev', 'BundleSigning', 'ed25519-private.dpapi')
}

function protectDpapi(plainText, targetFile) {
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $bytes = [Text.Encoding]::UTF8.GetBytes($env:TOOLBOX_KEY_PLAIN)
    $enc = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes($env:TOOLBOX_KEY_OUT, $enc)
  `
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, TOOLBOX_KEY_PLAIN: plainText, TOOLBOX_KEY_OUT: targetFile },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function unprotectDpapi(sourceFile) {
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $plain = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:TOOLBOX_KEY_IN), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    [Console]::Write([Text.Encoding]::UTF8.GetString($plain))
  `
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, TOOLBOX_KEY_IN: sourceFile },
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

export async function readPinnedPublicKey() {
  const raw = JSON.parse(await readFile(publicKeyFile, 'utf8'))
  if (typeof raw?.publicKey !== 'string' || !raw.publicKey.includes('BEGIN PUBLIC KEY')) {
    throw new Error('Missing or invalid pinned Ed25519 public key in bundle-public-key.json')
  }
  return raw.publicKey
}

export async function loadBundleSigningKey() {
  let privateKeyPem = ''
  if (process.env.TOOLBOX_BUNDLE_SIGNING_KEY_FILE) {
    privateKeyPem = await readFile(process.env.TOOLBOX_BUNDLE_SIGNING_KEY_FILE, 'utf8')
  } else if (process.platform === 'win32') {
    const encrypted = defaultDpapiKeyPath()
    if (encrypted && existsSync(encrypted)) {
      try {
        privateKeyPem = unprotectDpapi(encrypted)
      } catch {
        throw new Error('Unable to read DPAPI-protected bundle signing key')
      }
    }
  }
  if (!privateKeyPem) return null
  const privateKey = createPrivateKey(privateKeyPem)
  const derivedPub = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString().trim()
  const pinnedPub = (await readPinnedPublicKey()).trim()
  if (derivedPub !== pinnedPub) {
    throw new Error('Bundle signing private key does not match apps/host/src/main/bundle-public-key.json')
  }
  return privateKeyPem
}

async function initKeyPair(force) {
  if (process.platform !== 'win32') {
    throw new Error('DPAPI key initialization is supported on Windows only')
  }
  const target = defaultDpapiKeyPath()
  if (!target) throw new Error('LOCALAPPDATA is not set')
  if (existsSync(target) && !force) {
    const existingPrivate = unprotectDpapi(target)
    const derivedPub = createPublicKey(createPrivateKey(existingPrivate))
      .export({ type: 'spki', format: 'pem' }).toString().replace(/\r\n/g, '\n')
    await writeFile(publicKeyFile, JSON.stringify({ keyId, publicKey: derivedPub }, null, 2) + '\n', 'utf8')
    console.log('Reused existing DPAPI signing key and synced public key:', publicKeyFile)
    return
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString().replace(/\r\n/g, '\n')
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\r\n/g, '\n')
  await mkdir(dirname(target), { recursive: true })
  protectDpapi(privPem, target)
  await writeFile(publicKeyFile, JSON.stringify({ keyId, publicKey: pubPem }, null, 2) + '\n', 'utf8')
  console.log('Generated Ed25519 signing key pair:')
  console.log('  DPAPI private key:', target)
  console.log('  Pinned public key:', publicKeyFile)
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replaceAll('\\', '/')}`).href) {
  if (process.argv.includes('--init')) {
    await initKeyPair(process.argv.includes('--force'))
  } else {
    throw new Error('Usage: node tools/bundle-signing.mjs --init [--force]')
  }
}
