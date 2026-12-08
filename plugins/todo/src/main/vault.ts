import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { monotonicTs, vaultEffectiveTs } from './timestamps'
import { live } from '../model'
import type { Documents, Extensions, Settings, Todo, VaultStatus } from '../model'
import { canonical, compare } from './merge'
import { toggleTodo } from './state'
import { fingerprint, parseMarkdown, renderMarkdown, rowKey } from './vaultMarkdown'
import type { Kind, Markdown, VaultRow } from './vaultMarkdown'

const directories = ['', 'tasks', 'tasks/archive', 'plans', 'notes', 'journal', 'rewards']
const indexName = '.toolbox-vault-index.json'
const fixed = ['AGENT_GUIDE.md', 'FOCUS.md', 'INBOX.md', 'tasks/active.md', 'tasks/radar.md', 'rewards/config.md']
const singleEntry = /^(?:notes|journal)\//
const recognized = (name: string) => fixed.includes(name) || /^(?:(?:notes|plans)\/[^/\\]+|journal\/\d{4}-\d{2}-\d{2}|tasks\/archive\/\d{4}-\d{2}|rewards\/ledger-\d{4}-\d{2})\.md$/.test(name)
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const prodVault = process.platform === 'win32' ? 'C:\\Users\\HP\\Desktop\\Self\\toolbox-vault' : join(homedir(), 'Desktop', 'Self', 'toolbox-vault')
function inside(directory: string, target: string) {
  const path = relative(directory, target)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

const scratchPath = (path: string) => inside(tmpdir(), path) || /(?:^|[\/\\])(?:temp|tmp|[^\/\\]*smoke[^\/\\]*)(?:[\/\\]|$)/i.test(path)
export function vaultPath(settings: Settings, dataDir: string, defaultVaultPath?: string) {
  const isolated = process.env.NODE_ENV === 'test' || process.env.TOOLBOX_DISABLE_DEFAULT_VAULT === '1' || scratchPath(dataDir)
  const local = join(dataDir, 'vault')
  const path = resolve(process.env.TOOLBOX_VAULT_DIR?.trim() || settings.vaultPath.trim() || defaultVaultPath || (isolated ? local : prodVault))
  return isolated && (!scratchPath(path) || inside(prodVault, path) || !relative(tmpdir(), path)) ? local : path
}

type Fields = Record<string, string>
interface IndexEntry { hash: string; rows: Record<string, Fields>; focus?: Fields }
type Index = Map<string, IndexEntry>
interface Source { hash: string; text: string }
interface Scan {
  sources: Map<string, Source>
  edits: Map<string, Markdown>
  blocked: Set<string>
  warnings: string[]
  absent: Set<string>
}
const hashFields = (row: Extensions): Fields => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, fingerprint(canonical(value))]))
const get = <T>(obj: Record<string, T> | undefined, key: string) => obj && Object.hasOwn(obj, key) ? obj[key] : undefined
function patchFields(row: Extensions, fields?: Fields) {
  return Object.fromEntries(Object.entries(row).filter(([key, value]) => get(fields, key) !== fingerprint(canonical(value))))
}

const newIndexEntry = (hash: string, parsed: Markdown): IndexEntry => ({ hash,
  rows: Object.fromEntries(parsed.rows.map(row => [rowKey(row), hashFields(row.value)])),
  ...(parsed.focus ? { focus: hashFields(parsed.focus) } : {}) })

async function atomic(path: string, text: string, unchanged: () => Promise<boolean>) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, text, { flag: 'wx', flush: true })
    if (!await unchanged()) return false
    await rename(temp, path)
    return true
  } finally { await rm(temp, { force: true }) }
}
const validFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.values(value).every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))

const collections = (docs: Documents) => ({ todo: docs.todos.todos, memo: docs.todos.memos, plan: docs.todos.plans,
  thought: docs.thoughts.thoughts, journal: docs.journals.entries, rule: docs.rewards.rules,
  reward: docs.rewards.rewards, ledger: docs.rewards.ledger })
const planTitles = (docs: Documents) => new Map(docs.todos.plans.filter(live).map(row => [row.id, row.title.split(/\r?\n/)[0]!]))

export class VaultManager {
  private readonly watchers = new Map<string, FSWatcher>()
  private index: Index = new Map()
  private indexHash?: string
  private loaded = false
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private missingOnce = new Set<string>()
  private watchWarning: string | null = null
  readonly status: VaultStatus

  constructor(readonly path: string, private readonly changed: () => void) {
    this.status = { enabled: true, path, lastSyncedAt: null, warning: null }
  }

  get pending() { return this.timer !== undefined }

  request() {
    if (this.closed) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.changed()
    }, 350)
    this.timer.unref()
  }

  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.timer = undefined
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }

  private async directory(dir: string) {
    const path = join(this.path, dir)
    const created = await mkdir(path, { recursive: true }) !== undefined
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('不是普通目录')
    if (!this.closed && !this.watchers.has(dir)) {
      const watcher = watch(path, { persistent: false }, (event, name) => {
        if (event === 'rename' && name && directories.includes([dir, String(name)].filter(Boolean).join('/'))) {
          const child = [dir, String(name)].filter(Boolean).join('/')
          for (const [key, stale] of this.watchers) if (key === child || key.startsWith(child + '/')) {
            stale.close()
            this.watchers.delete(key)
          }
        }
        if (!name || !String(name).endsWith('.tmp') && String(name) !== indexName) this.request()
      })
      watcher.on('error', error => {
        if (this.watchers.get(dir) !== watcher) return
        watcher.close()
        this.watchers.delete(dir)
        this.watchWarning = (dir || '.') + ': ' + message(error)
        this.request()
      })
      this.watchers.set(dir, watcher)
    }
    return { path, created }
  }

  private async read(name: string): Promise<Source | undefined> {
    const path = join(this.path, name)
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('不是普通文件')
      const bytes = await readFile(path)
      return { hash: fingerprint(bytes), text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    } catch (error) { if (!missing(error)) throw error }
  }

  private async loadIndex(warnings: string[]) {
    if (this.loaded) return
    this.loaded = true
    try {
      const source = await this.read(indexName)
      if (!source) return
      this.indexHash = source.hash
      const value = JSON.parse(source.text)
      if (value?.version !== 1 || !value.files || typeof value.files !== 'object' || Array.isArray(value.files)) throw new Error('索引格式无效')
      const entries = Object.entries<IndexEntry>(value.files)
      for (const [name, entry] of entries) {
        if (!recognized(name) || !entry || !validFields({ hash: entry.hash }) || !entry.rows || typeof entry.rows !== 'object'
          || Array.isArray(entry.rows) || !Object.values(entry.rows).every(validFields) || (entry.focus !== undefined && !validFields(entry.focus))) {
          throw new Error('索引项目格式无效')
        }
      }
      this.index = new Map(entries)
    } catch (error) { warnings.push(indexName + ': ' + message(error)) }
  }

  async scan(docs: Documents, now: number, zone: string): Promise<Scan> {
    const scan: Scan = { sources: new Map(), edits: new Map(), blocked: new Set(), warnings: [], absent: new Set() }
    const block = (name: string, error: unknown) => { scan.blocked.add(name); scan.warnings.push(name + ': ' + message(error)) }
    const titles = planTitles(docs)
    const names = new Set(fixed)
    const recreated = new Set<string>()
    for (const dir of directories) {
      if (dir && [...scan.blocked].some(name => dir.startsWith(name + '/'))) continue
      try {
        const { path, created } = await this.directory(dir)
        if (created) recreated.add(dir)
        for (const entry of await readdir(path)) {
          const name = dir ? dir + '/' + entry : entry
          if (recognized(name)) names.add(name)
        }
      } catch (error) { block(dir || '.', error); if (!dir) return scan }
    }
    await this.loadIndex(scan.warnings)
    for (const name of this.index.keys()) names.add(name)
    const tracked = new Set([...this.index.values()].flatMap(entry => Object.keys(entry.rows)))
    const previouslyAbsent = this.missingOnce
    this.missingOnce = new Set()
    const paths = [...names].sort((a, b) => Number(b.startsWith('plans/')) - Number(a.startsWith('plans/')) || compare(a, b))
    for (const name of paths) {
      if (this.blocked(scan, name)) continue
      try {
        const source = await this.read(name)
        const old = this.index.get(name)
        if (!source) {
          if ([...recreated].some(dir => !dir || name.startsWith(dir + '/'))) continue
          if (old && !previouslyAbsent.has(name)) { this.missingOnce.add(name); continue }
          if (old) scan.absent.add(name)
          continue
        }
        scan.sources.set(name, source)
        if (name === 'AGENT_GUIDE.md' || source.hash === old?.hash) continue
        if (old && !singleEntry.test(name) && !source.text.trim()) throw new Error('文件为空，已保留现有数据')
        const indexed = Object.keys(old?.rows ?? {})
        const previousId = indexed.length === 1 ? indexed[0]!.slice(indexed[0]!.indexOf(':') + 1) : undefined
        const parsed = parseMarkdown(name, source.text, docs, now, zone, titles, tracked, previousId)
        scan.edits.set(name, parsed)
        for (const row of parsed.rows) if (row.kind === 'plan') titles.set(row.value.id, String(row.value.title).split('\n')[0]!)
      } catch (error) { block(name, error) }
    }
    if (this.missingOnce.size) this.request()
    if (this.watchWarning) { scan.warnings.push(this.watchWarning); this.watchWarning = null }
    const owners = new Map<string, string[]>()
    for (const [name, parsed] of scan.edits) for (const row of parsed.rows) {
      const key = rowKey(row)
      const files = owners.get(key) ?? []
      files.push(name)
      owners.set(key, files)
    }
    for (const [name, entry] of this.index) {
      if (scan.edits.has(name) || !scan.sources.has(name) && !this.blocked(scan, name)) continue
      for (const key of Object.keys(entry.rows)) owners.get(key)?.push(name)
    }
    for (const [key, files] of owners) if (files.length > 1) {
      for (const name of files) block(name, '记录 ID 同时出现在多个文件：' + key)
    }
    return scan
  }

  private blocked(scan: Scan, name: string) {
    return scan.blocked.has('.') || [...scan.blocked].some(prefix => name === prefix || name.startsWith(prefix + '/'))
  }

  apply(scan: Scan, docs: Documents, now: number, zone: string) {
    const lists = collections(docs)
    const rowsByKey = new Map(Object.entries(lists).flatMap(([kind, values]) => values.map(row => [kind + ':' + row.id, row] as const)))
    const old = new Map([...this.index.values()].flatMap(entry => Object.entries(entry.rows)))
    const present = new Set<string>()
    const toggles: { id: string; done: boolean; parent: boolean }[] = []
    for (const [name, parsed] of scan.edits) {
      if (this.blocked(scan, name)) continue
      if (parsed.focus) {
        const previous = docs.todos.stageFocus, fields = patchFields(parsed.focus, this.index.get(name)?.focus)
        delete fields.updatedAt
        const importing = !this.index.has(name) && !previous.text && !previous.guardrails.length && previous.updatedAt === 0 && parsed.focus.updatedAt > 0
        if (importing || Object.keys(fields).some(key => canonical(previous[key]) !== canonical(fields[key]))) {
          docs.todos.stageFocus = { ...previous, ...fields, updatedAt: importing ? parsed.focus.updatedAt : monotonicTs(now, previous.updatedAt) }
        }
      }
      for (const row of parsed.rows) {
        const key = rowKey(row), previous = rowsByKey.get(key)
        present.add(key)
        if (!previous) {
          // Do not recreate a record purged from JSON unless the vault entry itself was edited.
          if (old.has(key) && !Object.keys(patchFields(row.value, old.get(key))).length) continue
          if (row.kind === 'todo' && row.value.done === true && row.value.doneAt === null) row.value.doneAt = now
          const list = lists[row.kind] as VaultRow['value'][]
          list.push(row.value)
          rowsByKey.set(key, row.value)
          continue
        }
        if (previous.deletedAt != null) continue
        const patch = patchFields(row.value, old.get(key))
        for (const field of ['id', 'createdAt', 'updatedAt', 'deletedAt']) delete patch[field]
        if (row.kind === 'todo') {
          const task = previous as Todo
          if (typeof patch.done === 'boolean' && task.done !== patch.done) toggles.push({ id: task.id, done: patch.done, parent: task.parentId === null })
          delete patch.done
          delete patch.doneAt
          // Delivery state belongs to the scheduler, not a stale editor buffer.
          if (patch.reminder && task.reminder) {
            const next = patch.reminder as Todo['reminder']
            if (next && canonical({ ...next, nextAt: null, lastFiredAt: null }) === canonical({ ...task.reminder, nextAt: null, lastFiredAt: null })) {
              delete patch.reminder
            }
          }
        }
        if (!Object.keys(patch).some(key => canonical(previous[key]) !== canonical(patch[key]))) continue
        if (row.kind === 'ledger') {
          const stamp = monotonicTs(now, previous.createdAt)
          const marker = previous.sourceKey && previous.revokedAt === previous.createdAt && !Object.hasOwn(patch, 'revokedAt')
          const revokedAt = marker ? stamp : patch.revokedAt != null || previous.revokedAt != null ? stamp + 1 : null
          Object.assign(previous, patch, { createdAt: stamp, revokedAt })
        } else Object.assign(previous, patch, { updatedAt: monotonicTs(now, vaultEffectiveTs(row.kind, previous)) })
      }
    }
    for (const [name, entry] of this.index) {
      const changed = scan.edits.has(name) && !this.blocked(scan, name)
      const deletedNote = singleEntry.test(name) && scan.absent.has(name) && scan.sources.has('FOCUS.md') && scan.sources.has('tasks/active.md')
      for (const key of Object.keys(entry.rows)) {
        if (present.has(key) || this.blocked(scan, name) || !changed && !deletedNote) continue
        const previous = rowsByKey.get(key)
        const kind = key.slice(0, key.indexOf(':')) as Kind
        if (!previous || previous.deletedAt !== null || kind === 'ledger') continue
        previous.updatedAt = previous.deletedAt = monotonicTs(now, vaultEffectiveTs(kind, previous))
      }
    }
    for (const entry of toggles.sort((a, b) => Number(b.parent) - Number(a.parent))) {
      const task = rowsByKey.get('todo:' + entry.id) as Todo
      if (live(task) && task.done !== entry.done) toggleTodo(docs, task.id, now, zone)
    }
  }

  async finish(scan: Scan, docs: Documents, now: number, zone: string) {
    const rendered = renderMarkdown(docs, now, zone), titles = planTitles(docs)
    const next = new Map(this.index)
    const moved = new Set([...scan.edits.entries()].filter(([name]) => !this.blocked(scan, name)).flatMap(([, parsed]) => parsed.rows.map(rowKey)))
    const destinations = new Set([...rendered.values()].flatMap(file => file.keys)), covered = new Set<string>()
    const unchanged = async (name: string, hash: string | undefined) => !this.closed && (await this.read(name))?.hash === hash
    for (const [name, file] of rendered) {
      if (this.blocked(scan, name) || this.closed || this.missingOnce.has(name) && !file.keys.some(key => moved.has(key))) continue
      try {
        const hash = fingerprint(file.text)
        const expected = scan.sources.get(name)?.hash
        const entry = this.index.get(name)?.hash === hash ? this.index.get(name)! : newIndexEntry(hash, parseMarkdown(name, file.text, docs, now, zone, titles))
        if (hash !== expected && !await atomic(join(this.path, name), file.text, () => unchanged(name, expected))) {
          this.request()
          continue
        }
        next.set(name, entry)
        for (const key of file.keys) covered.add(key)
      } catch (error) { scan.warnings.push(name + ': ' + message(error)) }
    }
    for (const name of new Set([...this.index.keys(), ...scan.edits.keys()])) {
      if (this.blocked(scan, name) || this.missingOnce.has(name) || rendered.has(name) || this.closed) continue
      try {
        const keys = [...Object.keys(this.index.get(name)?.rows ?? {}), ...(scan.edits.get(name)?.rows.map(rowKey) ?? [])]
        if (keys.some(key => destinations.has(key) && !covered.has(key))) continue
        const expected = scan.sources.get(name)?.hash
        if (!await unchanged(name, expected)) { this.request(); continue }
        if (expected !== undefined) await rm(join(this.path, name), { force: true })
        next.delete(name)
      } catch (error) { scan.warnings.push(name + ': ' + message(error)) }
    }
    if (!this.closed && !this.blocked(scan, indexName)) {
      const previousHash = this.indexHash
      const index = JSON.stringify({ version: 1, files: Object.fromEntries([...next.entries()].sort(([a], [b]) => compare(a, b))) }) + '\n'
      try {
        const hash = fingerprint(index)
        if (this.indexHash === hash || await atomic(join(this.path, indexName), index, () => unchanged(indexName, this.indexHash))) {
          this.index = next
          this.indexHash = hash
          if (!scan.warnings.length && (hash !== previousHash || this.status.lastSyncedAt === null)) this.status.lastSyncedAt = now
        } else scan.warnings.push(indexName + ': 索引已在外部修改，重启后重查')
      } catch (error) { scan.warnings.push(indexName + ': ' + message(error)) }
    }
    this.status.warning = scan.warnings.length ? [...new Set(scan.warnings)].join('\n') : null
  }
}
