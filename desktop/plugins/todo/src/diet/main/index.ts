import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CloudAdapter, PluginHostContext } from '@toolbox/sdk'
import {
  dietItemKindLabels,
  dietMealTagLabels,
  dietSafetyLabels,
  dietSeverityLabels,
  type DietGuideData, type DietView, type Notice, type Removal, orderedNotices, portion,
  type DietItem,
  type DietItemKind,
  type DietMealTag,
  type DietRecipe,
  type DietSafety,
  type DietSeverity,
} from '../shared'
import { data, decode, details, merge, parseNotice, recipeExtra, itemExtra } from './model'
import { receiveStagedDiet } from './staged.mjs'

const stale = () => { throw Error('记录已变更，请重新打开后再试') }
function checkRevision(p: Record<string, unknown>, row?: { updatedAt: number }) {
  if (p.id && (!row || (p.updatedAt != null && p.updatedAt !== row.updatedAt))) stale()
}

async function read(path: string) {
  try { return await readFile(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}

async function replace(path: string, body: string, check?: () => void) {
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, body, { flush: true })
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

const cleanList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
    : typeof value === 'string'
      ? value.split(/[,，、\n]+/).map(s => s.trim()).filter(Boolean)
      : []

export class DietGuideStore {
  private tail = Promise.resolve()
  private pending: Removal[] = []
  private timer?: ReturnType<typeof setTimeout>
  private readonly undoFile: string
  private stopped = false
  private readonly file: string
  private watcher?: FSWatcher
  private watchTimer?: ReturnType<typeof setTimeout>
  private lastWrittenBody = ''
  private cache?: { ino: number; mtimeMs: number; size: number; doc: DietGuideData; body: string }

  constructor(
    private readonly ctx: PluginHostContext,
    private readonly dataDir: string,
  ) {
    this.undoFile = join(dataDir, 'diet-undo.json')
    this.file = join(dataDir, 'diet-guide.json')
  }

  async start() {
    await mkdir(this.dataDir, { recursive: true })
    await replace(join(this.dataDir, 'diet-reader.json'), JSON.stringify({ format: 1, noticePrune: 1, pid: process.pid }))
    // A concurrent CLI import rechecks this marker immediately before renaming.
    // Let a transaction already past that check finish before the first read.
    for (let retry = 0; retry < 20 && await stat(this.file + '.lock').catch(() => null); retry++) await delay(50)
    // Host holds the profile's single-instance lock. Finish any one-shot import
    // before the first diet read, watcher, renderer RPC or cloud snapshot.
    await receiveStagedDiet(this.file)
    await this.retireAlerts()
    const queued = await read(this.undoFile)
    if (queued) {
      const rows: Removal[] = JSON.parse(queued.toString())
      if (!Array.isArray(rows) || !rows.every(r => r && ['items','notices'].includes(r.collection) &&
        typeof r.id === 'string' && Number.isSafeInteger(r.updatedAt) && Number.isSafeInteger(r.until))) {
        throw Error('饮食撤销记录异常，已保留原文件')
      }
      this.pending = rows
      if (rows.length) await this.settle()
    }
    try {
      this.watcher = watch(this.dataDir, { persistent: false }, (_event, filename) => {
        if (this.stopped) return
        if (filename && filename !== 'diet-guide.json') return
        if (this.watchTimer) clearTimeout(this.watchTimer)
        this.watchTimer = setTimeout(() => { void this.handleExternalChange() }, 250)
      })
      this.watcher.on('error', () => {})
    } catch { /* ignore watch failures */ }
  }

  // The previous scheduler only held live notifications and a device-local opt-in list.
  private async retireAlerts() {
    const file = join(this.dataDir, 'diet-local.json')
    const raw = await read(file)
    if (!raw) return
    let prefs
    try { prefs = JSON.parse(raw.toString()) } catch { return }
    if (!Array.isArray(prefs?.enabled) || !prefs.enabled.length) return
    this.ctx.dismissNotifications?.(new Set(prefs.enabled.filter((id: unknown) => typeof id === 'string')
      .map((id: string) => 'diet:' + id)))
    await replace(file, JSON.stringify({ ...prefs, enabled: [] }))
  }

  async stop() {
    clearTimeout(this.timer)
    this.stopped = true
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watcher?.close()
    this.watcher = undefined
    await this.tail
    const marker = join(this.dataDir, 'diet-reader.json')
    if (JSON.parse((await read(marker))?.toString() ?? '{}').pid === process.pid) {
      await replace(marker, JSON.stringify({ format: 1, noticePrune: 1, pid: null }))
    }
  }

  private async handleExternalChange() {
    if (this.stopped) return
    const info = await stat(this.file).catch(() => undefined)
    if (!info) return
    if (this.cache && info.ino > 0 && info.ino === this.cache.ino
      && info.mtimeMs === this.cache.mtimeMs && info.size === this.cache.size) {
      return
    }
    const raw = await read(this.file)
    if (!raw) return
    let text: string
    try { text = new TextDecoder('utf8', { fatal: true }).decode(raw) }
    catch { return }
    if (text === this.lastWrittenBody) {
      if (this.cache) this.cache = { ...this.cache, ino: info.ino, mtimeMs: info.mtimeMs, size: info.size }
      return
    }
    try {
      const doc = decode(JSON.parse(text))
      const body = JSON.stringify(doc)
      this.lastWrittenBody = text
      this.cache = { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc, body }
      this.ctx.emit('dietChanged', null)
      if (this.ctx.cloud?.active('diet')) this.ctx.cloud.edited()
    } catch { /* wait for atomic write */ }
  }

  private async load(): Promise<DietGuideData> {
    const info = await stat(this.file).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    })
    if (!info) {
      this.cache = undefined
      return data([], [])
    }
    if (this.cache && info.ino > 0 && info.ino === this.cache.ino
      && info.mtimeMs === this.cache.mtimeMs && info.size === this.cache.size) {
      return this.cache.doc
    }
    const raw = await read(this.file)
    if (!raw) {
      this.cache = undefined
      return data([], [])
    }
    const text = new TextDecoder('utf8', { fatal: true }).decode(raw)
    const doc = decode(JSON.parse(text))
    this.cache = { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc, body: JSON.stringify(doc) }
    return doc
  }

  private commit(change: (current: DietGuideData) => Promise<DietGuideData> | DietGuideData, check?: () => void,
    after?: () => Promise<void>) {
    if (this.stopped) return Promise.reject(Error('饮食菜单已关闭'))
    const run = this.tail.then(async () => {
      const current = await this.load()
      const currentBody = this.cache?.doc === current ? this.cache.body : JSON.stringify(current)
      const next = decode(await change(current))
      const body = JSON.stringify(next)
      if (body !== currentBody) {
        this.lastWrittenBody = body
        await replace(this.file, body, check)
        const info = await stat(this.file).catch(() => undefined)
        this.cache = info ? { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc: next, body } : undefined
        if (!check && this.ctx.cloud?.active('diet')) this.ctx.cloud.edited()
        this.ctx.emit('dietChanged', null)
      }
      await after?.()
      return next
    })
    this.tail = run.then(() => {}, () => {})
    return run
  }

  private pendingRow(doc: DietGuideData, r: Removal) {
    return doc[r.collection].find(row => row.id === r.id && row.updatedAt === r.updatedAt &&
      row.deletedAt === null && (!('kind' in row) || row.kind !== 'minefield'))
  }

  private schedule(retry = false) {
    clearTimeout(this.timer)
    if (this.stopped || !this.pending.length) return
    const due = Math.min(...this.pending.map(r => r.until)) - Date.now()
    this.timer = setTimeout(() => void this.settle().catch(() => this.schedule(true)),
      retry ? 1000 : Math.min(5000, Math.max(0, due)))
    this.timer.unref()
  }

  private async setPending(rows: Removal[]) {
    await replace(this.undoFile, JSON.stringify(rows))
    this.pending = rows
    this.schedule()
    this.ctx.emit('dietChanged', null)
  }

  // Journal intent locally first. A crash after publishing tombstones but before clearing
  // the journal is harmless. Never apply an intent to a concurrently edited revision.
  private settle() {
    let remaining: Removal[]
    return this.commit(doc => {
      const now = Date.now()
      remaining = this.pending.filter(r => r.until > now && this.pendingRow(doc,r))
      const expired = new Set(this.pending.filter(r => r.until <= now).map(r => this.pendingRow(doc,r)))
      function finish<T extends DietItem | Notice>(row: T) {
        if (!expired.has(row)) return row
        const at = Math.max(now,row.updatedAt + 1)
        return { ...row, updatedAt: at, deletedAt: at }
      }
      return { ...doc, items: doc.items.map(finish), notices: doc.notices.map(finish) }
    }, undefined, async () => {
      if (remaining.length !== this.pending.length) await this.setPending(remaining)
      else this.schedule()
    })
  }

  async remove(raw: unknown, undo = false) {
    const p = raw as Removal
    if (!p || (p.collection !== 'items' && p.collection !== 'notices')) return stale()
    await this.commit(async doc => {
      const { collection, id, updatedAt } = p
      if (!this.pendingRow(doc, p)) return stale()
      const existing = this.pending.find(r => r.collection === collection && r.id === id && r.updatedAt === updatedAt)
      if (undo) {
        if (!existing || existing.until !== p.until || existing.until <= Date.now()) return stale()
        await this.setPending(this.pending.filter(r => r !== existing))
      } else if (!existing) {
        await this.setPending([...this.pending, { collection, id, updatedAt, until: Date.now() + 5000 }])
      }
      return doc
    })
  }

  async reorder(raw: unknown) {
    const { ids, previous } = raw as { ids: string[]; previous: string[] }
    await this.commit(doc => {
      const visible = this.view(doc).notices.map(n => n.id)
      if (!Array.isArray(ids) || !Array.isArray(previous) || JSON.stringify(previous) !== JSON.stringify(visible) ||
        JSON.stringify([...ids].sort()) !== JSON.stringify([...visible].sort())) return stale()
      return { ...doc, noticeOrder: { ids, updatedAt: Math.max(Date.now(), (doc.noticeOrder?.updatedAt ?? 0) + 1) } }
    })
  }

  async get(): Promise<DietView> {
    await this.tail
    return this.view(await this.load())
  }

  private view(doc: DietGuideData): DietView {
    const hidden = new Set<DietItem | Notice>()
    const undo = this.pending.flatMap(r => {
      const row = this.pendingRow(doc,r)
      if (!row) return []
      hidden.add(row)
      return [{ ...r, label: 'name' in row ? row.name : row.text }]
    })
    return {
      version: 1, undo,
      notices: orderedNotices(doc).filter(n => !hidden.has(n)),
      manuals: doc.manuals.filter(m => m.deletedAt === null),
      checks: doc.checks,
      recipes: doc.recipes.filter(r => r.deletedAt === null)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
      items: doc.items.filter(it => it.deletedAt === null && !hidden.has(it))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
    }
  }

  async notice(raw: unknown) {
    if (!raw || typeof raw !== 'object') throw Error('请填写注意事项')
    const p = raw as Record<string, unknown>
    let saved!: Notice
    await this.commit(current => {
      const old = current.notices.find(n => n.id === p.id && n.deletedAt === null)
      checkRevision(p, old)
      const now = Math.max(Date.now(), (old?.updatedAt ?? 0) + 1)
      saved = parseNotice({
        category: '注意事项', important: false, pinned: false, enabled: true, frequency: 'meal',
        mealTags: [], triggers: ['record'], time: '', itemIds: [], recipeIds: [], base: '',
        ...old, text: typeof p.text === 'string' ? p.text.trim() : '', id: old?.id ?? randomUUID(),
        createdAt: old?.createdAt ?? now, updatedAt: now, deletedAt: null,
      })
      return { ...current, notices: [...current.notices.filter(n => n.id !== saved.id), saved] }
    })
    return saved
  }

  async saveRecipe(raw: unknown): Promise<DietRecipe> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('请填写菜谱信息')
    const p = raw as Record<string, unknown>
    const name = typeof p.name === 'string' ? p.name.trim() : ''
    if (!name) throw Error('请填写菜谱名称')
    let saved!: DietRecipe
    await this.commit(current => {
      const existing = typeof p.id === 'string' ? current.recipes.find(r => r.id === p.id && r.deletedAt === null) : undefined
      checkRevision(p, existing)
      const now = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1)
      const mealTags = Array.isArray(p.mealTags)
        ? p.mealTags.filter((t): t is DietMealTag => typeof t === 'string' && Object.hasOwn(dietMealTagLabels, t))
        : (existing?.mealTags ?? [])
      const safety: 'safe' | 'caution' = p.safety === 'caution' ? 'caution' : p.safety === 'safe' ? 'safe' : (existing?.safety ?? 'safe')
      saved = {
        extra: p.extra === undefined ? existing?.extra : recipeExtra(p.extra),
        id: existing?.id ?? ('rcp_' + randomUUID().replaceAll('-', '').slice(0, 16)),
        name,
        mealTags: [...new Set(mealTags)],
        safety,
        safePortion: typeof p.safePortion === 'string' ? p.safePortion.trim() : (existing?.safePortion ?? ''),
        ingredients: p.ingredients !== undefined ? cleanList(p.ingredients) : (existing?.ingredients ?? []),
        seasonings: p.seasonings !== undefined ? cleanList(p.seasonings) : (existing?.seasonings ?? []),
        steps: typeof p.steps === 'string' ? p.steps.replace(/\r\n?/g, '\n').trim() : (existing?.steps ?? ''),
        note: typeof p.note === 'string' ? p.note.replace(/\r\n?/g, '\n').trim() : (existing?.note ?? ''),
        pinned: typeof p.pinned === 'boolean' ? p.pinned : (existing?.pinned ?? false),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
      }
      const nextRecipes = existing
        ? current.recipes.map(r => (r.id === existing.id ? saved : r))
        : [saved, ...current.recipes]
      return data(nextRecipes, current.items, current)
    })
    return saved
  }

  async deleteRecipe(raw: unknown) {
    const id = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).id : raw
    if (typeof id !== 'string' || !id) throw Error('缺少菜谱 ID')
    await this.commit(current => {
      const existing = current.recipes.find(r => r.id === id && r.deletedAt === null)
      if (!existing) return current
      if (typeof raw === 'object' && raw) checkRevision(raw as Record<string, unknown>, existing)
      const now = Math.max(Date.now(), existing.updatedAt + 1)
      return data(
        current.recipes.map(r => (r.id === id ? { ...r, updatedAt: now, deletedAt: now } : r)),
        current.items, current,
      )
    })
    return { ok: true }
  }

  async saveItem(raw: unknown): Promise<DietItem> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('请填写食材/调料/雷区信息')
    const p = raw as Record<string, unknown>
    const name = typeof p.name === 'string' ? p.name.trim() : ''
    if (!name) throw Error('请填写名称')
    let saved!: DietItem
    await this.commit(current => {
      const existing = typeof p.id === 'string' ? current.items.find(it => it.id === p.id && it.deletedAt === null) : undefined
      const kind: DietItemKind =
        typeof p.kind === 'string' && Object.hasOwn(dietItemKindLabels, p.kind)
          ? (p.kind as DietItemKind)
          : (existing?.kind ?? 'ingredient')
      checkRevision(p, existing)
      const now = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1)
      const safety: DietSafety =
        kind === 'minefield'
          ? 'avoid'
          : typeof p.safety === 'string' && Object.hasOwn(dietSafetyLabels, p.safety)
            ? (p.safety as DietSafety)
            : (existing?.safety ?? 'safe')
      const severity: DietSeverity =
        typeof p.severity === 'string' && Object.hasOwn(dietSeverityLabels, p.severity)
          ? (p.severity as DietSeverity)
          : (existing?.severity ?? (kind === 'minefield' ? 'high' : 'low'))
      saved = {
        extra: p.extra === undefined ? existing?.extra : itemExtra(p.extra),
        id: existing?.id ?? ('dit_' + randomUUID().replaceAll('-', '').slice(0, 16)),
        kind,
        name,
        category: typeof p.category === 'string' ? p.category.trim() : (existing?.category ?? ''),
        safety,
        safeAmount: typeof p.safeAmount === 'string' && p.safeAmount !== existing?.safeAmount
          ? kind === 'minefield' ? p.safeAmount.trim() : portion(p.safeAmount) : (existing?.safeAmount ?? ''),
        reaction: typeof p.reaction === 'string' ? p.reaction.replace(/\r\n?/g, '\n').trim() : (existing?.reaction ?? ''),
        severity,
        note: typeof p.note === 'string' ? p.note.replace(/\r\n?/g, '\n').trim() : (existing?.note ?? ''),
        pinned: typeof p.pinned === 'boolean' ? p.pinned : (existing?.pinned ?? false),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        deletedAt: null,
      }
      const nextItems = existing
        ? current.items.map(it => (it.id === existing.id ? saved : it))
        : [saved, ...current.items]
      return data(current.recipes, nextItems, current)
    })
    return saved
  }

  async deleteItem(raw: unknown) {
    const id = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).id : raw
    if (typeof id !== 'string' || !id) throw Error('缺少条目 ID')
    await this.commit(current => {
      const existing = current.items.find(it => it.id === id && it.deletedAt === null)
      if (!existing) return current
      if (typeof raw === 'object' && raw) checkRevision(raw as Record<string, unknown>, existing)
      const now = Math.max(Date.now(), existing.updatedAt + 1)
      return data(
        current.recipes,
        current.items.map(it => (it.id === id ? { ...it, updatedAt: now, deletedAt: now } : it)), current,
      )
    })
    return { ok: true }
  }

  adapter(): CloudAdapter {
    return {
      id: 'diet',
      title: '饮食菜单与雷区',
      details,
      snapshot: () => this.load(),
      describe: value => {
        const doc = decode(value)
        const r = doc.recipes.filter(x => x.deletedAt === null).length
        const m = doc.items.filter(x => x.deletedAt === null && x.kind === 'minefield').length
        const s = doc.items.filter(x => x.deletedAt === null && x.kind !== 'minefield').length
        return `${r} 道菜谱 · ${s} 项食材调料 · ${m} 条雷区`
      },
      reconcile: async (local, heads, _first, _files, restore) => {
        const current = decode(local)
        return merge(restore !== undefined ? [decode(restore)] : [current, ...heads.map(decode)])
      },
      apply: async (before, result, check) => {
        return this.commit(current => {
          check()
          if (JSON.stringify(current) !== JSON.stringify(decode(before))) throw Error('同步期间饮食菜单已更改，请重试')
          return decode(result)
        }, check)
      },
    }
  }
}
