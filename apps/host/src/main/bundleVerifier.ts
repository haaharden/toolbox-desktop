import { createHash, createPublicKey, KeyObject, verify } from 'node:crypto'
import { fromBufferPromise } from 'yauzl'
import { HOST_API_LEVEL } from '@toolbox/sdk'
import type { PluginManifest } from '@toolbox/sdk'
import { canonicalPayload, isP256, MAX_BUNDLE_SIZE, MAX_ENTRIES, MAX_UNPACKED_SIZE, safeBundlePath, validEntry, validIdentity, validPluginMetadata } from '../../../../tools/bundle-format.mjs'

export interface VerifiedBundle {
  manifest: PluginManifest
  sha256: string
  files: ReadonlyMap<string, Buffer<ArrayBuffer>>
}

export const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function parsePluginManifest(text: string): PluginManifest {
  const value = JSON.parse(text)
  if (!validIdentity(value) || value.minHostApi > HOST_API_LEVEL) {
    throw new Error('插件标识、版本或宿主 API 版本无效')
  }
  const { id, name, shortLabel, version, minHostApi, icon, accentColor, order, mainEntry, uiEntry, githubRepo, activateOnStartup } = value
  if (!validPluginMetadata(value) || !validEntry(mainEntry) || !validEntry(uiEntry)
    || mainEntry.toLowerCase() === uiEntry.toLowerCase()) {
    throw new Error('plugin.json 缺少必要字段，或字段格式无效')
  }
  return { id, name, shortLabel, version, minHostApi, icon, accentColor, order, mainEntry, uiEntry, githubRepo, ...(activateOnStartup === undefined ? {} : { activateOnStartup }) }
}

async function unpack(bytes: Buffer) {
  const files = new Map<string, Buffer<ArrayBuffer>>()
  const paths = new Map<string, { name: string; directory: boolean }>()
  const zip = await fromBufferPromise(bytes, { strictFileNames: true, validateEntrySizes: true })
  let total = 0
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new Error('ZIP 条目过多')
    for await (const entry of zip.eachEntry()) {
      const directory = entry.fileName.endsWith('/')
      const name = directory ? entry.fileName.slice(0, -1) : entry.fileName
      const type = (entry.externalFileAttributes >>> 16) & 0o170000
      if (!safeBundlePath(name) || (type !== 0 && type !== (directory ? 0o040000 : 0o100000))) {
        throw new Error('不安全的 ZIP 条目: ' + entry.fileName)
      }
      const segments = name.split('/')
      for (let i = 1; i <= segments.length; i++) {
        const part = segments.slice(0, i).join('/')
        const isDirectory = i < segments.length || directory
        const existing = paths.get(part.toLowerCase())
        if (existing && (existing.name !== part || !existing.directory || !isDirectory)) {
          throw new Error('ZIP 包含冲突的条目: ' + part)
        }
        paths.set(part.toLowerCase(), { name: part, directory: isDirectory })
      }
      total += entry.uncompressedSize
      if (total > MAX_UNPACKED_SIZE) throw new Error('ZIP 解包大小超出限制')
      if (directory) continue
      const chunks: Buffer[] = []
      const stream = await zip.openReadStreamPromise(entry)
      for await (const chunk of stream) chunks.push(chunk)
      files.set(name, Buffer.concat(chunks))
    }
    return files
  } finally {
    zip.close()
  }
}

export async function verifyBundle(bytes: Buffer, signedJson: string, trustedKey: string | Buffer | KeyObject): Promise<VerifiedBundle> {
  if (!bytes.length || bytes.length > MAX_BUNDLE_SIZE || signedJson.length > 16_384) {
    throw new Error('插件包或签名清单大小超出限制')
  }
  const envelope = JSON.parse(signedJson)
  if (!validIdentity(envelope) || typeof envelope.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(envelope.sha256)
    || !Number.isSafeInteger(envelope.size) || typeof envelope.signature !== 'string'
    || !/^[a-zA-Z0-9+/]{8,96}={0,2}$/.test(envelope.signature)
    || Buffer.from(envelope.signature, 'base64').toString('base64') !== envelope.signature) {
    throw new Error('签名清单格式无效')
  }
  const key = trustedKey instanceof KeyObject ? trustedKey : createPublicKey(trustedKey)
  if (!isP256(key) || !verify('sha256', Buffer.from(canonicalPayload(envelope)), key, Buffer.from(envelope.signature, 'base64'))) {
    throw new Error('发布者签名验证失败')
  }
  if (envelope.minHostApi > HOST_API_LEVEL) throw new Error('插件要求更高的宿主 API 版本')
  if (envelope.size !== bytes.length) throw new Error('插件包大小与签名不符')
  if (envelope.sha256 !== sha256(bytes)) throw new Error('插件包 SHA-256 摘要与签名不符')
  const files = await unpack(bytes)
  const manifest = parsePluginManifest(files.get('plugin.json')?.toString('utf8') ?? '{}')
  if (manifest.id !== envelope.id || manifest.version !== envelope.version || manifest.minHostApi !== envelope.minHostApi
    || !files.has(manifest.mainEntry) || !files.has(manifest.uiEntry)) {
    throw new Error('plugin.json、插件入口与签名清单不符')
  }
  for (const name of files.keys()) {
    if (name !== 'plugin.json' && name !== manifest.mainEntry && name !== manifest.uiEntry && !name.startsWith('assets/')) {
      throw new Error('插件包包含不支持的条目: ' + name)
    }
  }
  return { manifest, files, sha256: envelope.sha256 }
}
