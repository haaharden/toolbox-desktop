import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CloudAdapter, CloudFiles, PluginHostContext } from '@toolbox/sdk'
import { computeMealInputDigest } from '../../core/envelope'
import { mealLabels, pendingPhoto, textOnly, type Meal, type MealData, type MealType } from '../shared'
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

const webhookKey = 'mealWebhookUrl'
function parseWebhookUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw Error('Webhook 地址格式无效')
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.length > 2048) throw Error('Webhook 地址过长')
  let url: URL
  try { url = new URL(trimmed) } catch { throw Error('请填写有效的 Webhook URL') }
  const localHttp = url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
  if (url.protocol !== 'https:' && !localHttp) throw Error('Webhook 仅支持 HTTPS 或本机地址')
  return url.toString()
}

type Edit = { photoKey?: string; requestId?: string; card?: boolean; id?: string; updatedAt?: number; capturedAt?: number; mealType: MealType; note: string; jpeg?: string }

export class MealStore {
  private tail = Promise.resolve()
  private stopped = false
  private readonly file: string
  onChange?: () => void
  onMealCreated?: (meal: Meal) => Promise<void>
  onMealDeleted?: (mealId: string) => Promise<void>
  onMealsSynced?: (records: Meal[]) => Promise<void>
  canAttach?: (key: string) => boolean
  private readonly notified = new Set<string>()
  private cache?: { ino: number; mtimeMs: number; size: number; doc: MealData; body: string }
  constructor(
    private readonly ctx: PluginHostContext,
    private readonly dataDir: string,
    private readonly post: typeof fetch = fetch,
  ) {
    this.file = join(dataDir, 'meals.json')
  }

  async start() { await mkdir(this.dataDir, { recursive: true }) }
  stop() {
    this.stopped = true
    return this.tail
  }

  private async load(): Promise<MealData> {
    const info = await stat(this.file).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    })
    if (!info) {
      this.cache = undefined
      return data([])
    }
    if (this.cache && info.ino > 0 && info.ino === this.cache.ino
      && info.mtimeMs === this.cache.mtimeMs && info.size === this.cache.size) {
      return this.cache.doc
    }
    const raw = await read(this.file)
    if (!raw) {
      this.cache = undefined
      return data([])
    }
    const text = new TextDecoder('utf8', { fatal: true }).decode(raw)
    const doc = decode(JSON.parse(text))
    this.cache = { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc, body: JSON.stringify(doc) }
    return doc
  }
  // A sync may wait on the network while edits continue. Serialize only local
  // commits and reject a stale snapshot before the atomic file replacement.
  private commit(change: (current: MealData) => Promise<MealData>, check?: () => void) {
    if (this.stopped) return Promise.reject(Error('饮食记录已关闭'))
    const run = this.tail.then(async () => {
      const current = await this.load()
      const currentBody = this.cache?.doc === current ? this.cache.body : JSON.stringify(current)
      const next = await change(current)
      const body = JSON.stringify(next)
      if (body !== currentBody) {
        await replace(this.file, body, check)
        const info = await stat(this.file).catch(() => undefined)
        this.cache = info ? { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc: next, body } : undefined
        if (!check && this.ctx.cloud?.active('meals')) this.ctx.cloud.edited()
        this.onChange?.()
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
  async webhookStatus() {
    const raw = (await this.ctx.secrets?.get(webhookKey))?.trim() ?? ''
    if (!raw) return { configured: false, host: '' }
    try { return { configured: true, host: new URL(raw).host } } catch { return { configured: true, host: '' } }
  }
  async saveWebhook(raw: unknown) {
    const url = parseWebhookUrl(raw)
    if (url) {
      await this.ctx.secrets.set(webhookKey, url)
      this.notified.clear()
      void this.notifyPending()
    } else {
      await this.ctx.secrets.delete(webhookKey)
      this.notified.clear()
    }
    return this.webhookStatus()
  }
  async triggerWebhook() {
    const url = (await this.ctx.secrets.get(webhookKey))?.trim()
    if (!url) throw Error('请先保存 Webhook URL')
    const pending = (await this.load()).records.filter(r => active(r) && !textOnly(r) && !r.analysis && r.hash)
    const response = await this.post(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'meals_pending', manual: true, count: pending.length, mealIds: pending.map(r => r.id) }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw Error(`Webhook 返回 HTTP ${response.status}`)
    return { ok: true, count: pending.length }
  }
  private async notifyPending(records?: Meal[]) {
    if (this.stopped || !this.ctx.secrets) return
    const url = (await this.ctx.secrets.get(webhookKey).catch(() => undefined))?.trim()
    if (!url) return
    const list = records ?? (await this.load().catch(() => undefined))?.records ?? []
    const candidates: { meal: Meal; key: string }[] = []
    for (const meal of list) {
      if (!active(meal) || textOnly(meal) || meal.analysis || !meal.hash) continue
      const key = `${meal.id}:${meal.hash}:${meal.note}`
      if (this.notified.has(key)) continue
      if (await this.cached(meal.hash).catch(() => undefined)) candidates.push({ meal, key })
    }
    if (!candidates.length) return
    candidates.forEach(c => this.notified.add(c.key))
    try {
      const response = await this.post(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'meals_pending', count: candidates.length, mealIds: candidates.map(c => c.meal.id) }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) candidates.forEach(c => this.notified.delete(c.key))
    } catch {
      candidates.forEach(c => this.notified.delete(c.key))
    }
  }
  save(value: unknown) { return this.edit(value, false) }
  delete(value: unknown) { return this.edit(value, true) }

  private async edit(value: unknown, remove: boolean) {
    const input = value as Edit
    if (!input || typeof input !== 'object') throw Error('请检查餐次信息')
    let created: Meal | undefined
    let deletedId: string | undefined
    const saved = await this.commit(async current => {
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
    if (!remove) void this.notifyPending(saved.records)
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
        void this.notifyPending(saved.records)
        return saved
      },
    }
  }
}
