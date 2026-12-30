import { generateKeyPairSync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  BUNDLE_ASSET_NAME,
  confirmHealthyBoot,
  extractVerifiedBundle,
  failBootAttempt,
  isFailedBundleVersion,
  MAX_PENDING_BOOT_ATTEMPTS,
  packBundleArchive,
  parseLatestYml,
  pruneObsoleteBundles,
  readBundleStateSync,
  selectBootBundle,
  SHELL_ABI,
  stageBundleForNextBoot,
  unpackAndVerifyBundleArchive,
  verifyArchiveSignature,
  verifyInstalledBundleSync,
} from '../apps/host/src/main/bundle'
import { scratch } from './support'

function makeKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

function sampleFiles(tag = 'v1') {
  return new Map<string, Uint8Array>([
    ['app.mjs', Buffer.from(`export async function launch() { return "${tag}" }\n`)],
    ['preload.cjs', Buffer.from(`// preload ${tag}\n`)],
    ['renderer/index.html', Buffer.from(`<!doctype html><title>${tag}</title>`)],
    ['renderer/workspace.js', Buffer.from(`console.log("${tag}")\n`)],
  ])
}

it('packs, signs, verifies, extracts, and validates a lightweight bundle end-to-end', async () => {
  const keys = makeKeyPair()
  const root = await scratch()
  const packed = packBundleArchive({
    version: '0.2.0',
    shellAbi: SHELL_ABI,
    minShellVersion: '0.1.81',
    files: sampleFiles('0.2.0'),
    privateKeyPem: keys.privateKeyPem,
  })
  const descriptor = {
    url: BUNDLE_ASSET_NAME,
    sha512: packed.sha512,
    size: packed.size,
    shellAbi: SHELL_ABI,
    minShellVersion: '0.1.81',
    signature: packed.signature,
  }
  expect(verifyArchiveSignature(descriptor, '0.2.0', keys.publicKeyPem)).toBe(true)
  expect(verifyArchiveSignature(descriptor, '0.2.1', keys.publicKeyPem)).toBe(false)
  expect(verifyArchiveSignature(descriptor, '0.2.0', makeKeyPair().publicKeyPem)).toBe(false)

  const unpacked = unpackAndVerifyBundleArchive(packed.archive, {
    expectedVersion: '0.2.0',
    shellVersion: '0.1.81',
    shellAbi: SHELL_ABI,
    publicKeyPem: keys.publicKeyPem,
  })
  const targetDir = join(root, '0.2.0')
  await extractVerifiedBundle(unpacked, targetDir)

  const verified = verifyInstalledBundleSync(targetDir, {
    shellVersion: '0.1.81',
    shellAbi: SHELL_ABI,
    expectedVersion: '0.2.0',
    publicKeyPem: keys.publicKeyPem,
  })
  expect(verified.ok).toBe(true)
  if (verified.ok) {
    expect(verified.manifest.version).toBe('0.2.0')
    expect([...verified.allowedRendererFiles].sort()).toEqual(['index.html', 'workspace.js'])
  }
  expect(await readFile(join(targetDir, 'renderer/workspace.js'), 'utf8')).toContain('0.2.0')
})

it('rejects tampered files on disk, wrong signatures, disallowed paths, and incompatible shells', async () => {
  const keys = makeKeyPair()
  const otherKeys = makeKeyPair()
  const root = await scratch()

  expect(() => packBundleArchive({
    version: '0.2.0',
    files: new Map([...sampleFiles(), ['../escape.js', Buffer.from('bad')]]),
    privateKeyPem: keys.privateKeyPem,
  })).toThrow('Disallowed bundle file path')

  expect(() => packBundleArchive({
    version: '0.2.0',
    files: new Map([['app.mjs', Buffer.from('x')]]),
    privateKeyPem: keys.privateKeyPem,
  })).toThrow('Missing required bundle file')

  const packed = packBundleArchive({
    version: '0.2.0',
    shellAbi: SHELL_ABI,
    minShellVersion: '0.1.90',
    files: sampleFiles('0.2.0'),
    privateKeyPem: keys.privateKeyPem,
  })
  expect(() => unpackAndVerifyBundleArchive(packed.archive, {
    expectedVersion: '0.2.0',
    shellVersion: '0.1.90',
    publicKeyPem: otherKeys.publicKeyPem,
  })).toThrow('签名校验失败')

  expect(() => unpackAndVerifyBundleArchive(packed.archive, {
    expectedVersion: '0.2.0',
    shellVersion: '0.1.81',
    publicKeyPem: keys.publicKeyPem,
  })).toThrow('不兼容')

  expect(() => unpackAndVerifyBundleArchive(packed.archive, {
    expectedVersion: '0.2.0',
    shellVersion: '0.1.90',
    shellAbi: SHELL_ABI + 1,
    publicKeyPem: keys.publicKeyPem,
  })).toThrow('不兼容')

  const unpacked = unpackAndVerifyBundleArchive(packed.archive, {
    expectedVersion: '0.2.0',
    shellVersion: '0.1.90',
    publicKeyPem: keys.publicKeyPem,
  })
  const targetDir = join(root, '0.2.0')
  await extractVerifiedBundle(unpacked, targetDir)

  // Tamper 1 byte in extracted app.mjs -> boot verification must fail
  const orig = await readFile(join(targetDir, 'app.mjs'), 'utf8')
  await writeFile(join(targetDir, 'app.mjs'), orig + ' ', 'utf8')
  const tampered = verifyInstalledBundleSync(targetDir, {
    shellVersion: '0.1.90',
    expectedVersion: '0.2.0',
    publicKeyPem: keys.publicKeyPem,
  })
  expect(tampered.ok).toBe(false)
})

it('promotes healthy pending bundle, rolls back crash loops, and yields to newer shell installers', async () => {
  const keys = makeKeyPair()
  const bundleRoot = await scratch()

  async function install(version: string) {
    const packed = packBundleArchive({
      version,
      shellAbi: SHELL_ABI,
      minShellVersion: '0.1.81',
      files: sampleFiles(version),
      privateKeyPem: keys.privateKeyPem,
    })
    const unpacked = unpackAndVerifyBundleArchive(packed.archive, {
      expectedVersion: version,
      shellVersion: '0.1.81',
      publicKeyPem: keys.publicKeyPem,
    })
    await extractVerifiedBundle(unpacked, join(bundleRoot, version))
  }

  await install('0.1.82')
  stageBundleForNextBoot(bundleRoot, '0.1.82')
  const first = selectBootBundle(bundleRoot, { shellVersion: '0.1.81', publicKeyPem: keys.publicKeyPem })
  expect(first).toMatchObject({ source: 'hot', role: 'pending', version: '0.1.82' })
  expect(readBundleStateSync(bundleRoot).pendingAttempts).toBe(1)

  confirmHealthyBoot(bundleRoot, '0.1.82', 'pending')
  expect(readBundleStateSync(bundleRoot)).toEqual({ active: '0.1.82' })

  // Stage 0.1.83 and simulate repeated crashes without health confirmation
  await install('0.1.83')
  stageBundleForNextBoot(bundleRoot, '0.1.83')
  for (let i = 1; i <= MAX_PENDING_BOOT_ATTEMPTS; i++) {
    const c = selectBootBundle(bundleRoot, { shellVersion: '0.1.81', publicKeyPem: keys.publicKeyPem })
    expect(c).toMatchObject({ source: 'hot', role: 'pending', version: '0.1.83' })
    expect(readBundleStateSync(bundleRoot).pendingAttempts).toBe(i)
  }
  // Next boot exceeds MAX_PENDING_BOOT_ATTEMPTS -> auto-rollback to active 0.1.82!
  const rolledBack = selectBootBundle(bundleRoot, { shellVersion: '0.1.81', publicKeyPem: keys.publicKeyPem })
  expect(rolledBack).toMatchObject({ source: 'hot', role: 'active', version: '0.1.82' })
  expect(isFailedBundleVersion(bundleRoot, '0.1.83')).toBe(true)

  // Immediate failBootAttempt on active falls back to builtin
  failBootAttempt(bundleRoot, '0.1.82', 'active')
  expect(selectBootBundle(bundleRoot, { shellVersion: '0.1.81', publicKeyPem: keys.publicKeyPem })).toEqual({
    source: 'builtin',
    version: '0.1.81',
  })

  // Re-activate 0.1.82, then simulate user installing a newer full EXE (shell 0.1.85)
  stageBundleForNextBoot(bundleRoot, '0.1.82')
  selectBootBundle(bundleRoot, { shellVersion: '0.1.81', publicKeyPem: keys.publicKeyPem })
  confirmHealthyBoot(bundleRoot, '0.1.82', 'pending')
  await mkdir(join(bundleRoot, '0.1.80'), { recursive: true })
  const afterExeUpgrade = selectBootBundle(bundleRoot, { shellVersion: '0.1.85', publicKeyPem: keys.publicKeyPem })
  expect(afterExeUpgrade).toEqual({ source: 'builtin', version: '0.1.85', pruneObsolete: true })
  await pruneObsoleteBundles(bundleRoot)
  expect(existsSync(join(bundleRoot, '0.1.82'))).toBe(false)
  expect(existsSync(join(bundleRoot, '0.1.80'))).toBe(false)
})

it('parses extended latest.yml bundle metadata cleanly while preserving installer fields', () => {
  const yml = [
    'version: 0.1.82',
    'files:',
    '  - url: ToolboxNext-Setup.exe',
    '    sha512: ' + 'A'.repeat(86) + '==',
    '    size: 121957296',
    'path: ToolboxNext-Setup.exe',
    'sha512: ' + 'A'.repeat(86) + '==',
    "releaseDate: '2026-12-30T07:30:00.000Z'",
    'bundle:',
    '  url: ToolboxNext-Bundle.tbb',
    '  sha512: ' + 'B'.repeat(86) + '==',
    '  size: 281903',
    '  shellAbi: 1',
    '  minShellVersion: 0.1.81',
    '  signature: sigBase64==',
  ].join('\n')
  const parsed = parseLatestYml(yml)
  expect(parsed.version).toBe('0.1.82')
  expect(parsed.path).toBe('ToolboxNext-Setup.exe')
  expect(parsed.files).toHaveLength(1)
  expect(parsed.bundle).toEqual({
    url: 'ToolboxNext-Bundle.tbb',
    sha512: 'B'.repeat(86) + '==',
    size: 281903,
    shellAbi: 1,
    minShellVersion: '0.1.81',
    signature: 'sigBase64==',
  })
})
