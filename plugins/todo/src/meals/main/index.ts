import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CloudAdapter, CloudFiles, PluginHostContext } from '@toolbox/sdk'
import { mealLabels, type Meal, type MealData, type MealType } from '../shared'
import { data, decode, details, isHash, merge } from './model'

const maxBytes = 24 * 1024 * 1024
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const jpeg = (bytes: Uint8Array) => bytes.length >= 4 && bytes.length <= maxBytes &&
  bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217
const pad = (n: number) => String(n).padStart(2, '0')
const active = (r: Meal) => r.deletedAt === null

async function read(path: string) {
  try { return await readFile(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}
async function replace(path: string, body: string | Uint8Array, check?: () => void) {
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, body, { flush: true })
    // Windows can briefly deny replacement while a list refresh still holds the file.
    // Retry the atomic rename only, and always recheck cancellation before committing.
    for (let attempt = 0; ; attempt++) {
      check?.()
      try { await rename(temp, path); return }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error
        await delay(15 * 2 ** attempt)
      }
    }
  } finally { await rm(temp, { force: true }) }
}

type Edit = { id?: string; updatedAt?: number; capturedAt?: number; mealType: MealType; note: string; jpeg?: string }

export class MealStore {
  private tail = Promise.resolve()
  private stopped = false
  private readonly file: string
  constructor(private readonly ctx: PluginHostContext, private readonly dataDir: string) {
    this.file = join(dataDir, 'meals.json')
  }

  async start() { await mkdir(this.dataDir, { recursive: true }) }
  stop() {
    this.stopped = true
    return this.tail
  }

  private async load(): Promise<MealData> {
    const raw = await read(this.file)
    return raw ? decode(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(raw))) : data([])
  }
  // A sync may wait on the network while edits continue. Serialize only local
  // commits and reject a stale snapshot before the atomic file replacement.
  private commit(change: (current: MealData) => Promise<MealData>, check?: () => void) {
    if (this.stopped) return Promise.reject(Error('饮食记录已关闭'))
    const run = this.tail.then(async () => {
      const current = await this.load()
      const next = await change(current)
      const body = JSON.stringify(next)
      if (body !== JSON.stringify(current)) {
        await replace(this.file, body, check)
        if (!check && this.ctx.cloud?.active('meals')) this.ctx.cloud.edited()
        this.ctx.emit('mealsChanged', null)
      }
      return next
    })
    this.tail = run.then(() => {}, () => {})
    return run
  }

  private path(hash: string) {
    if (!isHash(hash)) throw Error('无效的照片标识')
    return join(this.dataDir, hash + '.jpg')
  }
  private async cached(hash: string) {
    const bytes = await read(this.path(hash))
    return bytes && jpeg(bytes) && sha(bytes) === hash ? bytes : undefined
  }
  async photo(hash: unknown) {
    if (!isHash(hash) || !(await this.load()).records.some(r => active(r) && r.hash === hash)) throw Error('无效的照片标识')
    const bytes = await this.cached(hash)
    if (!bytes) throw Error('找不到完整的餐照，请重新同步')
    return bytes.toString('base64')
  }
  private async storePhoto(source: string) {
    if (typeof source !== 'string' || source.length > maxBytes * 4 / 3) throw Error('请选择 24 MB 以内的照片')
    const bytes = Buffer.from(source, 'base64')
    if (!jpeg(bytes) || bytes.toString('base64') !== source) throw Error('照片格式无效')
    const hash = sha(bytes)
    if (!await this.cached(hash)) await replace(this.path(hash), bytes)
    return hash
  }

  async list() {
    return (await this.load()).records.filter(active)
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.capturedAt - a.capturedAt)
  }
  save(value: unknown) { return this.edit(value, false) }
  delete(value: unknown) { return this.edit(value, true) }

  private async edit(value: unknown, remove: boolean) {
    const input = value as Edit
    if (!input || typeof input !== 'object') throw Error('请检查餐次信息')
    await this.commit(async current => {
      const old = current.records.find(r => active(r) && r.id === input.id)
      if ((remove || input.id !== undefined) && (!old || old.updatedAt !== input.updatedAt))
        throw Error('这条饮食记录已更改，请重新打开后再试')
      const updatedAt = Math.max(Date.now(), (old?.updatedAt ?? 0) + 1)
      if (remove && old) return data(current.records.map(r => r.id === old.id ?
        { ...r, updatedAt, deletedAt: updatedAt, hash: null } : r))

      const { mealType, capturedAt = Date.now() } = input
      if (typeof mealType !== 'string' || !Object.hasOwn(mealLabels, mealType) || typeof input.note !== 'string' ||
          !Number.isSafeInteger(capturedAt) || capturedAt < 0 || capturedAt >= 253402214400000) throw Error('请检查用餐时间、餐次和备注')
      const note = input.note.trim()
      const hash = input.jpeg === undefined ? old?.hash : await this.storePhoto(input.jpeg)
      if (!hash) throw Error('请添加餐照')
      if (old) {
        if (old.note === note && old.mealType === mealType && old.hash === hash) return current
        const a = old.analysis
        const analysis = hash === old.hash && (note === old.note || !a?.inputVersion || a.confirmed) ? a : null
        return data(current.records.map(r => r.id === old.id ? { ...old, note, mealType, hash, analysis, updatedAt } : r))
      }
      const id = randomUUID().replaceAll('-', '')
      const time = new Date(capturedAt)
      const dateKey = [time.getFullYear(), pad(time.getMonth() + 1), pad(time.getDate())].join('-')
      const fileStem = mealType + '-' + pad(time.getHours()) + pad(time.getMinutes()) + '-' + id
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      return data([...current.records, { id, dateKey, mealType, capturedAt, fileStem, hash, note,
        analysis: null, updatedAt, deletedAt: null, zone }])
    })
  }

  private async transfer(local: MealData, next: MealData, protect: boolean, files: CloudFiles) {
    const remote = new Set(files.names())
    const needed = new Set(next.records.filter(active).map(r => r.hash!))
    const originals = protect ? local.records.filter(active).map(r => r.hash!) : []
    for (const hash of new Set([...originals, ...needed])) {
      files.check()
      const name = 'b-' + hash
      const cached = await this.cached(hash)
      const localBytes = cached ?? await files.recover?.(name)
      const bytes = localBytes ?? await files.read(name)
      if (!cached) {
        if (!jpeg(bytes) || sha(bytes) !== hash) throw Error('餐照校验失败，请核对原图后重试')
        await replace(this.path(hash), bytes, files.check)
      }
      if (protect && localBytes && remote.has(name) && sha(await files.read(name)) !== hash) {
        throw Error('云端餐照校验失败，请核对原图后重试')
      }
      files.check()
      if (protect) await files.preserve?.(name, bytes)
      if (needed.has(hash) && !remote.has(name)) await files.put(name, bytes)
    }
  }

  adapter(): CloudAdapter {
    return {
      id: 'meals', title: '饮食与照片', details,
      snapshot: () => this.load(),
      describe: value => decode(value).records.filter(active).length + ' 条饮食记录与照片',
      reconcile: async (local, heads, first, files, restore) => {
        const current = decode(local)
        const next = merge(restore !== undefined ? [decode(restore)] : [current, ...heads.map(decode)])
        await this.transfer(current, next, first || restore !== undefined, files)
        return next
      },
      apply: (before, result, check) => this.commit(async current => {
        check()
        if (JSON.stringify(current) !== JSON.stringify(decode(before))) throw Error('同步期间餐次已更改，请重试')
        return decode(result)
      }, check),
    }
  }
}
