import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hash } from './drive'
import { missing, writeAtomic } from './storage'

const documents = ['todos', 'thoughts', 'journals', 'rewards', 'focus']
const sources = [...documents.map(key => key + '.json'), 'focus-ai.json', 'diet/diet-guide.json',
  'meals/meals.json', 'articles/articles.json', 'symptoms/symptoms.json']
const journal = '.pending-transaction.json'
const media = /^(?:articles\/([a-f0-9]{64})\.(jpg|jpeg|gif|png|webp)|meals\/([a-f0-9]{64})\.jpg)$/
const LOCAL_BLOB_MIN_LENGTH = 16384
const PREVIOUS_ROTATE_INTERVAL_MS = 30_000
const dataImageRe = /data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+=*/gi
const singleDataImageRe = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/]+=*)$/i
const localBlobRefRe = /toolbox-local-blob:\/\/(b-[a-f0-9]{64})/g
const blobKeyRe = /^b-[a-f0-9]{64}$/
const utf8 = new TextDecoder('utf8', { fatal: true })
export type JsonRecord = Record<string, unknown>
export const isRecord = (v: unknown): v is JsonRecord => typeof v === 'object' && v !== null && !Array.isArray(v)

export function validateLibrary(state: unknown): asserts state is JsonRecord {
  if (!isRecord(state) || state.schema !== 2 ||
      ['todos', 'notes', 'folders'].some(key => !Array.isArray(state[key])))
    throw Error('文件不是有效的 Toolbox 2 备份')
}

export function parseLibrary(bytes: Buffer) {
  try {
    const data: unknown = JSON.parse(utf8.decode(bytes))
    validateLibrary(data)
    return data
  } catch { throw Error('资料格式无效，已保留原文件，请从完整备份恢复') }
}

async function optional(path: string) {
  try { return await readFile(path) }
  catch (error) { if (!missing(error)) throw error }
}

// Immutable copies are content-addressed so another preview of the same
// migration never replaces original bytes. Retain the source directory too.
export async function snapshot(path: string, data: Buffer) {
  const prior = await optional(path)
  if (!prior) await writeAtomic(path, data)
  if (!(prior ?? await readFile(path)).equals(data)) throw Error('本机备份校验失败，已暂停操作')
}

export class WorkspaceStore {
  readonly base: string
  readonly file: string
  readonly blobsDir: string
  private queue: Promise<void> = Promise.resolve()
  private readonly legacyBase: string
  private readonly knownBlobs = new Set<string>()
  private lastSavedBytes: Buffer | null = null
  private lastPreviousAt = 0

  constructor(private readonly root: string) {
    this.base = join(root, 'workspace-v2')
    this.file = join(this.base, 'library.json')
    this.blobsDir = join(this.base, 'blobs')
    this.legacyBase = join(root, 'plugins', 'todo', 'data')
  }

  private async dehydrateBlobs(jsonText: string): Promise<string> {
    if (!jsonText.includes('data:image/')) return jsonText
    const pending = new Map<string, Buffer>()
    let changed = false
    const replaced = jsonText.replace(dataImageRe, match => {
      if (match.length < LOCAL_BLOB_MIN_LENGTH) return match
      const bytes = Buffer.from(match, 'utf8')
      const key = 'b-' + hash(bytes)
      if (!this.knownBlobs.has(key)) pending.set(key, bytes)
      changed = true
      return 'toolbox-local-blob://' + key
    })
    if (!changed) return jsonText
    if (pending.size) {
      await mkdir(this.blobsDir, { recursive: true })
      for (const [key, bytes] of pending) {
        const target = join(this.blobsDir, key)
        const existing = await optional(target)
        if (!existing || hash(existing) !== key.slice(2)) {
          await writeAtomic(target, bytes)
        }
        this.knownBlobs.add(key)
      }
    }
    return replaced
  }

  private async readVerifiedBlobUri(key: string): Promise<string> {
    if (!blobKeyRe.test(key)) throw Error('本机图片缓存路径无效')
    const target = join(this.blobsDir, key)
    const info = await lstat(target)
    if (info.isSymbolicLink() || !info.isFile()) throw Error('本机图片缓存路径异常')
    const bytes = await readFile(target)
    if (hash(bytes) !== key.slice(2)) throw Error('本机图片缓存校验失败，请从备份恢复')
    const uri = utf8.decode(bytes)
    if (!singleDataImageRe.test(uri)) throw Error('本机图片缓存格式无效')
    this.knownBlobs.add(key)
    return uri
  }

  async readBlobBinary(key: string): Promise<{ mime: string; bytes: Uint8Array } | null> {
    if (!blobKeyRe.test(key)) return null
    try {
      const uri = await this.readVerifiedBlobUri(key)
      const m = singleDataImageRe.exec(uri)
      if (!m) return null
      const mime = m[1]!.toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1]!.toLowerCase()
      return { mime, bytes: Buffer.from(m[2]!, 'base64') }
    } catch {
      return null
    }
  }

  async rehydrateText(text: string): Promise<string> {
    if (!text.includes('toolbox-local-blob://b-')) return text
    const keys = new Set<string>()
    for (const match of text.matchAll(localBlobRefRe)) keys.add(match[1]!)
    const resolved = new Map<string, string>()
    for (const key of keys) resolved.set(key, await this.readVerifiedBlobUri(key))
    return text.replace(localBlobRefRe, (_full, key: string) => resolved.get(key)!)
  }

  async rehydrateValue<T>(value: T): Promise<T> {
    const raw = JSON.stringify(value)
    if (!raw || !raw.includes('toolbox-local-blob://b-')) return value
    return JSON.parse(await this.rehydrateText(raw)) as T
  }

  private write<T>(fn: () => Promise<T>) {
    const op = this.queue.then(fn)
    this.queue = op.then(() => {}, () => {})
    return op
  }

  // Full hydrated load for backups, checkpoints, recovery, and integrity checks.
  load() {
    return this.write(async () => {
      const bytes = await optional(this.file)
      if (!bytes) {
        this.lastSavedBytes = null
        return null
      }
      try {
        const hydrated = await this.rehydrateText(utf8.decode(bytes))
        const data = parseLibrary(Buffer.from(hydrated, 'utf8'))
        this.lastSavedBytes = bytes
        return data
      } catch (error) {
        this.lastSavedBytes = null
        throw error
      }
    })
  }

  // Compact load for renderer IPC: keeps toolbox-local-blob:// references small so
  // startup & editing never haul multi-MB base64 strings across IPC.
  loadCompact() {
    return this.write(async () => {
      const bytes = await optional(this.file)
      if (!bytes) {
        this.lastSavedBytes = null
        return null
      }
      try {
        const text = utf8.decode(bytes)
        const data = parseLibrary(bytes)
        if (text.includes('toolbox-local-blob://b-')) {
          const keys = new Set<string>()
          for (const match of text.matchAll(localBlobRefRe)) keys.add(match[1]!)
          for (const key of keys) {
            const info = await lstat(join(this.blobsDir, key))
            if (info.isSymbolicLink() || !info.isFile()) throw Error('本机图片缓存缺失，请从备份恢复')
            this.knownBlobs.add(key)
          }
        }
        this.lastSavedBytes = bytes
        return data
      } catch (error) {
        this.lastSavedBytes = null
        throw error
      }
    })
  }

  save(state: unknown) {
    return this.write(async () => {
      validateLibrary(state)
      const rawJson = JSON.stringify(state)
      const compactJson = await this.dehydrateBlobs(rawJson)
      const bytes = Buffer.from(compactJson, 'utf8')
      if (this.lastSavedBytes?.equals(bytes)) return true
      const old = this.lastSavedBytes ?? await optional(this.file)
      if (old?.equals(bytes)) {
        this.lastSavedBytes = old
        return true
      }
      if (old && !this.lastSavedBytes) parseLibrary(old)
      const now = Date.now()
      if (old && (!this.lastPreviousAt || now - this.lastPreviousAt >= PREVIOUS_ROTATE_INTERVAL_MS)) {
        await writeAtomic(join(this.base, 'previous.json'), old)
        this.lastPreviousAt = now
      }
      await writeAtomic(this.file, bytes)
      this.lastSavedBytes = bytes
      return true
    })
  }

  async recover(bytes: Buffer) {
    const text = await this.rehydrateText(utf8.decode(bytes))
    const state = parseLibrary(Buffer.from(text, 'utf8'))
    // A recovered file cannot opt back into Drive silently. Keep the damaged
    // bytes in their own checkpoint; do not rotate them into previous.json.
    state.cloud = {}
    return this.write(async () => {
      const broken = await optional(this.file)
      if (broken) {
        const path = join(this.base, 'recovery', 'interrupted-' + hash(broken) + '.json')
        await snapshot(path, broken)
      }
      const compact = Buffer.from(await this.dehydrateBlobs(JSON.stringify(state)), 'utf8')
      await writeAtomic(this.file, compact)
      this.lastSavedBytes = compact
      this.lastPreviousAt = 0
      return state
    })
  }

  checkpoint() {
    return this.write(async () => {
      const data = await optional(this.file)
      if (data) {
        const hydrated = await this.rehydrateText(utf8.decode(data))
        const target = join(this.base, 'recovery', String(Date.now()) + '-' + randomUUID() + '.json')
        await snapshot(target, Buffer.from(hydrated, 'utf8'))
      }
    })
  }

  // Neither a junction nor a symlink is allowed to widen the import root.
  private async original(name: string) {
    try {
      let dir = this.root
      const segments = ['plugins', 'todo', 'data', ...name.split('/')]
      for (const [i, part] of segments.entries()) {
        dir = join(dir, part)
        const stat = await lstat(dir)
        if (stat.isSymbolicLink() || !(i === segments.length - 1 ? stat.isFile() : stat.isDirectory()))
          throw Error('旧版资料路径异常，已停止迁移')
      }
      return await readFile(join(this.legacyBase, name))
    } catch (error) { if (!missing(error)) throw error }
  }

  async legacy() {
    const records: JsonRecord = Object.create(null)
    const manifest: Record<string, string> = {}
    for (const name of [journal, ...sources]) {
      const bytes = await this.original(name)
      if (!bytes) continue
      const digest = hash(bytes)
      await snapshot(join(this.base, 'originals', 'documents', digest + '.json'), bytes)
      manifest[name] = digest
      if (Object.hasOwn(records, name)) continue // the journal was the commit
      let data: unknown
      try { data = JSON.parse(utf8.decode(bytes)) }
      catch { data = null } // migration records a warning for the corrupt source
      if (name === journal) {
        if (!isRecord(data) || Object.keys(data).length < 2) throw Error('旧版待办事务需要恢复')
        for (const [key, value] of Object.entries(data)) {
          if (key === 'settings') continue
          if (!documents.includes(key) || !isRecord(value)) throw Error('旧版待办事务需要恢复')
          records[key + '.json'] = value
        }
      } else records[name] = data
    }
    if (Object.keys(manifest).length) {
      const index = Buffer.from(JSON.stringify(manifest))
      await snapshot(join(this.base, 'originals', 'batches', hash(index) + '.json'), index)
    }
    return records
  }

  async legacyFile(name: unknown) {
    const match = typeof name === 'string' && media.exec(name)
    if (!match || typeof name !== 'string') throw Error('不支持的旧附件路径')
    const expected = match[1] ?? match[3]!
    let data = await this.original(name)
    if (!data || hash(data) !== expected) data = await optional(join(this.base, 'originals', 'cloud', name.split('/')[0]!, expected))
    if (!data || hash(data) !== expected) throw Error('旧附件缺失或校验失败')
    await snapshot(join(this.base, 'originals', name), data)
    return 'data:image/' + (!match[2] || match[2] === 'jpg' ? 'jpeg' : match[2]) + ';base64,' + data.toString('base64')
  }
}
