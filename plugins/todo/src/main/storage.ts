import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decodeBytes, decodeDocument, documentKeys, record, settingsDecoder } from '../model'
import type { DocumentKey, Documents, Settings } from '../model'

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const fileKeys = [...documentKeys, 'settings'] as const
type FileKey = typeof fileKeys[number]
type Files = Documents & { settings: Settings }
const filename = (key: FileKey) => key + '.json'
const settingsFrom = (bytes: Uint8Array) => settingsDecoder(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))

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
    if (!source) return
    const changes = record(JSON.parse(source))
    const checked = Object.fromEntries(fileKeys.filter(key => Object.hasOwn(changes, key)).map(key => [key,
      key === 'settings' ? settingsDecoder(changes[key]) : decodeDocument(key, changes[key])]))
    await this.writeFiles(checked)
    await rm(this.pending)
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

  async load(): Promise<Files> {
    await mkdir(this.backups, { recursive: true })
    await this.recoverPending()
    const backupNames = (await readdir(this.backups, { withFileTypes: true })).filter(item => item.isDirectory()
      && /^\d{13}-[a-f0-9-]{36}$/.test(item.name)).map(item => item.name).sort().reverse()
    const load = async <T>(key: FileKey, parse: (bytes: Buffer) => T, empty: () => T) => {
      const name = filename(key)
      const path = join(this.directory, name)
      const bytes = await readFile(path).catch(error => { if (!missing(error)) throw error })
      if (bytes !== undefined) {
        try { return parse(bytes) }
        catch { await rename(path, path + '.corrupt-' + randomUUID()) }
      }
      for (const snapshot of backupNames) {
        try { return parse(await readFile(join(this.backups, snapshot, name))) }
        catch { /* Continue to the next readable backup. */ }
      }
      return empty()
    }
    const loadDoc = <K extends DocumentKey>(key: K) => load(key, bytes => decodeBytes(key, bytes), () => decodeDocument(key, {}))
    const [todos, thoughts, journals, rewards, settings] = await Promise.all([
      loadDoc('todos'), loadDoc('thoughts'), loadDoc('journals'), loadDoc('rewards'), load('settings', settingsFrom, () => settingsDecoder({})),
    ])
    const state = { todos, thoughts, journals, rewards, settings }
    await this.commit(state)
    const backup = join(this.backups, String(Date.now()) + '-' + randomUUID())
    await mkdir(backup)
    await Promise.all(fileKeys.map(key => atomic(join(backup, filename(key)), JSON.stringify(state[key]) + '\n')))
    await Promise.all(backupNames.slice(9).map(name => rm(join(this.backups, name), { recursive: true, force: true })))
    return state
  }
}
