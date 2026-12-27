import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter, DotCloudReceipt } from '@toolbox/sdk'
import { Drive, DriveIssue, hash, InvalidData, NeedsLogin, stopsExportBatch, verify } from './drive'
import type { Index } from './drive'
import { readJson, writeAtomic } from './storage'

interface RecordData { v: 1; scope: string; epoch: string; parents: string[]; data: unknown; dot?: DotCloudReceipt[] }
interface Checkpoint extends Index {
  nodes: Record<string, RecordData>
  retired?: string[]
  epoch?: string
  fingerprint?: string
  success?: number
  pendingDetails?: true | string[]
  dot?: DotCloudReceipt[]
  dotExported?: boolean
  dotDetails?: string[]
}
interface Backup { time: number; digest: string; json: string; detail: string }
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(Reflect.get(value, k))).join(',') + '}'
}
const fingerprint = (data: unknown) => hash(canonical(data))
// Keep request history separate from restorable business data. Even an older
// client may have written a descendant without carrying over the receipts.
function receiptsOf(state: Checkpoint) {
  const known = new Map<string, DotCloudReceipt>()
  for (const rows of [state.dot, ...Object.values(state.nodes).map(n => n.dot)]) {
    if (!rows) continue
    verify(Array.isArray(rows))
    for (const row of rows) {
      verify(row && typeof row.requestId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(row.requestId) &&
        typeof row.action === 'string' && (row.status === 'applied' || row.status === 'rejected'))
      const {requestId, action, status} = row
      const clean: DotCloudReceipt = {requestId, action, status}
      for (const key of ['id', 'ideaId', 'code'] as const) {
        if (row[key] == null) continue
        verify(typeof row[key] === 'string')
        clean[key] = row[key]
      }
      const old = known.get(requestId)
      if (!old || (status === old.status ? canonical(clean) < canonical(old) : status === 'applied'))
        known.set(requestId, clean)
    }
  }
  return known
}
export class Replica {
  inboxIssue?: string
  constructor(private root: string, private adapter: CloudAdapter) {}
  get id() { return this.adapter.id }
  private get dotKey() { return 'dot.receipts.' + this.id }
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
    return { success: state.success, history, detailPending: !!state.pendingDetails }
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
    this.inboxIssue = undefined
    const a = this.adapter
    const state = await readJson<Checkpoint>(this.checkpoint, { files: {}, nodes: {} })
    const old = restore && (await this.history()).find(b => b.digest === restore)
    if (restore && !old) throw new InvalidData()
    const first = !state.success
    const local = await a.snapshot()
    if (first || restore) await this.backup(local)
    const files = await drive.collection(`Toolbox-v1-${a.id}-`, state)
    const put = files.put, read = files.read, namesOnDrive = files.names
    const staged = new Map<string,string>()
    const inventory:Record<string,number> = {}
    const retain = async (source:string,name:string,bytes:Uint8Array) => {
      files.check()
      await this.preserve(source,name,bytes)
      inventory[source+'/'+name]=bytes.byteLength
    }
    const archive = async (source: 'local' | 'merged', data: unknown) => {
      const bytes = Buffer.from(JSON.stringify(data))
      await retain(source,'r-'+hash(bytes),bytes)
    }
    if (first || restore) await archive('local', local)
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
    const heads = names.filter(key => !parents.has(key))
    const current = heads.filter(k => state.nodes[k]!.epoch === epoch)
    verify(!names.length || current.length)
    files.check()
    const remote = current.map(k => state.nodes[k]!.data)
    const reset = !first && epoch > (state.epoch ?? '')
    const base = reset ? remote[0] : local
    let result = await a.reconcile(base, remote, first, files, old ? JSON.parse(old.json) : undefined)
    const known = receiptsOf(state)
    let received = false, inboxIssue: string | undefined
    if (!restore && !reset && a.receiveDot && a.dotEnabled?.()) {
      try {
        const text = await drive.dotInbox(state)
        files.check()
        if (a.dotEnabled()) {
          const batch = a.receiveDot(result, text, new Set(known.keys()))
          verify(batch.receipts.length || fingerprint(batch.data) === fingerprint(result))
          verify(batch.receipts.every(r => !known.has(r.requestId)))
          for (const receipt of batch.receipts) known.set(receipt.requestId, receipt)
          result = batch.data
          received = batch.receipts.length > 0
        }
      } catch (e) {
        files.check()
        if (e instanceof NeedsLogin) throw e
        inboxIssue = e instanceof DriveIssue ? e.message : '读取失败，稍后重试'
      }
    }
    const check = () => {
      files.check()
      if (received && !a.dotEnabled?.()) throw Error('编辑期间有新改动')
    }
    const dot = [...known.keys()].sort().map(id => known.get(id)!)
    if (first || restore) {
      await archive('merged', result)
      await this.backup(result)
      const names=[...staged.keys()].sort()
      const json=canonical(inventory)
      const manifest=join(this.root,a.id+'-backup','manifest-'+hash(json)+'.json')
      await writeAtomic(manifest,json)
      verify(await readFile(manifest,'utf8')===json)
      for(const key of names) { files.check(); await put(key,await files.read(key)) }
    }
    const changed = fingerprint(result) !== fingerprint(local)
    if (changed && !first && !restore) await this.backup(local)
    if (restore) epoch = String(Number(epoch.slice(0, 12)) + 1).padStart(12, '0') + '-' + randomUUID().replaceAll('-', '')
    const dirty = first || fingerprint(local) !== state.fingerprint
    if (restore || received || (!reset && dirty && !remote.some(doc => fingerprint(doc) === fingerprint(result)))) {
      const node: RecordData = { v: 1, scope: a.id, epoch, parents: heads, data: result }
      if (dot.length) node.dot = dot
      const bytes = Buffer.from(JSON.stringify(node))
      const key = 'r-' + hash(bytes)
      check()
      await put(key, bytes)
      state.nodes[key] = node
      heads.forEach(parent => parents.add(parent))
    }
    // Obsolete payloads stay in Drive. Only their hashes are needed to recognize current heads.
    for (const parent of parents) delete state.nodes[parent]
    state.retired = [...parents]
    files.check()
    // Preserve both sides even if the plugin or the process stops during materialization.
    if (changed && !first && !restore) await this.backup(result)
    files.check()
    check()
    const saved = await a.apply(local, result, check)
    verify(fingerprint(saved) === fingerprint(await a.snapshot()))
    files.check()
    // Commit the pending export with the data. A crash can repeat an export,
    // but a missing ETag must never roll back a successful business sync.
    if (a.details && (first || dirty || changed || restore)) state.pendingDetails = true
    if (!a.dotEnabled?.() || canonical(state.dot ?? []) !== canonical(dot)) delete state.dotExported
    if (dot.length) state.dot = dot
    if (!a.dotEnabled?.()) delete state.dotDetails
    else if (state.pendingDetails !== true) {
      const missing = a.dotDetailKeys?.filter(key => !state.dotDetails?.includes(key)) ?? []
      if (!state.dotExported) missing.push(this.dotKey)
      if (missing.length) state.pendingDetails = [...new Set([...(state.pendingDetails ?? []), ...missing])]
    }
    state.fingerprint = fingerprint(saved)
    state.epoch = epoch
    state.success = Date.now()
    files.check()
    if (first || changed || dirty) await this.backup(saved)
    files.check()
    await writeAtomic(this.checkpoint, JSON.stringify(state))
    if (!deferDetails && state.pendingDetails) await this.exportDetails(drive)
    this.inboxIssue = inboxIssue
  }

  async exportDetails(drive: Drive) {
    const state = await readJson<Checkpoint>(this.checkpoint, { files: {}, nodes: {} })
    if (!state.pendingDetails) return
    const saved = await this.adapter.snapshot()
    // Don't publish an edit that has not yet been committed to Drive.
    if (fingerprint(saved) !== state.fingerprint) return
    const pending = state.pendingDetails
    const docs = (this.adapter.details?.(saved) ?? []).filter(doc => pending === true || pending.includes(doc.key))
    if (!state.dotExported && this.adapter.dotEnabled?.() && (pending === true || pending.includes(this.dotKey))) {
      const content = (state.dot ?? []).map(r => canonical(r) + '\n').join('')
      docs.unshift({path: ['Dot'], key: this.dotKey, title: 'Toolbox Dot 回执-' + this.id + '.txt', content})
    }
    const remaining = new Set(docs.map(doc => doc.key))
    verify(docs.length === remaining.size)
    let failure: unknown
    for (const doc of docs) {
      if (drive.signal.aborted) break
      const dotDetail = this.adapter.dotDetailKeys?.includes(doc.key)
      if ((doc.key === this.dotKey || dotDetail) && !this.adapter.dotEnabled?.()) {
        // Details prepared before a privacy / opt-in change cannot be published as Dot data.
        if (doc.key === this.dotKey || !this.adapter.details?.(saved).some(d => d.key === doc.key)) continue
      }
      try {
        await drive.detail(state, doc.path, doc.key, doc.title, doc.content)
        if (doc.key === this.dotKey) state.dotExported = true
        if (dotDetail && this.adapter.dotEnabled?.() && !state.dotDetails?.includes(doc.key))
          (state.dotDetails ??= []).push(doc.key)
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
