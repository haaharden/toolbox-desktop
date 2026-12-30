import { createHash, randomBytes, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants } from 'node:zlib'
import pinnedKey from './bundle-public-key.json' with { type: 'json' }
import shellContract from './shell-contract.json' with { type: 'json' }

export const SHELL_ABI: number = shellContract.shellAbi
export const MIN_SHELL_VERSION: string = shellContract.minShellVersion
export const BUNDLE_PUBLIC_KEY_PEM: string = pinnedKey.publicKey
export const BUNDLE_ASSET_NAME = 'ToolboxNext-Bundle.tbb'
export const BUNDLE_MAGIC = Buffer.from('TBB1', 'ascii')
export const MAX_BUNDLE_ARCHIVE_BYTES = 16 * 1024 * 1024
export const MAX_BUNDLE_UNPACKED_BYTES = 32 * 1024 * 1024
export const MAX_BUNDLE_FILES = 64
export const MAX_PENDING_BOOT_ATTEMPTS = 2
export const ALLOWED_BUNDLE_PATH = /^(?:app\.mjs|preload\.cjs|renderer\/(?:index\.html|[a-z0-9_-]+\.(?:js|css|woff2|svg)))$/i
export const REQUIRED_BUNDLE_FILES = ['app.mjs', 'preload.cjs', 'renderer/index.html'] as const
const SAFE_VERSION_DIR = /^[0-9A-Za-z._-]+$/
const SHA256_HEX = /^[a-f0-9]{64}$/
const SHA512_B64 = /^[A-Za-z0-9+/]{86}==$/

export interface ParsedSemver {
  major: number
  minor: number
  patch: number
  pre: string[]
}

export function parseSemver(raw: string): ParsedSemver | null {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(raw.trim())
  if (!m) return null
  const major = Number(m[1]), minor = Number(m[2]), patch = Number(m[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null
  const pre = m[4] ? m[4].split('.') : []
  if (pre.some(id => !id || /^0\d+$/.test(id))) return null
  return { major, minor, patch, pre }
}

export function compareSemver(aRaw: string, bRaw: string): number | null {
  const a = parseSemver(aRaw), b = parseSemver(bRaw)
  if (!a || !b) return null
  if (a.major !== b.major) return a.major > b.major ? 1 : -1
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1
  if (!a.pre.length && !b.pre.length) return 0
  if (!a.pre.length) return 1
  if (!b.pre.length) return -1
  const len = Math.max(a.pre.length, b.pre.length)
  for (let i = 0; i < len; i++) {
    const ai = a.pre[i], bi = b.pre[i]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    if (ai === bi) continue
    const aNum = /^\d+$/.test(ai), bNum = /^\d+$/.test(bi)
    if (aNum && bNum) return Number(ai) > Number(bi) ? 1 : -1
    if (aNum !== bNum) return aNum ? -1 : 1
    return ai > bi ? 1 : -1
  }
  return 0
}

export function gtSemver(aRaw: string, bRaw: string): boolean {
  return compareSemver(aRaw, bRaw) === 1
}

export function gteSemver(aRaw: string, bRaw: string): boolean {
  const cmp = compareSemver(aRaw, bRaw)
  return cmp === 1 || cmp === 0
}

export interface BundleManifest {
  format: 1
  version: string
  shellAbi: number
  minShellVersion: string
  files: Record<string, string>
}

export interface BundleArchiveDescriptor {
  url: string
  sha512: string
  size: number
  shellAbi: number
  minShellVersion: string
  signature: string
}

export interface ParsedLatestYml {
  version?: string
  path?: string
  sha512?: string
  files?: Array<{ url?: string; sha512?: string }>
  bundle?: Partial<BundleArchiveDescriptor>
}

function unquoteYaml(raw: string): string {
  const s = raw.trim()
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replaceAll("''", "'")
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\(["\\])/g, '$1')
  return s
}

export function parseLatestYml(source: string): ParsedLatestYml {
  const out: ParsedLatestYml = {}
  let section: 'root' | 'files' | 'bundle' = 'root'
  let cur: { url?: string; sha512?: string } | null = null
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '')
    if (!line.trim() || /^\s*#/.test(line)) continue
    const top = /^([A-Za-z0-9_]+):(.*)$/.exec(line)
    if (top) {
      section = 'root'
      cur = null
      const [, key, rest] = top
      if (key === 'files') {
        out.files = []
        section = 'files'
      } else if (key === 'bundle') {
        out.bundle = {}
        section = 'bundle'
      } else if (key === 'version' || key === 'path' || key === 'sha512') {
        out[key] = unquoteYaml(rest!)
      }
      continue
    }
    if (section === 'files' && out.files) {
      const itemStart = /^\s+-\s+([A-Za-z0-9_]+):(.*)$/.exec(line)
      if (itemStart) {
        cur = {}
        out.files.push(cur)
        const [, k, v] = itemStart
        if (k === 'url' || k === 'sha512') cur[k] = unquoteYaml(v!)
        continue
      }
      const itemProp = /^\s+([A-Za-z0-9_]+):(.*)$/.exec(line)
      if (itemProp && cur) {
        const [, k, v] = itemProp
        if (k === 'url' || k === 'sha512') cur[k] = unquoteYaml(v!)
      }
    } else if (section === 'bundle' && out.bundle) {
      const prop = /^\s+([A-Za-z0-9_]+):(.*)$/.exec(line)
      if (!prop) continue
      const [, k, rawVal] = prop
      const val = unquoteYaml(rawVal!)
      if (k === 'url' || k === 'sha512' || k === 'minShellVersion' || k === 'signature') {
        out.bundle[k] = val
      } else if (k === 'size' || k === 'shellAbi') {
        const num = Number(val)
        if (Number.isSafeInteger(num)) out.bundle[k] = num
      }
    }
  }
  return out
}

export interface BundleState {
  active?: string
  pending?: string
  pendingAttempts?: number
  failed?: string[]
}

export type BootCandidate =
  | {
      source: 'hot'
      role: 'pending' | 'active'
      version: string
      dir: string
      manifest: BundleManifest
      allowedRendererFiles: ReadonlySet<string>
    }
  | {
      source: 'builtin'
      version: string
      pruneObsolete?: boolean
    }

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function sha512Base64(bytes: Uint8Array): string {
  return createHash('sha512').update(bytes).digest('base64')
}

export function isValidSha512Base64(value: unknown): value is string {
  return typeof value === 'string' && SHA512_B64.test(value) && Buffer.from(value, 'base64').toString('base64') === value
}

export function archiveSigningPayload(meta: {
  version: string
  shellAbi: number
  minShellVersion: string
  url: string
  size: number
  sha512: string
}): Buffer {
  return Buffer.from(
    [
      'toolbox-next-bundle-archive-v1',
      `version:${meta.version}`,
      `shellAbi:${meta.shellAbi}`,
      `minShellVersion:${meta.minShellVersion}`,
      `url:${meta.url}`,
      `size:${meta.size}`,
      `sha512:${meta.sha512}`,
    ].join('\n') + '\n',
    'utf8',
  )
}

export function manifestSigningPayload(manifestBytes: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from('toolbox-next-bundle-manifest-v1\n', 'utf8'), Buffer.from(manifestBytes)])
}

export function signEd25519(payload: Uint8Array, privateKeyPem: string): string {
  return cryptoSign(null, Buffer.from(payload), privateKeyPem).toString('base64')
}

export function verifyEd25519(payload: Uint8Array, signatureBase64: string, publicKeyPem = BUNDLE_PUBLIC_KEY_PEM): boolean {
  if (typeof signatureBase64 !== 'string' || !signatureBase64.trim()) return false
  try {
    const trimmed = signatureBase64.trim()
    const sig = Buffer.from(trimmed, 'base64')
    if (sig.length !== 64 || sig.toString('base64') !== trimmed) return false
    return cryptoVerify(null, Buffer.from(payload), publicKeyPem, sig)
  } catch {
    return false
  }
}

export function verifyArchiveSignature(
  bundle: BundleArchiveDescriptor,
  version: string,
  publicKeyPem = BUNDLE_PUBLIC_KEY_PEM,
): boolean {
  if (bundle.url !== BUNDLE_ASSET_NAME) return false
  if (!Number.isSafeInteger(bundle.size) || bundle.size <= 0 || bundle.size > MAX_BUNDLE_ARCHIVE_BYTES) return false
  if (!Number.isSafeInteger(bundle.shellAbi) || bundle.shellAbi <= 0) return false
  if (!parseSemver(version) || !parseSemver(bundle.minShellVersion)) return false
  if (!isValidSha512Base64(bundle.sha512)) return false
  return verifyEd25519(
    archiveSigningPayload({
      version,
      shellAbi: bundle.shellAbi,
      minShellVersion: bundle.minShellVersion,
      url: bundle.url,
      size: bundle.size,
      sha512: bundle.sha512,
    }),
    bundle.signature,
    publicKeyPem,
  )
}

export function isShellCompatible(
  bundle: { shellAbi: number; minShellVersion: string },
  shellVersion: string,
  shellAbi = SHELL_ABI,
): boolean {
  return bundle.shellAbi === shellAbi && gteSemver(shellVersion, bundle.minShellVersion)
}

export function parseBundleManifest(rawBytes: Uint8Array): BundleManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(rawBytes).toString('utf8'))
  } catch {
    throw new Error('轻量更新清单格式无效')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('轻量更新清单格式无效')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.format !== 1) throw new Error('不支持的轻量更新清单版本')
  if (typeof obj.version !== 'string' || !SAFE_VERSION_DIR.test(obj.version) || !parseSemver(obj.version)) {
    throw new Error('轻量更新版本号无效')
  }
  if (typeof obj.shellAbi !== 'number' || !Number.isSafeInteger(obj.shellAbi) || obj.shellAbi <= 0) {
    throw new Error('轻量更新运行环境版本无效')
  }
  if (typeof obj.minShellVersion !== 'string' || !parseSemver(obj.minShellVersion)) {
    throw new Error('轻量更新最低壳版本无效')
  }
  if (!obj.files || typeof obj.files !== 'object' || Array.isArray(obj.files)) {
    throw new Error('轻量更新文件清单无效')
  }
  const entries = Object.entries(obj.files as Record<string, unknown>)
  if (entries.length === 0 || entries.length > MAX_BUNDLE_FILES) {
    throw new Error('轻量更新文件数量超出限制')
  }
  const files: Record<string, string> = {}
  for (const [relPath, hash] of entries) {
    if (!ALLOWED_BUNDLE_PATH.test(relPath) || typeof hash !== 'string' || !SHA256_HEX.test(hash)) {
      throw new Error('轻量更新包含不受支持的文件或无效校验和')
    }
    files[relPath] = hash
  }
  for (const required of REQUIRED_BUNDLE_FILES) {
    if (!(required in files)) throw new Error('轻量更新缺少必需文件: ' + required)
  }
  return {
    format: 1,
    version: obj.version,
    shellAbi: obj.shellAbi,
    minShellVersion: obj.minShellVersion,
    files,
  }
}

export function rendererFilesFromManifest(manifest: BundleManifest): ReadonlySet<string> {
  const out = new Set<string>()
  for (const relPath of Object.keys(manifest.files)) {
    if (relPath.startsWith('renderer/')) out.add(relPath.slice('renderer/'.length))
  }
  return out
}

export function packBundleArchive(input: {
  version: string
  shellAbi?: number
  minShellVersion?: string
  files: Map<string, Uint8Array> | Record<string, Uint8Array>
  privateKeyPem: string
  quality?: number
}): {
  archive: Buffer
  sha512: string
  sha256: string
  size: number
  signature: string
  manifest: BundleManifest
  manifestBytes: Buffer
  manifestSig: string
} {
  const shellAbi = input.shellAbi ?? SHELL_ABI
  const minShellVersion = input.minShellVersion ?? MIN_SHELL_VERSION
  if (!SAFE_VERSION_DIR.test(input.version) || !parseSemver(input.version)) {
    throw new Error('Invalid bundle version: ' + input.version)
  }
  const entries = input.files instanceof Map ? [...input.files.entries()] : Object.entries(input.files)
  if (entries.length === 0 || entries.length > MAX_BUNDLE_FILES) {
    throw new Error('Invalid bundle file count: ' + entries.length)
  }
  const sorted = entries
    .map(([path, data]) => [path.replaceAll('\\', '/'), Buffer.from(data)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const fileHashes: Record<string, string> = {}
  for (const [relPath, bytes] of sorted) {
    if (!ALLOWED_BUNDLE_PATH.test(relPath)) throw new Error('Disallowed bundle file path: ' + relPath)
    fileHashes[relPath] = sha256Hex(bytes)
  }
  for (const required of REQUIRED_BUNDLE_FILES) {
    if (!(required in fileHashes)) throw new Error('Missing required bundle file: ' + required)
  }
  const manifest: BundleManifest = {
    format: 1,
    version: input.version,
    shellAbi,
    minShellVersion,
    files: fileHashes,
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  const manifestSig = signEd25519(manifestSigningPayload(manifestBytes), input.privateKeyPem)
  const sigBytes = Buffer.from(manifestSig, 'utf8')

  const header = Buffer.alloc(12)
  BUNDLE_MAGIC.copy(header, 0)
  header.writeUInt32BE(manifestBytes.length, 4)
  header.writeUInt32BE(sigBytes.length, 8)
  const chunks: Buffer[] = [header, manifestBytes, sigBytes]
  for (const [, bytes] of sorted) {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(bytes.length, 0)
    chunks.push(len, bytes)
  }
  const raw = Buffer.concat(chunks)
  if (raw.length > MAX_BUNDLE_UNPACKED_BYTES) {
    throw new Error('Unpacked bundle exceeds size limit')
  }
  const quality = input.quality ?? 11
  const archive = brotliCompressSync(raw, {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: quality },
  })
  if (archive.length > MAX_BUNDLE_ARCHIVE_BYTES) {
    throw new Error('Compressed bundle exceeds size limit')
  }
  const sha512 = sha512Base64(archive)
  const sha256 = sha256Hex(archive)
  const signature = signEd25519(
    archiveSigningPayload({
      version: input.version,
      shellAbi,
      minShellVersion,
      url: BUNDLE_ASSET_NAME,
      size: archive.length,
      sha512,
    }),
    input.privateKeyPem,
  )
  return { archive, sha512, sha256, size: archive.length, signature, manifest, manifestBytes, manifestSig }
}

export function unpackAndVerifyBundleArchive(
  archiveBytes: Uint8Array,
  options: {
    expectedVersion: string
    shellVersion: string
    shellAbi?: number
    publicKeyPem?: string
  },
): {
  manifest: BundleManifest
  manifestBytes: Buffer
  manifestSig: string
  files: Map<string, Buffer>
} {
  if (archiveBytes.byteLength === 0 || archiveBytes.byteLength > MAX_BUNDLE_ARCHIVE_BYTES) {
    throw new Error('轻量更新包大小无效')
  }
  let raw: Buffer
  try {
    raw = brotliDecompressSync(archiveBytes, { maxOutputLength: MAX_BUNDLE_UNPACKED_BYTES })
  } catch {
    throw new Error('轻量更新包解压失败或超出大小限制')
  }
  if (raw.length < 12 || !raw.subarray(0, 4).equals(BUNDLE_MAGIC)) {
    throw new Error('轻量更新包格式无效')
  }
  const manifestLen = raw.readUInt32BE(4)
  const sigLen = raw.readUInt32BE(8)
  let offset = 12
  if (manifestLen === 0 || sigLen === 0 || offset + manifestLen + sigLen > raw.length) {
    throw new Error('轻量更新包头部损坏')
  }
  const manifestBytes = Buffer.from(raw.subarray(offset, offset + manifestLen))
  offset += manifestLen
  const manifestSig = raw.subarray(offset, offset + sigLen).toString('utf8').trim()
  offset += sigLen

  const publicKeyPem = options.publicKeyPem ?? BUNDLE_PUBLIC_KEY_PEM
  if (!verifyEd25519(manifestSigningPayload(manifestBytes), manifestSig, publicKeyPem)) {
    throw new Error('轻量更新包签名校验失败')
  }
  const manifest = parseBundleManifest(manifestBytes)
  if (manifest.version !== options.expectedVersion) {
    throw new Error('轻量更新包版本与发布标签不匹配')
  }
  if (!isShellCompatible(manifest, options.shellVersion, options.shellAbi ?? SHELL_ABI)) {
    throw new Error('当前运行环境不兼容此轻量更新，请使用完整安装包')
  }

  const sortedPaths = Object.keys(manifest.files).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const files = new Map<string, Buffer>()
  for (const relPath of sortedPaths) {
    if (offset + 4 > raw.length) throw new Error('轻量更新包内容截断')
    const size = raw.readUInt32BE(offset)
    offset += 4
    if (offset + size > raw.length) throw new Error('轻量更新包内容截断')
    const bytes = Buffer.from(raw.subarray(offset, offset + size))
    offset += size
    if (sha256Hex(bytes) !== manifest.files[relPath]) {
      throw new Error('轻量更新包文件摘要校验失败: ' + relPath)
    }
    files.set(relPath, bytes)
  }
  if (offset !== raw.length) {
    throw new Error('轻量更新包包含未声明的冗余数据')
  }
  return { manifest, manifestBytes, manifestSig, files }
}

export async function extractVerifiedBundle(
  unpacked: { manifest: BundleManifest; manifestBytes: Buffer; manifestSig: string; files: Map<string, Buffer> },
  targetDir: string,
): Promise<void> {
  const parent = dirname(targetDir)
  await mkdir(parent, { recursive: true })
  const stageDir = join(parent, `.extract-${unpacked.manifest.version}-${randomBytes(4).toString('hex')}`)
  await mkdir(join(stageDir, 'renderer'), { recursive: true })
  try {
    await writeFile(join(stageDir, 'manifest.json'), unpacked.manifestBytes)
    await writeFile(join(stageDir, 'manifest.sig'), unpacked.manifestSig + '\n', 'utf8')
    for (const [relPath, bytes] of unpacked.files) {
      const dest = join(stageDir, ...relPath.split('/'))
      await writeFile(dest, bytes)
    }
    await rm(targetDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }).catch(() => {})
    await renameWithRetry(stageDir, targetDir)
  } catch (error) {
    await rm(stageDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }).catch(() => {})
    throw error
  }
}

async function renameWithRetry(from: string, to: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (attempt < 4 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1)))
        continue
      }
      throw error
    }
  }
}

export function verifyInstalledBundleSync(
  bundleDir: string,
  options: {
    shellVersion: string
    shellAbi?: number
    expectedVersion?: string
    publicKeyPem?: string
    requireNewerThanShell?: boolean
  },
): { ok: true; manifest: BundleManifest; allowedRendererFiles: ReadonlySet<string> } | { ok: false; reason: string } {
  try {
    const manifestPath = join(bundleDir, 'manifest.json')
    const sigPath = join(bundleDir, 'manifest.sig')
    if (!existsSync(manifestPath) || !existsSync(sigPath)) {
      return { ok: false, reason: 'missing manifest or signature' }
    }
    const manifestBytes = readFileSync(manifestPath)
    const manifestSig = readFileSync(sigPath, 'utf8').trim()
    const publicKeyPem = options.publicKeyPem ?? BUNDLE_PUBLIC_KEY_PEM
    if (!verifyEd25519(manifestSigningPayload(manifestBytes), manifestSig, publicKeyPem)) {
      return { ok: false, reason: 'invalid signature' }
    }
    const manifest = parseBundleManifest(manifestBytes)
    if (options.expectedVersion && manifest.version !== options.expectedVersion) {
      return { ok: false, reason: 'version mismatch' }
    }
    if (options.requireNewerThanShell !== false && !gtSemver(manifest.version, options.shellVersion)) {
      return { ok: false, reason: 'bundle not newer than shell' }
    }
    if (!isShellCompatible(manifest, options.shellVersion, options.shellAbi ?? SHELL_ABI)) {
      return { ok: false, reason: 'incompatible shell' }
    }
    for (const [relPath, expectedHash] of Object.entries(manifest.files)) {
      const filePath = join(bundleDir, ...relPath.split('/'))
      const bytes = readFileSync(filePath)
      if (sha256Hex(bytes) !== expectedHash) {
        return { ok: false, reason: 'hash mismatch: ' + relPath }
      }
    }
    return { ok: true, manifest, allowedRendererFiles: rendererFilesFromManifest(manifest) }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

function stateFilePath(bundleRoot: string) {
  return join(bundleRoot, 'state.json')
}

export function readBundleStateSync(bundleRoot: string): BundleState {
  try {
    const raw = JSON.parse(readFileSync(stateFilePath(bundleRoot), 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const obj = raw as Record<string, unknown>
    const validVer = (v: unknown) => typeof v === 'string' && SAFE_VERSION_DIR.test(v) && parseSemver(v) !== null ? v : undefined
    const failed = Array.isArray(obj.failed)
      ? obj.failed.filter((v): v is string => validVer(v) !== undefined).slice(-10)
      : undefined
    const out: BundleState = {}
    const active = validVer(obj.active)
    const pending = validVer(obj.pending)
    if (active) out.active = active
    if (pending) out.pending = pending
    if (typeof obj.pendingAttempts === 'number' && Number.isInteger(obj.pendingAttempts) && obj.pendingAttempts >= 0) {
      out.pendingAttempts = obj.pendingAttempts
    }
    if (failed && failed.length) out.failed = failed
    return out
  } catch {
    return {}
  }
}

function writeBundleStateSync(bundleRoot: string, state: BundleState) {
  mkdirSync(bundleRoot, { recursive: true })
  const target = stateFilePath(bundleRoot)
  const tmp = `${target}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
  try {
    renameSync(tmp, target)
  } catch {
    try {
      writeFileSync(target, JSON.stringify(state, null, 2) + '\n', 'utf8')
    } finally {
      try { rmSync(tmp, { force: true }) } catch { /* ignore */ }
    }
  }
}

function addFailed(state: BundleState, version: string): string[] {
  const list = (state.failed ?? []).filter(v => v !== version)
  list.push(version)
  return list.slice(-10)
}

export function isFailedBundleVersion(bundleRoot: string, version: string): boolean {
  const state = readBundleStateSync(bundleRoot)
  return (state.failed ?? []).includes(version)
}

export function stageBundleForNextBoot(bundleRoot: string, version: string): BundleState {
  if (!SAFE_VERSION_DIR.test(version) || !parseSemver(version)) {
    throw new Error('Invalid bundle version: ' + version)
  }
  const state = readBundleStateSync(bundleRoot)
  const next: BundleState = {
    ...(state.active ? { active: state.active } : {}),
    pending: version,
    pendingAttempts: 0,
    ...(state.failed?.filter(v => v !== version).length
      ? { failed: state.failed.filter(v => v !== version) }
      : {}),
  }
  writeBundleStateSync(bundleRoot, next)
  return next
}

export function selectBootBundle(
  bundleRoot: string,
  options: { shellVersion: string; shellAbi?: number; publicKeyPem?: string },
): BootCandidate {
  const state = readBundleStateSync(bundleRoot)
  let dirty = false
  let pruneObsolete = false

  if (state.pending) {
    if (!gtSemver(state.pending, options.shellVersion)) {
      delete state.pending
      delete state.pendingAttempts
      dirty = true
      pruneObsolete = true
    } else if ((state.pendingAttempts ?? 0) >= MAX_PENDING_BOOT_ATTEMPTS) {
      state.failed = addFailed(state, state.pending)
      delete state.pending
      delete state.pendingAttempts
      dirty = true
      pruneObsolete = true
    } else {
      const dir = join(bundleRoot, state.pending)
      const check = verifyInstalledBundleSync(dir, {
        shellVersion: options.shellVersion,
        shellAbi: options.shellAbi,
        expectedVersion: state.pending,
        publicKeyPem: options.publicKeyPem,
      })
      if (check.ok) {
        state.pendingAttempts = (state.pendingAttempts ?? 0) + 1
        writeBundleStateSync(bundleRoot, state)
        return {
          source: 'hot',
          role: 'pending',
          version: state.pending,
          dir,
          manifest: check.manifest,
          allowedRendererFiles: check.allowedRendererFiles,
        }
      }
      state.failed = addFailed(state, state.pending)
      delete state.pending
      delete state.pendingAttempts
      dirty = true
      pruneObsolete = true
    }
  }

  if (state.active) {
    if (!gtSemver(state.active, options.shellVersion)) {
      delete state.active
      dirty = true
      pruneObsolete = true
    } else {
      const dir = join(bundleRoot, state.active)
      const check = verifyInstalledBundleSync(dir, {
        shellVersion: options.shellVersion,
        shellAbi: options.shellAbi,
        expectedVersion: state.active,
        publicKeyPem: options.publicKeyPem,
      })
      if (check.ok) {
        if (dirty) writeBundleStateSync(bundleRoot, state)
        return {
          source: 'hot',
          role: 'active',
          version: state.active,
          dir,
          manifest: check.manifest,
          allowedRendererFiles: check.allowedRendererFiles,
        }
      }
      state.failed = addFailed(state, state.active)
      delete state.active
      dirty = true
      pruneObsolete = true
    }
  }

  if (dirty) writeBundleStateSync(bundleRoot, state)
  return { source: 'builtin', version: options.shellVersion, ...(pruneObsolete ? { pruneObsolete: true } : {}) }
}

export function failBootAttempt(bundleRoot: string, version: string, role: 'pending' | 'active'): BundleState {
  const state = readBundleStateSync(bundleRoot)
  state.failed = addFailed(state, version)
  if (role === 'pending' && state.pending === version) {
    delete state.pending
    delete state.pendingAttempts
  } else if (role === 'active' && state.active === version) {
    delete state.active
  }
  writeBundleStateSync(bundleRoot, state)
  return state
}

export async function pruneObsoleteBundles(bundleRoot: string): Promise<void> {
  if (!existsSync(bundleRoot)) return
  const state = readBundleStateSync(bundleRoot)
  const keep = new Set<string>(['state.json'])
  if (state.active) keep.add(state.active)
  if (state.pending) keep.add(state.pending)
  const entries = await readdir(bundleRoot, { withFileTypes: true }).catch(() => [])
  await Promise.all(
    entries
      .filter(entry => !keep.has(entry.name))
      .map(entry => rm(join(bundleRoot, entry.name), { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }).catch(() => {})),
  )
}

export function confirmHealthyBoot(bundleRoot: string, version: string, role: 'pending' | 'active'): void {
  const state = readBundleStateSync(bundleRoot)
  let changed = false
  if (role === 'pending' && state.pending === version) {
    state.active = version
    delete state.pending
    delete state.pendingAttempts
    if (state.failed?.includes(version)) {
      const rest = state.failed.filter(v => v !== version)
      if (rest.length) state.failed = rest
      else delete state.failed
    }
    changed = true
  }
  if (changed) writeBundleStateSync(bundleRoot, state)
  void pruneObsoleteBundles(bundleRoot)
}
