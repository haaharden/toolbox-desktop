import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter } from '@toolbox/sdk'
import { Drive, hash, InvalidData, NeedsLogin, stopsExportBatch, verify } from './drive'
import type { Index } from './drive'
import { readJson, writeAtomic } from './storage'

interface RecordData { v: 1; scope: string; epoch: string; parents: string[]; data: unknown }
interface Checkpoint extends Index {
  nodes: Record<string, RecordData>
  retired?: string[]
  epoch?: string
  fingerprint?: string
  success?: number
  pendingDetails?: true | string[]
  inboxPending?: boolean
}
interface Backup { time: number; digest: string; json: string; detail: string }
export const prefixFor = (a: CloudAdapter) => a.prefix ?? `Toolbox-v1-${a.id}-`
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(Reflect.get(value, k))).join(',') + '}'
}
const fingerprint = (data: unknown) => hash(canonical(data))
export class Replica {
  constructor(private root: string, private adapter: CloudAdapter) {}
  get id() { return this.adapter.id }
  private get checkpoint() { return join(this.root, this.adapter.id + '.json') }
  private get versions() { return join(this.root, this.adapter.id + '-versions.json') }
  private async history() {
    const backups = await readJson<Backup[]>(this.versions, [])
    for (const b of backups) verify(hash(b.json) === b.digest)
    return backups
  }
  async status() {
    const state = await readJson<Partial<Checkpoint>>(this.checkpoint, {})
    const history = (await this.history()).map(({ time, digest, detail }) => ({ time, digest, detail }))
    return { success: state.success, history, detailPending: !!state.pendingDetails, inboxPending: !!state.inboxPending }
  }
  private async backup(data: unknown) {
    const rows = await this.history(), json = JSON.stringify(data), digest = hash(json)
    if (rows[0]?.digest === digest) return
    const entry = { json, digest, time: Date.now(), detail: this.adapter.describe(data) }
    await writeAtomic(this.versions, JSON.stringify([entry, ...rows].slice(0, 20)))
    verify((await this.history())[0]?.digest === digest)
  }
  async protect() {
    await this.backup(await this.adapter.snapshot())
  }
  private async preserve(source: string, name:string, bytes:Uint8Array) {
    verify(/^[br]-[0-9a-f]{64}$/.test(name) && hash(bytes) === name.slice(2))
    const folder = join(this.root, this.adapter.id + '-backup',source)
    await mkdir(folder,{ recursive:true,mode:0o700 })
    const path = join(folder,name)
    const existing = await readFile(path).catch(e => { if (e.code !== 'ENOENT') throw e })
    if (!existing) {
      const temp = path + '.' + randomUUID()
      try {
        await writeFile(temp,bytes,{flag:'wx',mode:0o600})
        await rename(temp,path)
      } finally { await rm(temp,{force:true}) }
    }
    verify(hash(await readFile(path)) === name.slice(2))
  }
  async run(drive: Drive, restore?: string, deferDetails = false) {
    const a = this.adapter
    const state = await readJson<Checkpoint>(this.checkpoint, { files: {}, nodes: {} })
    const old = restore && (await this.history()).find(b => b.digest === restore)
    if (restore && !old) throw new InvalidData()
    const first = !state.success
    if (!first && !restore && a.receive) {
      try {
        await a.receive(() => drive.inbox(state))
        state.inboxPending = undefined
      } catch (error) {
        drive.signal.throwIfAborted()
        if (error instanceof NeedsLogin) throw error
        state.inboxPending = true
      }
    }
    const local = await a.snapshot()
    if (first || restore) await this.backup(local)
    const files = await drive.collection(prefixFor(a), state)
    const put = files.put, read = files.read, namesOnDrive = files.names
    const staged = new Map<string,string>()
    const inventory:Record<string,number> = {}
    const retain = async (source:string,name:string,bytes:Uint8Array) => {
      files.check()
      await this.preserve(source,name,bytes)
      inventory[source+'/'+name]=bytes.byteLength
    }
    files.archive = async (source,data) => {
      verify(['local','merged','device'].includes(source))
      const bytes = Buffer.from(JSON.stringify(data))
      await retain(source,'r-'+hash(bytes),bytes)
    }
    if(first || restore) await files.archive('local',local)
    const cache = async (source:string, name:string, bytes:Uint8Array) => {
      await retain(source,name,bytes)
      staged.set(name,join(this.root,a.id+'-backup',source,name))
    }
    files.names = () => [...new Set([...namesOnDrive(),...staged.keys()])]
    files.read = async name => {
      const bytes = staged.has(name) ? await readFile(staged.get(name)!) : await read(name)
      verify(hash(bytes)===name.slice(2))
      return bytes
    }
    files.put = async (name,bytes) => {
      if (first || restore) await cache('local',name,bytes)
      else await put(name,bytes)
    }
    files.recover = async name => {
      verify(/^b-[0-9a-f]{64}$/.test(name))
      for (const source of ['local','source']) {
        const bytes=await readFile(join(this.root,a.id+'-backup',source,name)).catch(e=>{if(e.code!=='ENOENT') throw e})
        if(bytes){ verify(hash(bytes)===name.slice(2)); return bytes }
      }
      return undefined
    }
    files.preserve = (name,bytes) => retain('source',name,bytes)
    const names = files.names().filter(n => n.startsWith('r-'))
    const retired = new Set(state.retired)
    const parents = new Set(retired)
    let epoch = ''
    // Reader v1 owns its own immutable record format and lazy body downloads.
    if (!a.prefix) {
      for (const key of names) {
        if (retired.has(key)) continue
        const node: RecordData = state.nodes[key] ?? JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await files.read(key)))
        verify(node.v === 1 && node.scope === a.id && Array.isArray(node.parents) && node.data &&
          (node.epoch === '' || /^\d{12}-[a-f0-9]{32}$/.test(node.epoch)))
        node.parents.forEach(p => { verify(/^r-[a-f0-9]{64}$/.test(p)); parents.add(p) })
        state.nodes[key] = node
        if (node.epoch > epoch) epoch = node.epoch
      }
      // Never interpret a vanished head as an empty cloud.
      for (const key of Object.keys(state.nodes)) verify(names.includes(key) || parents.has(key))
    }
    const heads = a.prefix ? [] : names.filter(key => !parents.has(key))
    const current = heads.filter(k => state.nodes[k]!.epoch === epoch)
    verify(a.prefix || !names.length || current.length)
    files.check()
    const remote = current.map(k => state.nodes[k]!.data)
    const reset = !first && epoch > (state.epoch ?? '')
    const base = reset ? remote[0] : local
    const result = await a.reconcile(base, remote, first, files, old ? JSON.parse(old.json) : undefined)
    // The reader returns device-only seen/removed fields for apply(), not for sync.
    const { books, revisions } = result as {books?:unknown;revisions?:unknown}
    const merged = a.prefix ? {books,revisions} : result
    if (first || restore) {
      await files.archive('merged',merged)
      await this.backup(merged)
      const names=[...staged.keys()].sort()
      const json=canonical(inventory)
      const manifest=join(this.root,a.id+'-backup','manifest-'+hash(json)+'.json')
      await writeAtomic(manifest,json)
      verify(await readFile(manifest,'utf8')===json)
      for(const key of names) { files.check(); await put(key,await files.read(key)) }
    }
    const changed = fingerprint(merged) !== fingerprint(local)
    if (changed && !first && !restore) await this.backup(local)
    if (restore) epoch = String(Number(epoch.slice(0, 12)) + 1).padStart(12, '0') + '-' + randomUUID().replaceAll('-', '')
    const dirty = first || fingerprint(local) !== state.fingerprint
    if (!a.prefix && (restore || (!reset && dirty && !remote.some(doc => fingerprint(doc) === fingerprint(result))))) {
      const node: RecordData = { v: 1, scope: a.id, epoch, parents: heads, data: result }
      const bytes = Buffer.from(JSON.stringify(node))
      const key = 'r-' + hash(bytes)
      await put(key, bytes)
      state.nodes[key] = node
      heads.forEach(parent => parents.add(parent))
    }
    // Obsolete payloads stay in Drive. Only their hashes are needed to recognize current heads.
    for (const parent of parents) delete state.nodes[parent]
    state.retired = [...parents]
    files.check()
    // Preserve both sides even if the plugin or the process stops during materialization.
    if (changed && !a.prefix) await this.backup(result)
    files.check()
    const saved = await a.apply(local, result, files.check)
    verify(fingerprint(saved) === fingerprint(await a.snapshot()))
    files.check()
    // Commit the pending export with the data. A crash can repeat an export,
    // but a missing ETag must never roll back a successful business sync.
    if (a.details && (first || dirty || changed || restore)) state.pendingDetails = true
    state.fingerprint = fingerprint(saved)
    state.epoch = epoch
    state.success = Date.now()
    files.check()
    if (first || changed || dirty) await this.backup(saved)
    files.check()
    await writeAtomic(this.checkpoint, JSON.stringify(state))
    if (!deferDetails && state.pendingDetails) await this.exportDetails(drive)
  }

  async exportDetails(drive: Drive) {
    const state = await readJson<Checkpoint>(this.checkpoint, { files: {}, nodes: {} })
    if (!state.pendingDetails || !this.adapter.details) return
    const saved = await this.adapter.snapshot()
    // Don't publish an edit that has not yet been committed to Drive.
    if (fingerprint(saved) !== state.fingerprint) return
    const pending = state.pendingDetails
    const docs = this.adapter.details(saved, state.files).filter(doc => pending === true || pending.includes(doc.key))
    const remaining = new Set(docs.map(doc => doc.key))
    verify(docs.length === remaining.size)
    let failure: unknown
    for (const doc of docs) {
      if (drive.signal.aborted) break
      try {
        await drive.detail(state, doc.path, doc.key, doc.title, doc.content)
        remaining.delete(doc.key)
      } catch (error) {
        if (error instanceof NeedsLogin || stopsExportBatch(error)) {
          failure = error
          break
        }
        failure ??= error
      }
    }
    // A new business pass waits for this checkpoint, including on cancellation.
    state.pendingDetails = remaining.size ? [...remaining] : undefined
    await writeAtomic(this.checkpoint, JSON.stringify(state))
    drive.signal.throwIfAborted()
    if (failure instanceof NeedsLogin) throw failure
    return failure
  }
}
