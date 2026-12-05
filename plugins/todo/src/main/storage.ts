import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { documentKeys, documents, record, settingsDecoder } from '../model'
import type { Decoder, Documents, Settings } from '../model'

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const fileKeys = [...documentKeys, 'settings'] as const
type FileKey = typeof fileKeys[number]
type Files = Documents & { settings: Settings }
const decoders: { [K in FileKey]: Decoder<Files[K]> } = { ...documents, settings: settingsDecoder }
const filename = (key: FileKey) => key + '.json'
const recentBackupMs = 24 * 60 * 60_000
const parseJson = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))

async function atomic(path: string, value: string) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, value, { flag: 'wx', flush: true })
    await rename(temp, path)
  } finally { await rm(temp, { force: true }) }
}

export class Storage {
  private readonly backups: string
  private readonly pending: string

  constructor(private readonly directory: string) {
    this.backups = join(directory, 'backups')
    this.pending = join(directory, '.pending-transaction.json')
  }

  private async writeFiles(changes: Partial<Files>) {
    for (const key of fileKeys) {
      if (changes[key] !== undefined) await atomic(join(this.directory, filename(key)), JSON.stringify(changes[key]) + '\n')
    }
  }

  private async recoverPending() {
    const source = await readFile(this.pending, 'utf8').catch(error => { if (missing(error)) return; throw error })
    if (!source) return false
    const changes = record(JSON.parse(source))
    const checked = Object.fromEntries(fileKeys.filter(key => Object.hasOwn(changes, key)).map(key => [key,
      decoders[key](changes[key], key)]))
    await this.writeFiles(checked)
    await rm(this.pending)
    return true
  }

  async commit(changes: Partial<Files>) {
    const size = Object.keys(changes).length
    if (!size) return
    await this.recoverPending()
    if (size === 1) return this.writeFiles(changes)
    await atomic(this.pending, JSON.stringify(changes))
    // The journal is the commit point. Replay an interrupted materialization before the next write or startup.
    await this.recoverPending().catch(error => console.warn('Todo: 已保存事务，稍后恢复文件', error))
  }

  private async backupMatches(name: string, state: Files) {
    try {
      for (const key of fileKeys) {
        const bytes = await readFile(join(this.backups, name, filename(key)))
        if (!isDeepStrictEqual(parseJson(bytes), state[key])) return false
      }
      return true
    } catch { return false }
  }

  async load(): Promise<Files> {
    await mkdir(this.backups, { recursive: true })
    const recovered = await this.recoverPending()
    const backupNames = (await readdir(this.backups, { withFileTypes: true })).filter(item => item.isDirectory()
      && /^\d{13}-[a-f0-9-]{36}$/.test(item.name)).map(item => item.name).sort().reverse()
    const changes: Partial<Files> = {}
    let existing = recovered
    const load = async <K extends FileKey>(key: K) => {
      const decode = (value: unknown) => decoders[key](value, key)
      const name = filename(key)
      const path = join(this.directory, name)
      const changed = (value: Files[K]) => {
        changes[key] = value
        return value
      }
      const bytes = await readFile(path).catch(error => { if (!missing(error)) throw error })
      if (bytes !== undefined) {
        existing = true
        try {
          const source = parseJson(bytes), decoded = decode(source)
          return isDeepStrictEqual(source, decoded) ? decoded : changed(decoded)
        } catch { await rename(path, path + '.corrupt-' + randomUUID()) }
      }
      for (const snapshot of backupNames) {
        try {
          const backup = await readFile(join(this.backups, snapshot, name))
          return changed(decode(parseJson(backup)))
        }
        catch { /* Continue to the next readable backup. */ }
      }
      return changed(decode({}))
    }
    const [todos, thoughts, journals, rewards, settings] = await Promise.all([
      load('todos'), load('thoughts'), load('journals'), load('rewards'), load('settings'),
    ])
    const state = { todos, thoughts, journals, rewards, settings }
    const changed = Object.keys(changes).length > 0
    if (changed) await this.commit(changes)
    if (!existing) return state

    const now = Date.now()
    if (!changed && !recovered) {
      for (const name of backupNames) {
        if (Number(name.slice(0, 13)) < now - recentBackupMs) break
        if (await this.backupMatches(name, state)) return state
      }
    }
    const backup = join(this.backups, String(now) + '-' + randomUUID())
    await mkdir(backup)
    await Promise.all(fileKeys.map(key => atomic(join(backup, filename(key)), JSON.stringify(state[key]) + '\n')))
    await Promise.all(backupNames.slice(9).map(name => rm(join(this.backups, name), { recursive: true, force: true })))
    return state
  }
}
