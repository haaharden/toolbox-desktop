import { randomUUID } from 'node:crypto'
import { constants, copyFileSync, linkSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, unlinkSync, watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { monotonicTs, vaultEffectiveTs } from './timestamps'
import { isDateKey } from '../dates'
import { live } from '../model'
import type { Documents, Extensions, Habit, Journal, ReflectionTopic, Settings, Todo, VaultStatus } from '../model'
import { canonical, compare, mergeHabitCheckins } from './merge'
import { toggleTodo } from './state'
import { settleReflection } from './reflections'
import { disableLegacyAutoRules, revokeSource } from './rewards'
import { fingerprint, parseMarkdown, renderMarkdown, rowKey } from './vaultMarkdown'
import type { Kind, Markdown, VaultRow } from './vaultMarkdown'

const directories = ['', 'tasks', 'tasks/archive', 'plans', 'notes', 'journal', 'reflections', 'rewards']
const indexName = '.toolbox-vault-index.json'
const fixed = ['AGENT_GUIDE.md', 'INBOX.md', 'tasks/active.md', 'habits.md', 'reflections/topics.md', 'rewards/config.md']
const legacy = new Set(['FOCUS.md', 'tasks/radar.md'])
const singleEntry = /^(?:notes|journal|reflections)\//
const recognized = (name: string) => fixed.includes(name) || /^(?:(?:notes|plans)\/[^/\\]+|(?:journal|reflections)\/\d{4}-\d{2}-\d{2}|tasks\/archive\/\d{4}-\d{2}|rewards\/ledger-\d{4}-\d{2})\.md$/.test(name)
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const prodVault = join(homedir(), 'Desktop', 'Self', 'toolbox-next-vault')
const listFile = (name: string) => fixed.includes(name) && name !== 'AGENT_GUIDE.md'
const archiveFile = (name: string) => name.startsWith('tasks/archive/')
const exportOnly = (name: string) => name.startsWith('rewards/ledger-') || archiveFile(name)
const recoverySuffix = /\.[a-f0-9-]{36}\.vault-recovery$/
const settleMs = 1_000
function inside(directory: string, target: string) {
  const path = relative(directory, target)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

// Resolve junctions even when the selected vault does not exist yet.
function realAncestor(path: string): string {
  try { return realpathSync.native(path) } catch (error) {
    if (!missing(error) || dirname(path) === path) throw error
    const existing = lstatSync(path, { throwIfNoEntry: false })
    if (existing) throw error
    return join(realAncestor(dirname(path)), basename(path))
  }
}

const scratchPath = (path: string) => inside(tmpdir(), path) || /(?:^|[\/\\])(?:temp|tmp|[^\/\\]*smoke[^\/\\]*)(?:[\/\\]|$)/i.test(path)
const isolatedFallbacks = new Map<string, string>()
export function vaultPath(settings: Settings, dataDir: string, defaultVaultPath?: string) {
  const isolated = process.env.NODE_ENV === 'test' || process.env.TOOLBOX_DISABLE_DEFAULT_VAULT === '1' || scratchPath(dataDir)
  const local = join(dataDir, 'vault')
  const path = resolve(process.env.TOOLBOX_VAULT_DIR?.trim() || settings.vaultPath.trim() || defaultVaultPath || (isolated ? local : prodVault))
  if (!isolated) return path
  const production = realAncestor(prodVault), temp = realAncestor(tmpdir())
  for (const candidate of [path, local]) {
    try {
      const resolved = realAncestor(candidate)
      if ((scratchPath(resolved) || inside(temp, resolved)) && !inside(production, resolved) && relative(temp, resolved)) return resolved
    } catch { /* Refuse dangling junctions and unreadable ancestors in tests. */ }
  }
  if (inside(production, temp)) throw new Error('无法创建安全的临时 Markdown Vault')
  const fallback = isolatedFallbacks.get(dataDir) ?? mkdtempSync(join(temp, 'toolbox-next-vault-'))
  isolatedFallbacks.set(dataDir, fallback)
  return fallback
}

type Fields = Record<string, string>
interface IndexEntry { hash: string; rows: Record<string, Fields> }
type Index = Map<string, IndexEntry>
interface Source { hash: string; text: string; mtimeMs: number }
interface Scan {
  adopting: boolean
  dirty: Set<string>
  deferred: Set<string>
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
function editablePatch(row: Extensions, fields?: Fields) {
  const patch = patchFields(row, fields)
  for (const field of ['id', 'createdAt', 'updatedAt', 'deletedAt']) delete patch[field]
  return patch
}

// An unchanged export keeps its record clock. A real edit can use the file clock.
function foreignTimestamp(source: Source, prior: IndexEntry | undefined, recordTs: number, edited: boolean) {
  return Math.max(recordTs, edited && source.hash !== prior?.hash ? Math.trunc(source.mtimeMs) : 0)
}

const newIndexEntry = (hash: string, parsed: Markdown): IndexEntry => ({ hash,
  rows: Object.fromEntries(parsed.rows.map(row => [rowKey(row), hashFields(row.value)])) })

function installExclusive(source: string, destination: string) {
  try { linkSync(source, destination); return true }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') return false
    // A volume without hard links still gets a no-clobber copy.
    if (!['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV'].includes(code ?? '') || !lstatSync(source).isFile()) throw error
    try { copyFileSync(source, destination, constants.COPYFILE_EXCL); return true }
    catch (copyError) { if ((copyError as NodeJS.ErrnoException).code === 'EEXIST') return false; throw copyError }
  }
}

// Node rename can overwrite an editor's replacement. Claim and verify the actual file,
// then publish with a no-clobber link. A competing writer can win, but never gets overwritten.
function replaceVerified(path: string, expected: string | undefined, temp?: string) {
  if (expected === undefined) return !temp || installExclusive(temp, path)
  const backup = path + '.' + randomUUID() + '.vault-recovery'
  try { renameSync(path, backup) } catch (error) { if (missing(error)) return false; throw error }
  let matched = false, committed = false
  try {
    const info = lstatSync(backup)
    matched = info.isFile() && !info.isSymbolicLink() && fingerprint(readFileSync(backup)) === expected
    if (!matched) return false
    committed = !temp || installExclusive(temp, path)
    return committed
  } finally {
    if (committed || installExclusive(backup, path) || matched) unlinkSync(backup)
    else throw new Error('保留并发编辑的恢复文件：' + basename(backup))
  }
}

async function atomic(path: string, text: string, expected: string | undefined, canWrite: () => boolean) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, text, { flag: 'wx', flush: true })
    return canWrite() && replaceVerified(path, expected, temp)
  } finally { await rm(temp, { force: true }) }
}
const validFields = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.values(value).every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))

const collections = (docs: Documents) => ({ todo: docs.todos.todos, memo: docs.todos.memos, plan: docs.todos.plans,
  thought: docs.thoughts.thoughts, journal: docs.journals.entries, habit: docs.todos.habits,
  topic: docs.journals.reflectionTopics, rule: docs.rewards.rules,
  reward: docs.rewards.rewards })
const planTitles = (docs: Documents) => new Map(docs.todos.plans.filter(live).map(row => [row.id, row.title.split(/\r?\n/)[0]!]))

export class VaultManager {
  private readonly watchers = new Map<string, FSWatcher>()
  private index: Index = new Map()
  private indexHash?: string
  private loaded = false
  private adopting = false
  private readonly recovering = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  private watching = true
  private closed = false
  private pendingRemovals = new Map<string, { hash: string; since: number }>()
  private missingOnce = new Set<string>()
  private watchWarning: string | null = null
  readonly status: VaultStatus

  constructor(readonly path: string, private readonly profileId: string, private readonly changed: () => void) {
    this.status = { enabled: true, path, lastSyncedAt: null, warning: null }
  }

  get pending() { return this.timer !== undefined }

  request(delay = 350) {
    if (!this.watching) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.changed()
    }, delay)
    this.timer.unref()
  }

  close() {
    this.closed = true
    this.stopWatching()
  }

  stopWatching() {
    this.watching = false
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
    if (this.watching && !this.watchers.has(dir)) {
      const watcher = watch(path, { persistent: false }, (event, name) => {
        if (event === 'rename' && name && directories.includes([dir, String(name)].filter(Boolean).join('/'))) {
          const child = [dir, String(name)].filter(Boolean).join('/')
          for (const [key, stale] of this.watchers) if (key === child || key.startsWith(child + '/')) {
            stale.close()
            this.watchers.delete(key)
          }
        }
        if (!name || !String(name).endsWith('.tmp') && !recoverySuffix.test(String(name)) && String(name) !== indexName) this.request()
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
      return { hash: fingerprint(bytes), text: exportOnly(name) ? '' : new TextDecoder('utf-8', { fatal: true }).decode(bytes), mtimeMs: info.mtimeMs }
    } catch (error) { if (!missing(error)) throw error }
  }

  private async loadIndex(docs: Documents, warnings: string[]) {
    if (this.loaded) return
    this.loaded = true
    try {
      const source = await this.read(indexName)
      if (!source) return
      this.indexHash = source.hash
      const value = JSON.parse(source.text)
      if (value?.version !== 1 || !value.files || typeof value.files !== 'object' || Array.isArray(value.files)) throw new Error('索引格式无效')
      const entries = Object.entries<IndexEntry>(value.files).filter(([name]) => !legacy.has(name))
      for (const [name, entry] of entries) {
        if (!recognized(name) || !entry || !validFields({ hash: entry.hash }) || !entry.rows || typeof entry.rows !== 'object'
          || Array.isArray(entry.rows) || !Object.values(entry.rows).every(validFields)) {
          throw new Error('索引项目格式无效')
        }
      }
      const local = collections(docs)
      this.adopting = value.profileId !== this.profileId
      this.index = new Map(entries.filter(([name]) => !archiveFile(name) || !this.adopting && docs.todos.todos.length)
        .map(([name, entry]) => [name, exportOnly(name) ? { hash: entry.hash, rows: {} } : entry]))
      // Recover each missing collection independently. Tombstones still count as local records.
      for (const [name, entry] of this.index) {
        if (Object.keys(entry.rows).some(key => local[key.slice(0, key.indexOf(':')) as Kind]?.length === 0)) this.recovering.add(name)

      }
    } catch (error) { warnings.push(indexName + ': ' + message(error)) }
  }

  async scan(docs: Documents, now: number, zone: string): Promise<Scan> {
    const scan: Scan = { adopting: false, sources: new Map(), edits: new Map(), dirty: new Set(), deferred: new Set(), blocked: new Set(), warnings: [], absent: new Set() }
    const block = (name: string, error: unknown) => { scan.blocked.add(name); scan.warnings.push(name + ': ' + message(error)) }
    const titles = planTitles(docs), names = new Set(fixed), recreated = new Set<string>()
    for (const dir of directories) {
      if (this.closed) return scan
      if (dir && this.blocked(scan, dir)) continue
      try {
        const { path, created } = await this.directory(dir)
        if (created) recreated.add(dir)
        for (const entry of await readdir(path)) {
          if (this.closed) return scan
          const name = dir ? dir + '/' + entry : entry
          if (recognized(name)) names.add(name)
          const original = name.replace(recoverySuffix, '')
          if (original !== name && (recognized(original) || original === indexName)) {
            const backup = join(this.path, name)
            const info = lstatSync(backup)
            if (info.isFile() && !info.isSymbolicLink() && installExclusive(backup, join(this.path, original))) {
              unlinkSync(backup)
              if (recognized(original)) names.add(original)
            } else scan.warnings.push(name + ': 已保留中断或并发写入的恢复文件')
          }
        }
      } catch (error) { block(dir || '.', error); if (!dir) return scan }
    }
    await this.loadIndex(docs, scan.warnings)
    scan.adopting = this.adopting
    for (const name of this.index.keys()) names.add(name)
    const trackedRows = new Map([...this.index.values()].flatMap(entry => Object.entries(entry.rows)))
    const tracked = new Set(trackedRows.keys())
    const previouslyAbsent = this.missingOnce
    this.missingOnce = new Set()
    for (const name of names) {
      if (this.blocked(scan, name)) continue
      try {
        const source = await this.read(name)
        const old = this.index.get(name)
        if (source) {
          scan.sources.set(name, source)
          if (!exportOnly(name) && name !== 'AGENT_GUIDE.md' && (scan.adopting || this.recovering.has(name) || source.hash !== old?.hash)) scan.dirty.add(name)
        } else if (old && ![...recreated].some(dir => !dir || name.startsWith(dir + '/'))) {
          if (previouslyAbsent.has(name)) scan.absent.add(name)
          else this.missingOnce.add(name)
        }
      } catch (error) { block(name, error) }
    }
    const parseFirst = (name: string) => name === 'reflections/topics.md' || name.startsWith('plans/')
    const paths = [...scan.dirty].sort((a, b) => Number(parseFirst(b)) - Number(parseFirst(a)) || compare(a, b))
    const catalog = { ...docs, journals: { ...docs.journals, reflectionTopics: [...docs.journals.reflectionTopics] } }
    let retry = this.missingOnce.size ? 350 : Infinity
    let baseline: ReturnType<typeof renderMarkdown> | undefined
    const previousRemovals = this.pendingRemovals
    this.pendingRemovals = new Map()
    for (const name of paths) {
      const source = scan.sources.get(name)!, old = this.index.get(name)
      try {
        const indexed = Object.keys(old?.rows ?? {})
        if (indexed.length && !source.text.trim()) throw new Error('文件为空，已保留现有数据')
        const sourceTime = scan.adopting ? Math.trunc(source.mtimeMs) : now
        const parsed = parseMarkdown(name, source.text, catalog, sourceTime, zone, titles, tracked)
        const keys = new Set(parsed.rows.map(rowKey))
        const removed = indexed.filter(key => !keys.has(key)).length
        if (removed) {
          if (removed > 1) {
            baseline ??= renderMarkdown(docs, now, zone)
            const prefix = source.text.replace(/\r\n/g, '\n').trimEnd()
            if (removed === indexed.length || baseline.get(name)?.text.startsWith(prefix)) {
              throw new Error('文件可能被截断，已保留现有数据，请检查文件内容')
            }
          }
          if (name.startsWith('plans/') && !/^<!-- toolbox:links -->\r?$/m.test(source.text)) {
            throw new Error('计划文件缺少关联任务章节，已保留现有数据')
          }
          // An editor can preserve mtime or leave a parseable prefix during an in-place save.
          const previous = previousRemovals.get(name), observed = Date.now()
          const since = previous?.hash === source.hash ? previous.since : observed
          const remaining = settleMs - (observed - since)
          if (remaining > 0) {
            this.pendingRemovals.set(name, { hash: source.hash, since })
            scan.deferred.add(name)
            scan.warnings.push(name + ': 记录减少，正在等待文件写入稳定')
            retry = Math.min(retry, remaining)
            continue
          }
        }
        scan.edits.set(name, parsed)
        for (const row of parsed.rows) {
          if (row.kind === 'plan') titles.set(row.value.id, String(row.value.title).split('\n')[0]!)
          if (row.kind === 'topic') {
            const topics = catalog.journals.reflectionTopics
            catalog.journals.reflectionTopics = [...topics.filter(topic => topic.id !== row.value.id), row.value as ReflectionTopic]
          }
        }
      } catch (error) { block(name, error) }
    }
    if (Number.isFinite(retry)) this.request(retry)
    if (this.watchWarning) { scan.warnings.push(this.watchWarning); this.watchWarning = null }
    const owners = new Map<string, string[]>()
    for (const [name, parsed] of scan.edits) {
      if (archiveFile(name)) continue
      for (const row of parsed.rows) {
        const key = rowKey(row)
        const files = owners.get(key) ?? []
        files.push(name)
        owners.set(key, files)
      }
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

  private deferred(scan: Scan, name: string) {
    return this.blocked(scan, name) || scan.deferred.has(name) || listFile(name) && this.missingOnce.has(name)
  }

  private deletedNote(scan: Scan, name: string) {
    return !fixed.includes(name) && singleEntry.test(name) && scan.absent.has(name) && scan.sources.has('tasks/active.md')
  }

  apply(scan: Scan, docs: Documents, now: number, zone: string) {
    const lists = collections(docs)
    const rowsByKey = new Map(Object.entries(lists).flatMap(([kind, values]) => values.map(row => [kind + ':' + row.id, row] as const)))
    const old = new Map([...this.index.values()].flatMap(entry => Object.entries(entry.rows)))
    const present = new Set<string>()
    const toggles: { id: string; done: boolean; parent: boolean }[] = []
    const touched = new Map<Journal, boolean>()
    const markReflection = (kind: Kind, row: VaultRow['value'], wasFilled: boolean) => {
      if (kind === 'journal' && (row as Journal).topicId !== null) touched.set(row as Journal, wasFilled)
    }
    for (const [name, parsed] of scan.edits) {
      if (this.deferred(scan, name) || archiveFile(name)) continue
      const prior = this.index.get(name)
      const recovering = this.recovering.has(name)

      for (const row of parsed.rows) {
        const key = rowKey(row), previous = rowsByKey.get(key)
        present.add(key)
        if (!scan.dirty.has(name)) continue
        const priorInFile = get(prior?.rows, key)
        if (!previous) {
          if (!scan.adopting && !recovering && priorInFile && !Object.keys(editablePatch(row.value, priorInFile)).length) continue
          if (row.kind === 'todo' && row.value.done === true && row.value.doneAt === null) row.value.doneAt = now
          row.value.deletedAt = null
          const list = lists[row.kind] as VaultRow['value'][]
          list.push(row.value)
          rowsByKey.set(key, row.value)
          markReflection(row.kind, row.value, false)
          continue
        }
        const previousTs = vaultEffectiveTs(row.kind, previous)
        let foreignTs = 0
        if (scan.adopting) {
          if (row.kind === 'habit') {
            const merged = mergeHabitCheckins(previous as Habit, row.value as Habit, now)
            Object.assign(previous, merged)
          }
          foreignTs = foreignTimestamp(scan.sources.get(name)!, prior, vaultEffectiveTs(row.kind, row.value),
            Object.keys(editablePatch(row.value, priorInFile)).length > 0)
          if (foreignTs <= previousTs) continue
        }
        const reviving = previous.deletedAt !== null && (scan.adopting || !priorInFile || Object.keys(editablePatch(row.value, priorInFile)).length > 0)
        if (previous.deletedAt !== null && !reviving) continue
        // A completed task already moved out of this list is not reopened by a leftover checkbox.
        if (!scan.adopting && !reviving && row.kind === 'todo' && previous.done === true && !priorInFile) continue
        const patch = editablePatch(row.value, scan.adopting ? hashFields(previous) : priorInFile ?? old.get(key))
        if (scan.adopting && row.kind === 'habit') {
          delete patch.completedDates
          delete patch.checkUpdatedAt
        }
        if (row.kind === 'todo') {
          const task = previous as Todo
          if (typeof patch.done === 'boolean' && task.done !== patch.done) toggles.push({ id: task.id, done: patch.done, parent: task.parentId === null })
          delete patch.done
          delete patch.doneAt
          if (priorInFile && !Object.hasOwn(priorInFile, 'rewardPoints') && patch.rewardPoints === 0) delete patch.rewardPoints
          // Delivery state belongs to the scheduler, not a stale editor buffer.
          if (patch.reminder && task.reminder) {
            const next = patch.reminder as Todo['reminder']
            if (next && canonical({ ...next, nextAt: null, lastFiredAt: null }) === canonical({ ...task.reminder, nextAt: null, lastFiredAt: null })) {
              delete patch.reminder
            }
          }
        }
        if (!reviving && !Object.keys(patch).some(key => canonical(previous[key]) !== canonical(patch[key]))) continue
        if (reviving || Object.hasOwn(patch, 'content')) markReflection(row.kind, previous, live(previous) && Boolean((previous as Journal).content?.trim()))
        Object.assign(previous, patch, { deletedAt: null, updatedAt: Math.max(foreignTs, monotonicTs(now, previousTs)) })
      }
    }

    for (const [name, entry] of this.index) if (scan.sources.has(name) && (!scan.edits.has(name) || this.deferred(scan, name))) {
      for (const key of Object.keys(entry.rows)) present.add(key)
    }
    if (!scan.adopting) for (const [name, entry] of this.index) {
      const changed = scan.dirty.has(name) && scan.edits.has(name)
      for (const key of Object.keys(entry.rows)) {
        if (present.has(key) || this.recovering.has(name) || this.deferred(scan, name) || !changed && !this.deletedNote(scan, name)) continue
        const previous = rowsByKey.get(key)
        const kind = key.slice(0, key.indexOf(':')) as Kind
        if (!previous || previous.deletedAt !== null) continue
        markReflection(kind, previous, true)
        previous.updatedAt = previous.deletedAt = monotonicTs(now, vaultEffectiveTs(kind, previous))
      }
    }
    disableLegacyAutoRules(docs.rewards, now)
    for (const [row, wasFilled] of touched) {
      const topic = lists.topic.find(topic => topic.id === row.topicId && live(topic))
      if (topic && live(row)) {
        row.title = topic.name
        settleReflection(docs.rewards, topic, row.dateKey, row.content, now, wasFilled)
      } else if (!live(row) || !row.content.trim()) revokeSource(docs.rewards, 'reflection', row.topicId!, row.dateKey, now)
    }
    for (const entry of toggles.sort((a, b) => Number(b.parent) - Number(a.parent))) {
      const task = rowsByKey.get('todo:' + entry.id) as Todo
      if (live(task) && task.done !== entry.done) toggleTodo(docs, task.id, now, zone)
    }
  }

  async finish(scan: Scan, docs: Documents, now: number, zone: string) {
    const rendered = renderMarkdown(docs, now, zone), titles = planTitles(docs)
    const next = new Map(this.index)
    const accepted = [...scan.edits].filter(([name]) => scan.dirty.has(name) && !this.deferred(scan, name))
    const moved = new Set(accepted.flatMap(([, parsed]) => parsed.rows.map(rowKey)))
    // Advance the edit baseline even if an editor beats the normalized export. A restored
    // line is then an addition, including after a deletion that was already committed to JSON.
    for (const [name, parsed] of accepted) next.set(name, newIndexEntry(scan.sources.get(name)!.hash, parsed))
    for (const name of scan.absent) if (this.deletedNote(scan, name)) next.delete(name)
    const destinations = new Set([...rendered.values()].flatMap(file => file.keys)), covered = new Set<string>()
    const adoptPending = scan.adopting && (scan.deferred.size > 0 || scan.blocked.size > 0 || this.missingOnce.size > 0)

    for (const [name, file] of rendered) {
      if (this.deferred(scan, name) || this.closed || this.missingOnce.has(name) && !file.keys.some(key => moved.has(key))) continue
      try {
        const hash = fingerprint(file.text)
        const expected = scan.sources.get(name)?.hash
        const entry = this.index.get(name)?.hash === hash ? this.index.get(name)! : newIndexEntry(hash, parseMarkdown(name, file.text, docs, now, zone, titles))
        if (hash !== expected && !await atomic(join(this.path, name), file.text, expected, () => !this.closed)) {
          this.request()
          continue
        }
        next.set(name, entry)
        for (const key of file.keys) covered.add(key)
      } catch (error) {
        scan.warnings.push(name + ': ' + message(error))
      }
    }
    const revokedLedgerMonths = new Set(docs.rewards.ledger
      .filter(row => row.revokedAt !== null && isDateKey(row.dayKey))
      .map(row => 'rewards/ledger-' + row.dayKey.slice(0, 7) + '.md'))
    for (const name of new Set([...this.index.keys(), ...scan.edits.keys(), ...revokedLedgerMonths])) {
      // Keep unaffiliated history. A known ledger month left out of the render has no active credit.
      const keepHistory = exportOnly(name) && !revokedLedgerMonths.has(name) && (!archiveFile(name) || !this.index.has(name))
      if (keepHistory || this.deferred(scan, name) || this.missingOnce.has(name) || rendered.has(name) || this.closed) continue
      try {
        const keys = [...Object.keys(this.index.get(name)?.rows ?? {}), ...(scan.edits.get(name)?.rows.map(rowKey) ?? [])]
        if (keys.some(key => destinations.has(key) && !covered.has(key))) continue
        const expected = scan.sources.get(name)?.hash
        if (!replaceVerified(join(this.path, name), expected)) { this.request(); continue }
        next.delete(name)
      } catch (error) { scan.warnings.push(name + ': ' + message(error)) }
    }
    if (!this.closed && !this.blocked(scan, indexName)) {
      const previousHash = this.indexHash
      const index = JSON.stringify({ version: 1, profileId: adoptPending ? null : this.profileId,
        files: Object.fromEntries([...next.entries()].sort(([a], [b]) => compare(a, b))) }) + '\n'
      try {
        const hash = fingerprint(index)
        if (this.indexHash === hash || await atomic(join(this.path, indexName), index, this.indexHash, () => !this.closed)) {
          this.index = next
          this.indexHash = hash
          this.adopting = adoptPending
          for (const [name] of accepted) this.recovering.delete(name)
          if (!scan.warnings.length && (hash !== previousHash || this.status.lastSyncedAt === null)) this.status.lastSyncedAt = now
        } else scan.warnings.push(indexName + ': 索引已在外部修改，重启后重查')
      } catch (error) { scan.warnings.push(indexName + ': ' + message(error)) }
    }
    this.status.warning = scan.warnings.length ? [...new Set(scan.warnings)].join('\n') : null
  }
}
