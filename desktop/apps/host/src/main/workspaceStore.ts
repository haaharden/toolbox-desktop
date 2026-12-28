import { randomUUID } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hash } from './drive'
import { missing, writeAtomic } from './storage'

const documents = ['todos', 'thoughts', 'journals', 'rewards', 'focus']
const sources = [...documents.map(key => key + '.json'), 'focus-ai.json', 'diet/diet-guide.json',
  'meals/meals.json', 'articles/articles.json', 'symptoms/symptoms.json']
const journal = '.pending-transaction.json'
const media = /^(?:articles\/([a-f0-9]{64})\.(jpg|jpeg|gif|png|webp)|meals\/([a-f0-9]{64})\.jpg)$/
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
  private queue: Promise<void> = Promise.resolve()
  private readonly legacyBase: string

  constructor(private readonly root: string) {
    this.base = join(root, 'workspace-v2')
    this.file = join(this.base, 'library.json')
    this.legacyBase = join(root, 'plugins', 'todo', 'data')
  }

  private write<T>(fn: () => Promise<T>) {
    const op = this.queue.then(fn)
    this.queue = op.then(() => {}, () => {})
    return op
  }

  async load() {
    await this.queue
    const bytes = await optional(this.file)
    return bytes ? parseLibrary(bytes) : null
  }

  save(state: unknown) {
    return this.write(async () => {
      validateLibrary(state)
      const bytes = Buffer.from(JSON.stringify(state))
      // Reject a bad value before touching a last-known-good library.
      parseLibrary(bytes)
      const old = await optional(this.file)
      if (old?.equals(bytes)) return true
      if (old) {
        parseLibrary(old)
        await writeAtomic(join(this.base, 'previous.json'), old)
      }
      await writeAtomic(this.file, bytes)
      return true
    })
  }

  async recover(bytes: Buffer) {
    const state = parseLibrary(bytes)
    // A recovered file cannot opt back into Drive silently. Keep the damaged
    // bytes in their own checkpoint; do not rotate them into previous.json.
    state.cloud = {}
    return this.write(async () => {
      const broken = await optional(this.file)
      if (broken) {
        const path = join(this.base, 'recovery', 'interrupted-' + hash(broken) + '.json')
        await snapshot(path,broken)
      }
      await writeAtomic(this.file,JSON.stringify(state))
      return state
    })
  }

  checkpoint() {
    return this.write(async () => {
      const data = await optional(this.file)
      if (data) {
        const target = join(this.base, 'recovery', String(Date.now()) + '-' + randomUUID() + '.json')
        await snapshot(target, data)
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
    if (!data || hash(data) !== expected) data = await optional(join(this.base,'originals','cloud',name.split('/')[0]!,expected))
    if (!data || hash(data) !== expected) throw Error('旧附件缺失或校验失败')
    await snapshot(join(this.base, 'originals', name), data)
    return 'data:image/' + (!match[2] || match[2] === 'jpg' ? 'jpeg' : match[2]) + ';base64,' + data.toString('base64')
  }
}
