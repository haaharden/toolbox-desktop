import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter, CloudFiles, PluginHostContext } from '@toolbox/sdk'
import { withFileLock } from '../../infrastructure/fileLock.mjs'
import { loadJson, read, replace, watchJson, type JsonCache } from '../../infrastructure/jsonFile'
import { computeMealInputDigest, pendingMealPhoto } from './inputDigest.mjs'
import { mealLabels, pendingPhoto, textOnly, type Meal, type MealData, type MealType } from '../shared'
import { data, decode, details, isHash, merge } from './model'

const maxBytes = 24 * 1024 * 1024
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const jpeg = (bytes: Uint8Array) => bytes.length >= 4 && bytes.length <= maxBytes &&
  bytes[0] === 255 && bytes[1] === 216 && bytes.at(-2) === 255 && bytes.at(-1) === 217
const pad = (n: number) => String(n).padStart(2, '0')
const active = (r: Meal) => r.deletedAt === null

type Edit = { photoKey?: string; requestId?: string; card?: boolean; id?: string; updatedAt?: number; capturedAt?: number; mealType: MealType; note: string; jpeg?: string }

export class MealStore {
  private tail = Promise.resolve()
  private stopped = false
  private readonly file: string
  private unwatch?: () => void
  private lastBody = ''
  onChange?: () => void
  onMealCreated?: (meal: Meal) => Promise<void>
  onMealDeleted?: (mealId: string) => Promise<void>
  onMealsSynced?: (records: Meal[]) => Promise<void>
  canAttach?: (key: string) => boolean
  private cache?: JsonCache<MealData>
  constructor(
    private readonly ctx: PluginHostContext,
    private readonly dataDir: string,
  ) {
    this.file = join(dataDir, 'meals.json')
  }

  async start() {
    await mkdir(this.dataDir, { recursive: true })
    this.unwatch = watchJson(this.file, () => {
      this.tail = this.tail.then(async () => {
        if (this.stopped) return
        const doc = await this.load()
        const body = this.cache?.doc === doc ? this.cache.body : JSON.stringify(doc)
        if (body === this.lastBody || this.stopped) return
        this.lastBody = body
        this.ctx.emit('mealsChanged', null)
        if (this.ctx.cloud?.active('meals')) this.ctx.cloud.edited()
      }).catch(() => { /* an invalid external write must not trigger sync */ })
    })
  }

  stop() {
    this.stopped = true
    this.unwatch?.()
    return this.tail
  }

  private load(): Promise<MealData> {
    return loadJson(this.file, decode, () => data([]), () => this.cache, entry => { this.cache = entry })
  }
  // A sync may wait on the network while edits continue. Serialize only local
  // commits and reject a stale snapshot before the atomic file replacement.
  private commit(change: (current: MealData) => Promise<MealData>, check?: () => void) {
    if (this.stopped) return Promise.reject(Error('饮食记录已关闭'))
    const run = this.tail.then(() => withFileLock(this.file, async () => {
      const current = await this.load()
      const currentBody = this.cache?.doc === current ? this.cache.body : JSON.stringify(current)
      const next = await change(current)
      const body = JSON.stringify(next)
      if (body !== currentBody) {
        await replace(this.file, body, check)
        this.lastBody = body
        const info = await stat(this.file).catch(() => undefined)
        this.cache = info ? { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc: next, body } : undefined
        if (!check && this.ctx.cloud?.active('meals')) this.ctx.cloud.edited()
        this.onChange?.()
        this.ctx.emit('mealsChanged', null)
      }
      return next
    }))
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
  async pendingIds() {
    const files = new Set(await readdir(this.dataDir))
    return (await this.load()).records.filter(row =>
      pendingMealPhoto(row) && files.has(row.hash + '.jpg')).map(row => row.id)
  }
  save(value: unknown) { return this.edit(value, false) }
  delete(value: unknown) { return this.edit(value, true) }

  private async edit(value: unknown, remove: boolean) {
    const input = value as Edit
    if (!input || typeof input !== 'object') throw Error('请检查餐次信息')
    let created: Meal | undefined
    let deletedId: string | undefined
    await this.commit(async current => {
      const old = current.records.find(r => active(r) && r.id === input.id)
      if ((remove || input.id !== undefined) && (!old || old.updatedAt !== input.updatedAt))
        throw Error('这条饮食记录已更改，请重新打开后再试')
      if (!old && input.requestId !== undefined) {
        if (typeof input.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(input.requestId)) throw Error('无效的记录标识')
        if (current.records.some(r => r.id === input.requestId)) return current
      }
      const updatedAt = Math.max(Date.now(), (old?.updatedAt ?? 0) + 1)
      if (remove && old) {
        deletedId = old.id
        return data(current.records.map(r => r.id === old.id ?
          { ...r, updatedAt, deletedAt: updatedAt, hash: null } : r))
      }

      const { mealType, capturedAt = Date.now() } = input
      if (typeof mealType !== 'string' || !Object.hasOwn(mealLabels, mealType) || typeof input.note !== 'string' ||
          !Number.isSafeInteger(capturedAt) || capturedAt < 0 || capturedAt >= 253402214400000) throw Error('请检查用餐时间、餐次和备注')
      const validatePhoto = () => {
        if (input.photoKey === undefined) return
        const due = pendingPhoto(current.records, '', new Date())
        const local = new Date(capturedAt)
        const day = [local.getFullYear(),pad(local.getMonth()+1),pad(local.getDate())].join('-')
        if (!due || due.key !== input.photoKey || !this.canAttach?.(due.key) || input.card || !input.jpeg ||
          due.meal !== mealType || (old ? !due.cards.includes(old) : day !== due.day || due.cards.length))
          throw Error('本餐状态已变化，请返回记录页查看')
      }
      validatePhoto()
      const note = input.note.trim()
      const hash = input.jpeg === undefined ? old?.hash : await this.storePhoto(input.jpeg)
      validatePhoto()
      if (!hash) throw Error('请添加餐照')
      if (old) {
        if (old.note === note && old.mealType === mealType && old.hash === hash && !(input.jpeg && textOnly(old))) return current
        const a = old.analysis
        const nextDigest = computeMealInputDigest(hash, note)
        const digestMatches = !a?.inputVersion || a.inputVersion === nextDigest
        const analysis = hash === old.hash && (note === old.note || digestMatches || a?.confirmed) ? a : null
        const fileStem = input.jpeg ? old.fileStem.replace(/^card-/, '') : old.fileStem
        return data(current.records.map(r => r.id === old.id ? { ...old, note, mealType, hash, fileStem, analysis, updatedAt } : r))
      }
      const id = input.requestId ?? randomUUID().replaceAll('-', '')
      const time = new Date(capturedAt)
      const dateKey = [time.getFullYear(), pad(time.getMonth() + 1), pad(time.getDate())].join('-')
      const fileStem = (input.card ? 'card-' : '') + mealType + '-' + pad(time.getHours()) + pad(time.getMinutes()) + '-' + id
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const record: Meal = { id, dateKey, mealType, capturedAt, fileStem, hash, note,
        analysis: null, updatedAt, deletedAt: null, zone }
      created = record
      return data([...current.records, record])
    })
    if (deletedId) await this.onMealDeleted?.(deletedId)
    else if (created) await this.onMealCreated?.(created)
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
      apply: async (before, result, check) => {
        const saved = await this.commit(async current => {
          check()
          if (JSON.stringify(current) !== JSON.stringify(decode(before))) throw Error('同步期间餐次已更改，请重试')
          return decode(result)
        }, check)
        await this.onMealsSynced?.(saved.records)
        return saved
      },
    }
  }
}
