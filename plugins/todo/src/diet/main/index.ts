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
  type DietGuideData,
  type DietItem,
  type DietItemKind,
  type DietMealTag,
  type DietRecipe,
  type DietSafety,
  type DietSeverity,
} from '../shared'
import { data, decode, details, merge } from './model'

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
    this.file = join(dataDir, 'diet-guide.json')
  }

  async start() {
    await mkdir(this.dataDir, { recursive: true })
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

  stop() {
    this.stopped = true
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watcher?.close()
    this.watcher = undefined
    return this.tail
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
    const text = raw.toString('utf8')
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

  private commit(change: (current: DietGuideData) => Promise<DietGuideData> | DietGuideData, check?: () => void) {
    if (this.stopped) return Promise.reject(Error('饮食菜单已关闭'))
    const run = this.tail.then(async () => {
      const current = await this.load()
      const currentBody = this.cache?.doc === current ? this.cache.body : JSON.stringify(current)
      const next = await change(current)
      const body = JSON.stringify(next)
      if (body !== currentBody) {
        this.lastWrittenBody = body
        await replace(this.file, body, check)
        const info = await stat(this.file).catch(() => undefined)
        this.cache = info ? { ino: info.ino, mtimeMs: info.mtimeMs, size: info.size, doc: next, body } : undefined
        if (!check && this.ctx.cloud?.active('diet')) this.ctx.cloud.edited()
        this.ctx.emit('dietChanged', null)
      }
      return next
    })
    this.tail = run.then(() => {}, () => {})
    return run
  }

  async get(): Promise<DietGuideData> {
    const doc = await this.load()
    return {
      version: 1,
      recipes: doc.recipes.filter(r => r.deletedAt === null)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
      items: doc.items.filter(it => it.deletedAt === null)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt),
    }
  }

  async saveRecipe(raw: unknown): Promise<DietRecipe> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('请填写菜谱信息')
    const p = raw as Record<string, unknown>
    const name = typeof p.name === 'string' ? p.name.trim() : ''
    if (!name) throw Error('请填写菜谱名称')
    let saved!: DietRecipe
    await this.commit(current => {
      const existing = typeof p.id === 'string' ? current.recipes.find(r => r.id === p.id && r.deletedAt === null) : undefined
      const now = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1)
      const mealTags = Array.isArray(p.mealTags)
        ? p.mealTags.filter((t): t is DietMealTag => typeof t === 'string' && Object.hasOwn(dietMealTagLabels, t))
        : (existing?.mealTags ?? [])
      const safety: 'safe' | 'caution' = p.safety === 'caution' ? 'caution' : p.safety === 'safe' ? 'safe' : (existing?.safety ?? 'safe')
      saved = {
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
      return data(nextRecipes, current.items)
    })
    return saved
  }

  async deleteRecipe(raw: unknown) {
    const id = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).id : raw
    if (typeof id !== 'string' || !id) throw Error('缺少菜谱 ID')
    await this.commit(current => {
      const existing = current.recipes.find(r => r.id === id && r.deletedAt === null)
      if (!existing) return current
      const now = Math.max(Date.now(), existing.updatedAt + 1)
      return data(
        current.recipes.map(r => (r.id === id ? { ...r, updatedAt: now, deletedAt: now } : r)),
        current.items,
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
        id: existing?.id ?? ('dit_' + randomUUID().replaceAll('-', '').slice(0, 16)),
        kind,
        name,
        category: typeof p.category === 'string' ? p.category.trim() : (existing?.category ?? ''),
        safety,
        safeAmount: typeof p.safeAmount === 'string' ? p.safeAmount.trim() : (existing?.safeAmount ?? ''),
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
      return data(current.recipes, nextItems)
    })
    return saved
  }

  async deleteItem(raw: unknown) {
    const id = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).id : raw
    if (typeof id !== 'string' || !id) throw Error('缺少条目 ID')
    await this.commit(current => {
      const existing = current.items.find(it => it.id === id && it.deletedAt === null)
      if (!existing) return current
      const now = Math.max(Date.now(), existing.updatedAt + 1)
      return data(
        current.recipes,
        current.items.map(it => (it.id === id ? { ...it, updatedAt: now, deletedAt: now } : it)),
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
