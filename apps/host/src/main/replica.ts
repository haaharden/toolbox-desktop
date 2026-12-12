import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { CloudAdapter } from '@toolbox/sdk'
import { Drive, hash, InvalidData, verify } from './drive'
import type { Index } from './drive'
import { readJson, writeAtomic } from './storage'

interface RecordData { v: 1; scope: string; epoch: string; parents: string[]; data: unknown }
interface Checkpoint extends Index {
  nodes: Record<string, RecordData>
  retired?: string[]
  epoch?: string
  fingerprint?: string
  success?: number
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
    return { success: state.success, history }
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
  async run(drive: Drive, restore?: string) {
    const a = this.adapter
    const state = await readJson<Checkpoint>(this.checkpoint, { files: {}, nodes: {} })
    const old = restore && (await this.history()).find(b => b.digest === restore)
    if (restore && !old) throw new InvalidData()
    const first = !state.success
    const local = await a.snapshot()
    if (first || restore) await this.backup(local)
    const files = await drive.collection(prefixFor(a), state)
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
      // Drive app data has no trash. Never interpret a vanished head as an empty cloud.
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
    const changed = fingerprint(result) !== fingerprint(local)
    if (changed && !first && !restore) await this.backup(local)
    if (restore) epoch = String(Number(epoch.slice(0, 12)) + 1).padStart(12, '0') + '-' + randomUUID().replaceAll('-', '')
    const dirty = first || fingerprint(local) !== state.fingerprint
    if (!a.prefix && (restore || (!reset && dirty && !remote.some(doc => fingerprint(doc) === fingerprint(result))))) {
      const node: RecordData = { v: 1, scope: a.id, epoch, parents: heads, data: result }
      const bytes = Buffer.from(JSON.stringify(node))
      const key = 'r-' + hash(bytes)
      await files.put(key, bytes)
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
    // Plugin adapters reject stale commits. Keep the exact observed projection for zero-write pulls.
    state.fingerprint = fingerprint(saved)
    state.epoch = epoch
    state.success = Date.now()
    files.check()
    if (first || changed || dirty) await this.backup(saved)
    files.check()
    await writeAtomic(this.checkpoint, JSON.stringify(state))
    await a.committed?.()
  }
}
