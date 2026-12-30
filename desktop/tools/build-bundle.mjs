import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  ALLOWED_BUNDLE_PATH,
  BUNDLE_ASSET_NAME,
  MIN_SHELL_VERSION,
  packBundleArchive,
  SHELL_ABI,
  unpackAndVerifyBundleArchive,
  verifyArchiveSignature,
} from '../apps/host/src/main/bundle.ts'
import { loadBundleSigningKey, readPinnedPublicKey } from './bundle-signing.mjs'

const desktopRoot = resolve(import.meta.dirname, '..')

export async function collectDistBundleFiles(distDir = join(desktopRoot, 'apps/host/dist')) {
  const files = new Map()
  files.set('app.mjs', await readFile(join(distDir, 'app.mjs')))
  files.set('preload.cjs', await readFile(join(distDir, 'preload.cjs')))
  const rendererDir = join(distDir, 'renderer')
  const names = (await readdir(rendererDir)).sort()
  for (const name of names) {
    const rel = 'renderer/' + name
    if (!ALLOWED_BUNDLE_PATH.test(rel)) continue
    files.set(rel, await readFile(join(rendererDir, name)))
  }
  return files
}

export async function buildSignedBundle({
  outputDir = join(desktopRoot, 'release-next'),
  distDir = join(desktopRoot, 'apps/host/dist'),
  version,
  privateKeyPem,
  publicKeyPem,
} = {}) {
  const resolvedVersion = version ?? JSON.parse(await readFile(join(desktopRoot, 'package.json'), 'utf8')).version
  const privKey = privateKeyPem ?? await loadBundleSigningKey()
  if (!privKey) {
    throw new Error('Configure the publisher Ed25519 signing key before packaging (run: node tools/bundle-signing.mjs --init)')
  }
  const pubKey = publicKeyPem ?? await readPinnedPublicKey()
  const files = await collectDistBundleFiles(distDir)
  const packed = packBundleArchive({
    version: resolvedVersion,
    shellAbi: SHELL_ABI,
    minShellVersion: MIN_SHELL_VERSION,
    files,
    privateKeyPem: privKey,
    quality: 11,
  })
  const descriptor = {
    url: BUNDLE_ASSET_NAME,
    sha512: packed.sha512,
    size: packed.size,
    shellAbi: SHELL_ABI,
    minShellVersion: MIN_SHELL_VERSION,
    signature: packed.signature,
  }
  if (!verifyArchiveSignature(descriptor, resolvedVersion, pubKey)) {
    throw new Error('Self-verification of outer bundle Ed25519 signature failed')
  }
  // Self-verify full decompression, inner Ed25519 signature, and every per-file SHA-256.
  unpackAndVerifyBundleArchive(packed.archive, {
    expectedVersion: resolvedVersion,
    shellVersion: resolvedVersion,
    shellAbi: SHELL_ABI,
    publicKeyPem: pubKey,
  })

  await mkdir(outputDir, { recursive: true })
  const outPath = join(outputDir, BUNDLE_ASSET_NAME)
  await writeFile(outPath, packed.archive)
  await writeFile(outPath + '.sha256', `${packed.sha256}  ${BUNDLE_ASSET_NAME}\n`, 'utf8')
  return {
    path: outPath,
    sha256: packed.sha256,
    fileCount: files.size,
    bundle: descriptor,
  }
}

if (process.argv[1] && import.meta.url === new URL(`file:///${process.argv[1].replaceAll('\\', '/')}`).href) {
  const result = await buildSignedBundle()
  console.log(JSON.stringify({
    file: result.bundle.url,
    size: result.bundle.size,
    fileCount: result.fileCount,
    sha256: result.sha256,
    shellAbi: result.bundle.shellAbi,
    minShellVersion: result.bundle.minShellVersion,
  }))
}
