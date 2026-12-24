import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter, PluginHostContext } from '@toolbox/sdk'
import type { Symptom, SymptomData } from '../shared'

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('记录格式无效，请检查时间与症状')
}
const timestamp = (v: number) => Number.isSafeInteger(v) && v > 0
function record(value: unknown): Symptom {
  const row = value as Symptom
  requireValid(row && typeof row.id === 'string' && /^[0-9a-f-]{36}$/.test(row.id))
  const { id, occurredAt, labels, severity, note, createdAt, updatedAt, deletedAt } = row
  requireValid(typeof occurredAt === 'string' && /^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(occurredAt))
  const date = new Date(occurredAt + ':00Z')
  requireValid(Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 16) === occurredAt)
  requireValid(Array.isArray(labels) && labels.length && labels.every(s => typeof s === 'string' && s.trim()))
  requireValid(['', '轻', '中', '重'].includes(severity) && typeof note === 'string')
  requireValid(timestamp(createdAt) && timestamp(updatedAt) && updatedAt >= createdAt && (deletedAt === null || deletedAt === updatedAt))
  return { id, occurredAt, labels, severity, note, createdAt, updatedAt, deletedAt }
}
function decode(value: unknown): SymptomData {
  const doc = value as SymptomData
  requireValid(doc?.version === 1 && Array.isArray(doc.records))
  const records = doc.records.map(record).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  requireValid(new Set(records.map(r => r.id)).size === records.length)
  return { version: 1, records }
}

export function mergeSymptoms(docs: unknown[]) {
  const rows = new Map<string, Symptom>()
  for (const doc of docs) for (const row of decode(doc).records) {
    const old = rows.get(row.id)
    if (!old || row.updatedAt > old.updatedAt || (row.updatedAt === old.updatedAt &&
      (Number(!!row.deletedAt) > Number(!!old.deletedAt) ||
        (row.deletedAt === old.deletedAt && JSON.stringify(row) > JSON.stringify(old))))) rows.set(row.id, row)
  }
  return decode({ version: 1, records: [...rows.values()] })
}

export class SymptomStore {
  private tail = Promise.resolve()
  private readonly file: string
  constructor(private ctx: PluginHostContext, private dir: string) {
    this.file = join(dir, 'symptoms.json')
  }
  async start() {
    await mkdir(this.dir, { recursive: true })
    // Only recover missing / truncated bytes. A newer schema must never be downgraded.
    try {
      JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(await readFile(this.file)))
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
      if (!missing && !(error instanceof SyntaxError || error instanceof TypeError)) return
      try {
        const backup = decode(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(await readFile(this.file + '.bak'))))
        if (!missing) await rename(this.file, this.file + '.corrupt-' + randomUUID())
        await this.replace(this.file, backup)
      } catch { /* Leave unavailable files intact. A read failure stays local to this group. */ }
    }
  }
  private async replace(file: string, data: SymptomData, check?: () => void) {
    const temp = file + '.' + randomUUID()
    try {
      await writeFile(temp, JSON.stringify(data), { flush: true })
      check?.()
      await rename(temp, file)
    } finally { await rm(temp, { force: true }) }
  }
  stop() { return this.tail }
  private async load(): Promise<SymptomData> {
    try { return decode(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(await readFile(this.file)))) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('无法读取本地记录，请检查备份')
      return { version: 1, records: [] }
    }
  }
  private commit(change: (doc: SymptomData) => SymptomData, check?: () => void) {
    const run = this.tail.then(async () => {
      const current = await this.load()
      const next = decode(change(current))
      if (JSON.stringify(current) === JSON.stringify(next)) return next
      if (current.records.length) await this.replace(this.file + '.bak', current, check)
      await this.replace(this.file, next, check)
      if (!check && this.ctx.cloud?.active('symptoms')) this.ctx.cloud.edited()
      this.ctx.emit('symptomsChanged', null)
      return next
    })
    this.tail = run.then(() => {}, () => {})
    return run
  }
  async list() { return (await this.load()).records.filter(r => !r.deletedAt) }
  async edit(value: unknown, remove = false) {
    const draft = value as Symptom
    let saved!: Symptom
    await this.commit(current => {
      const old = current.records.find(row => row.id === draft.id)
      if (old?.deletedAt || (old?.updatedAt ?? 0) !== draft.updatedAt || (remove && !old)) {
        throw Error('记录已变更，请重新打开')
      }
      const stamp = Math.max(Date.now(), draft.updatedAt + 1)
      saved = record({ ...(remove ? old : draft), createdAt: old?.createdAt ?? stamp, updatedAt: stamp, deletedAt: remove ? stamp : null })
      return { version: 1, records: current.records.filter(r => r.id !== draft.id).concat(saved) }
    })
    return saved
  }
  adapter(): CloudAdapter {
    return {
      id: 'symptoms', title: 'SIBO 症状', snapshot: () => this.load(),
      describe: () => '独立记录',
      reconcile: async (local, heads, _first, _files, restore) =>
        mergeSymptoms(restore !== undefined ? [restore] : [local, ...heads]),
      apply: (before, result, check) => this.commit(current => {
        check()
        if (JSON.stringify(current) !== JSON.stringify(decode(before))) throw Error('同步期间记录已修改，请重试')
        return decode(result)
      }, check),
    }
  }
}
