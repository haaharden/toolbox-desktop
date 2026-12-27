import { randomUUID } from 'node:crypto'
import { renameSync, unlinkSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { documentKeys, documents, record, settingsDecoder } from '../model'
import type { Decoder, DocumentKey, Documents, Settings } from '../model'
import { defaultRewardData } from './rewards'

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const fileKeys = [...documentKeys, 'settings'] as const
type FileKey = typeof fileKeys[number]
type Files = Documents & { settings: Settings }
const decoders: { [K in FileKey]: Decoder<Files[K]> } = { ...documents, settings: settingsDecoder }
const filename = (key: FileKey) => key + '.json'
const recentBackupMs = 24 * 60 * 60_000
const parseJson = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))

// All plugin generations run in the same host main process.
const owners = new Map<string, Storage>()

export class Storage {
  private readonly directoryKey: string
  private readonly backups: string
  private readonly pending: string
  private readonly lastWritten = new Map<FileKey, string>()
  private readonly lastStat = new Map<FileKey, { ino: number; mtimeMs: number; size: number }>()

  constructor(private readonly directory: string, private readonly onClose?: () => void) {
    this.directoryKey = process.platform === 'win32' ? resolve(directory).toLowerCase() : resolve(directory)
    owners.get(this.directoryKey)?.close()
    owners.set(this.directoryKey, this)
    this.backups = join(directory, 'backups')
    this.pending = join(directory, '.pending-transaction.json')
  }

  close() {
    if (owners.get(this.directoryKey) !== this) return
    owners.delete(this.directoryKey)
    this.onClose?.()
  }

  private assertOwner() {
    if (owners.get(this.directoryKey) !== this) throw new Error('待办存储实例已关闭')
  }

  private async atomic(path: string, value: string) {
    this.assertOwner()
    const temp = path + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temp, value, { flag: 'wx', flush: true })
      // Keep publication and the ownership check in one turn, including journal writes.
      this.assertOwner()
      renameSync(temp, path)
    } finally { await rm(temp, { force: true }) }
  }

  private async recordStat(key: FileKey, path: string) {
    const info = await stat(path).catch(() => undefined)
    if (info) this.lastStat.set(key, { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size })
  }

  private async writeFiles(changes: Partial<Files>) {
    for (const key of fileKeys) {
      if (changes[key] !== undefined) {
        const body = JSON.stringify(changes[key]) + '\n'
        const path = join(this.directory, filename(key))
        this.lastWritten.set(key, body)
        await this.atomic(path, body)
        await this.recordStat(key, path)
      }
    }
  }

  async readExternal<K extends DocumentKey>(key: K, strict = false): Promise<Files[K] | undefined> {
    const path = join(this.directory, filename(key))
    const info = await stat(path).catch(error => { if (!strict && missing(error)) return undefined; throw error })
    if (!info) return undefined
    const prev = this.lastStat.get(key)
    if (prev && info.ino > 0 && info.ino === prev.ino && info.mtimeMs === prev.mtimeMs && info.size === prev.size) {
      return undefined
    }
    const raw = await readFile(path, 'utf8').catch(error => { if (!strict && missing(error)) return undefined; throw error })
    if (raw === undefined || raw === this.lastWritten.get(key)) {
      this.lastStat.set(key, { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size })
      return undefined
    }
    try {
      return decoders[key](JSON.parse(raw), key)
    } catch (error) {
      if (strict) throw error
      return undefined
    }
  }

  markSynced(key: FileKey, value: unknown) {
    this.lastWritten.set(key, JSON.stringify(value) + '\n')
  }

  private async recoverPending() {
    this.assertOwner()
    const source = await readFile(this.pending, 'utf8').catch(error => { if (missing(error)) return; throw error })
    if (!source) return false
    const changes = record(JSON.parse(source))
    const checked = Object.fromEntries(fileKeys.filter(key => Object.hasOwn(changes, key)).map(key => [key,
      decoders[key](changes[key], key)]))
    await this.writeFiles(checked)
    this.assertOwner()
    unlinkSync(this.pending)
    return true
  }

  async commit(changes: Partial<Files>) {
    this.assertOwner()
    const size = Object.keys(changes).length
    if (!size) return
    await this.recoverPending()
    if (size === 1) return this.writeFiles(changes)
    await this.atomic(this.pending, JSON.stringify(changes))
    // The journal is the commit point. Replay an interrupted materialization before the next write or startup.
    await this.recoverPending().catch(error => {
      this.assertOwner()
      console.warn('Todo: 已保存事务，稍后恢复文件', error)
    })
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

  private async backupNames() {
    return (await readdir(this.backups, { withFileTypes: true })).filter(item => item.isDirectory()
      && /^\d{13}-[a-f0-9-]{36}$/.test(item.name)).map(item => item.name).sort().reverse()
  }

  private async createBackup(state: Files, force: boolean, names: Promise<string[]>) {
    const backupNames = await names
    const now = Date.now()
    if (!force) {
      for (const name of backupNames) {
        if (Number(name.slice(0, 13)) < now - recentBackupMs) break
        if (await this.backupMatches(name, state)) return
      }
    }
    const backup = join(this.backups, String(now) + '-' + randomUUID())
    const temporary = backup + '.tmp'
    this.assertOwner()
    await mkdir(temporary)
    try {
      for (const key of fileKeys) {
        this.assertOwner()
        await writeFile(join(temporary, filename(key)), JSON.stringify(state[key]) + '\n', { flush: true })
      }
      this.assertOwner()
      renameSync(temporary, backup)
    } finally { await rm(temporary, { recursive: true, force: true }) }
    this.assertOwner()
    await Promise.all(backupNames.slice(9).map(name => rm(join(this.backups, name), { recursive: true, force: true })))
  }

  async load(deferBackup?: (backup: () => Promise<void>) => void): Promise<Files> {
    this.assertOwner()
    await mkdir(this.backups, { recursive: true })
    const recovered = await this.recoverPending()
    let backupNames: Promise<string[]> | undefined
    const names = () => backupNames ??= this.backupNames()
    const changes: Partial<Files> = {}
    let existing = recovered
    const load = async <K extends FileKey>(key: K, initial?: () => Files[K]) => {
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
          const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
          const source = JSON.parse(text), decoded = decode(source)
          if (isDeepStrictEqual(source, decoded)) {
            this.lastWritten.set(key, text)
            await this.recordStat(key, path)
            return decoded
          }
          return changed(decoded)
        } catch {
          this.assertOwner()
          renameSync(path, path + '.corrupt-' + randomUUID())
        }
      }
      for (const snapshot of await names()) {
        try {
          const backup = await readFile(join(this.backups, snapshot, name))
          return changed(decode(parseJson(backup)))
        }
        catch { /* Continue to the next readable backup. */ }
      }
      return changed(initial ? initial() : decode({}))
    }
    const [todos, thoughts, journals, rewards, settings, focus] = await Promise.all([
      load('todos'), load('thoughts'), load('journals'), load('rewards', defaultRewardData), load('settings'), load('focus'),
    ])
    const state = { todos, thoughts, journals, rewards, settings, focus }
    const changed = Object.keys(changes).length > 0
    if (changed) await this.commit(changes)
    if (existing) {
      const backup = () => this.createBackup(state, changed || recovered, names())
      if (deferBackup) deferBackup(backup)
      else await backup()
    }
    return state
  }
}
