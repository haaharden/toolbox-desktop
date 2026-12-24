import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

export interface RestorePoint {
  id: string
  createdAt: number
  version: string
  bytes: number
  files: number
  kind: 'manual' | 'upgrade' | 'before-restore'
}

type Entry = { path: string; size: number; sha256: string } | { path: string }
const idPattern = /^[a-f0-9]{64}$/
const active = new Set<string>()

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Unsafe or inconsistent local recovery data')
}

function digest(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

async function stat(path: string) {
  try { return await lstat(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

// Check from the volume root down, never through an unchecked parent junction.
async function directory(path: string, create = false): Promise<boolean> {
  const parent = dirname(path)
  if (parent !== path && !await directory(parent, create)) return false
  const info = await stat(path)
  if (info) check(info.isDirectory() && !info.isSymbolicLink())
  else if (create) await mkdir(path)
  return !!info || create
}

async function file(path: string) {
  const info = await lstat(path)
  check(info.isFile() && info.nlink === 1)
  return info
}

// Only filesystem enumeration supplies copy paths. Manifest paths are never opened.
async function tree(root: string, copyTo?: string, inspectOnly = false) {
  check(await directory(root))
  const entries: Entry[] = []
  let bytes = 0, files = 0
  async function walk(from: string, prefix: string, to?: string) {
    if (to) await mkdir(to)
    for (const name of (await readdir(from)).sort()) {
      check(!/[\\/:\0]|[. ]$/.test(name) && !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(name))
      const path = prefix + name
      const source = join(from, name)
      const dest = to && join(to, name)
      const info = await lstat(source)
      if (info.isDirectory()) {
        entries.push({ path: path + '/' })
        await walk(source, path + '/', dest)
      } else {
        check(info.isFile() && info.nlink === 1)
        if (inspectOnly) continue
        const hash = createHash('sha256')
        const stream = createReadStream(source)
        if (dest) {
          stream.on('data', chunk => { hash.update(chunk) })
          await pipeline(stream, createWriteStream(dest, { flags: 'wx', flush: true }))
        } else {
          for await (const chunk of stream) hash.update(chunk)
        }
        const after = await file(source)
        check(stream.bytesRead === info.size && after.size === info.size && after.mtimeMs === info.mtimeMs && after.ino === info.ino)
        entries.push({ path, size: info.size, sha256: hash.digest('hex') })
        bytes += info.size
        files++
      }
    }
  }
  await walk(root, '', copyTo)
  return { entries, bytes, files }
}

type Tree = Awaited<ReturnType<typeof tree>>

function match(actual: Tree, expected: Tree) {
  check(actual.files === expected.files && actual.bytes === expected.bytes && JSON.stringify(actual.entries) === JSON.stringify(expected.entries))
}

/** Exclusive cold-start maintenance only. A failed recovery must block plugin startup. */
export class LocalRecovery {
  private readonly live: string
  private readonly root: string
  private readonly pending: string

  constructor(profile: string, private readonly version: string, private readonly validate: (dataDir: string, reportSqlite?: (records: number | null) => void) => Promise<void>) {
    this.live = resolve(profile, 'plugins/todo/data')
    this.root = resolve(profile, 'local-recovery')
    this.pending = join(this.root, 'pending')
  }

  private async run<T>(operation: () => Promise<T>, recovering = false) {
    const key = this.root.toLowerCase()
    check(!active.has(key))
    active.add(key)
    try {
      await directory(this.root, true)
      if (!recovering) check(!await stat(this.pending))
      return await operation()
    } finally { active.delete(key) }
  }

  // Probe only for journal presence relative to the host profile. Never open
  // a point or follow a redirected store, even when initialization failed.
  async hasPending() {
    const info = await stat(this.root)
    if (!info) return false
    check(info.isDirectory() && !info.isSymbolicLink())
    return !!await stat(this.pending)
  }

  async prepare() {
    await this.run(() => readdir(this.root))
  }

  private async manifest(id: string) {
    check(typeof id === 'string' && idPattern.test(id))
    const dir = join(this.root, id)
    check(await directory(dir))
    const path = join(dir, 'manifest.json')
    await file(path)
    const raw = await readFile(path)
    check(digest(raw) === id)
    const data = JSON.parse(raw.toString('utf8'))
    const { createdAt, version, bytes, files, kind } = data
    check(data.format === 1 && Number.isSafeInteger(createdAt) && Number.isFinite(new Date(createdAt).getTime()) && typeof version === 'string'
      && Number.isSafeInteger(bytes) && Number.isSafeInteger(files) && Array.isArray(data.entries)
      && ['manual', 'upgrade', 'before-restore'].includes(kind))
    const point: RestorePoint = { id, createdAt, version, bytes, files, kind }
    return { point, expected: data as Tree, payload: join(dir, 'data') }
  }

  async list() {
    return this.run(async () => {
      const points: RestorePoint[] = []
      let inaccessible = 0
      for (const id of await readdir(this.root)) {
        if (!idPattern.test(id)) continue
        // One broken manifest must not make the other recovery choices inaccessible.
        try { points.push((await this.manifest(id)).point) }
        catch { inaccessible++ }
      }
      points.sort((a, b) => b.createdAt - a.createdAt)
      return { points, inaccessible }
    })
  }

  private async validated(path: string, expected: Tree, reportSqlite?: (records: number | null) => void) {
    check(expected.files > 0)
    match(await tree(path), expected)
    await this.validate(path, reportSqlite)
    match(await tree(path), expected)
  }

  async verify(id: string): Promise<RestorePoint> {
    return this.run(async () => {
      const { point, payload, expected } = await this.manifest(id)
      await this.validated(payload, expected)
      return point
    })
  }

  async preview(id: string) {
    return this.run(async () => {
      const { payload, expected } = await this.manifest(id)
      let sqlite: { records: number | null } | undefined
      await this.validated(payload, expected, records => { sqlite = { records } })
      const current = await directory(this.live) ? await tree(this.live) : undefined
      const remaining = new Map<string, string>()
      for (const file of current?.entries ?? []) if ('sha256' in file) remaining.set(file.path, file.sha256)
      let added = 0, changed = 0
      for (const file of expected.entries) {
        if (!('sha256' in file)) continue
        if (!remaining.has(file.path)) added++
        else if (remaining.get(file.path) !== file.sha256) changed++
        remaining.delete(file.path)
      }
      return { id, current, diff: { added, changed, removed: remaining.size, ...(sqlite ? { sqlite } : {}) } }
    })
  }

  private async publish(kind: RestorePoint['kind'], initial: Tree) {
    const nonce = randomUUID()
    const temp = join(this.root, 'creating-' + nonce)
    await mkdir(temp)
    try {
      const payload = join(temp, 'data')
      match(await tree(this.live, payload), initial)
      if (kind === 'before-restore') match(await tree(payload), initial)
      else await this.validated(payload, initial)
      const { files, bytes, entries } = initial
      const meta = { createdAt: Date.now(), version: this.version, kind, files, bytes }
      const raw = JSON.stringify({ format: 1, nonce, ...meta, entries })
      const id = digest(raw)
      await writeFile(join(temp, 'manifest.json'), raw, { flag: 'wx', flush: true })
      match(await tree(this.live), initial)
      await rename(temp, join(this.root, id))
      return { id, ...meta }
    } finally { await rm(temp, { recursive: true, force: true }) }
  }

  async backupForUpgrade() {
    if (!await directory(this.live) || !(await readdir(this.live)).length) return
    await this.create('upgrade')
  }

  async create(kind: 'manual' | 'upgrade' = 'manual'): Promise<RestorePoint> {
    return this.run(async () => {
      check(kind === 'manual' || kind === 'upgrade')
      return this.publish(kind, await tree(this.live))
    })
  }

  async remove(id: string): Promise<void> {
    return this.run(async () => {
      check(typeof id === 'string' && idPattern.test(id))
      const dir = join(this.root, id)
      if (!await directory(dir)) return
      await tree(dir, undefined, true)
      await this.discard(dir)
    })
  }

  // Retire atomically: a crash during recursive deletion cannot leave a partial point or journal.
  private async discard(dir: string) {
    const trash = join(this.root, 'retired-' + randomUUID())
    await rename(dir, trash)
    await rm(trash, { recursive: true, force: true })
  }

  async restore(id: string, preview?: { id: string; current: Tree | undefined }): Promise<void> {
    return this.run(async () => {
      const { payload, expected } = await this.manifest(id)
      const initial = await directory(this.live) ? await tree(this.live) : undefined
      if (preview) {
        check(preview.id === id && !!preview.current === !!initial)
        if (initial && preview.current) match(initial, preview.current)
      }
      const temp = join(this.root, 'restoring-' + randomUUID())
      await mkdir(temp)
      try {
        const next = join(temp, 'next')
        match(await tree(payload, next), expected)
        await this.validated(next, expected)
        const previous = initial && await this.publish('before-restore', initial)
        await directory(dirname(this.live), true)
        await writeFile(join(temp, `${id}.${previous?.id ?? 'missing'}`), '', { flag: 'wx', flush: true })
        match(await tree(payload), expected)
        match(await tree(next), expected)
        if (initial) match(await tree(this.live), initial)
        else check(!await directory(this.live))
        await rename(temp, this.pending)
      } finally { await rm(temp, { recursive: true, force: true }) }

      try {
        if (initial) await rename(this.live, join(this.pending, 'old'))
        await rename(join(this.pending, 'next'), this.live)
      } catch (error) {
        if (initial) await this.reconcile()
        throw error
      }
      await this.reconcile()
    })
  }

  async recoverInterrupted(): Promise<void> {
    return this.run(() => this.reconcile(), true)
  }

  private async reconcile() {
    if (!await directory(this.pending)) return
    const old = join(this.pending, 'old'), next = join(this.pending, 'next')
    const markers = (await readdir(this.pending)).filter(name => name !== 'old' && name !== 'next')
    const marker = markers[0]
    check(markers.length === 1 && marker && /^[a-f0-9]{64}\.([a-f0-9]{64}|missing)$/.test(marker))
    check((await file(join(this.pending, marker))).size === 0)
    const target = marker.slice(0, 64), previous = marker.slice(65)
    const hasOld = await directory(old), hasNext = await directory(next), live = await directory(this.live)
    if (previous !== 'missing') {
      const backup = await this.manifest(previous)
      check(backup.point.kind === 'before-restore')
      match(await tree(hasOld ? old : this.live), backup.expected)
      if (hasNext) {
        // No second rename: undo the first, or recognize an already rolled-back transaction.
        check(hasOld !== live)
        if (hasOld) await rename(old, this.live)
        return this.discard(this.pending)
      }
      check(hasOld && live)
      match(await tree(backup.payload), backup.expected)
    } else {
      check(!hasOld && hasNext !== live)
    }
    const { expected } = await this.manifest(target)
    if (hasNext) {
      await this.validated(next, expected)
      await rename(next, this.live)
    } else {
      // The second rename committed the already validated tree. Never run domain code on live.
      check(expected.files > 0)
      match(await tree(this.live), expected)
    }
    await this.discard(this.pending)
  }
}
