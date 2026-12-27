import { createHash, randomUUID } from 'node:crypto'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter, CloudFiles, PluginHostContext } from '@toolbox/sdk'
import { withFileLock } from '../../infrastructure/fileLock.mjs'
import { loadJson, read, replace, watchJson, type JsonCache } from '../../infrastructure/jsonFile'
import { normalizeExt, type EntityLink } from '../../core/envelope'
import { estimateReadingMinutes, type Article, type ArticleData, type ArticleProgress, type BotCommand } from '../shared'
import { assetHash, assetMime, data, decode, details, isAssetName, merge } from './model'

const maxBytes = 24 * 1024 * 1024
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const active = (a: Article) => a.deletedAt === null
const activeCmd = (c: BotCommand) => c.deletedAt === null

type SaveArticleInput = {
  id?: string
  title: string
  titleZh?: string
  source?: string
  sourceUrl?: string
  contentMarkdown: string
  contentMarkdownZh?: string
  assets?: string[]
  readingMinutes?: number
  read?: boolean
}

export class ArticleStore {
  private tail = Promise.resolve()
  private stopped = false
  private readonly file: string
  private unwatch?: () => void
  private lastBody = ''
  private cache?: JsonCache<ArticleData>

  constructor(
    private readonly ctx: PluginHostContext,
    private readonly dataDir: string,
  ) {
    this.file = join(dataDir, 'articles.json')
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
        this.ctx.emit('articlesChanged', null)
        if (this.ctx.cloud?.active('articles')) this.ctx.cloud.edited()
      }).catch(() => { /* an invalid external write must not trigger sync */ })
    })
  }

  stop() {
    this.stopped = true
    this.unwatch?.()
    return this.tail
  }

  private load(): Promise<ArticleData> {
    return loadJson(this.file, decode, () => data([]), () => this.cache, entry => { this.cache = entry })
  }

  private commit(change: (current: ArticleData) => Promise<ArticleData>, check?: () => void) {
    if (this.stopped) return Promise.reject(Error('文章模块已关闭'))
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
        if (!check && this.ctx.cloud?.active('articles')) this.ctx.cloud.edited()
        this.ctx.emit('articlesChanged', null)
      }
      return next
    }))
    this.tail = run.then(() => {}, () => {})
    return run
  }

  private assetPath(name: string) {
    if (!isAssetName(name)) throw Error('无效的图片标识')
    return join(this.dataDir, name)
  }

  private async cachedAsset(name: string) {
    const bytes = await read(this.assetPath(name))
    return bytes && bytes.length > 0 && bytes.length <= maxBytes && sha(bytes) === assetHash(name) ? bytes : undefined
  }

  async asset(name: unknown): Promise<{ mime: string; base64: string }> {
    if (!isAssetName(name)) throw Error('无效的图片标识')
    const bytes = await this.cachedAsset(name)
    if (!bytes) throw Error('找不到文章配图，请稍后重试或同步云端')
    return { mime: assetMime(name), base64: bytes.toString('base64') }
  }

  async list(): Promise<Article[]> {
    const doc = await this.load()
    const progressById = new Map(doc.progresses.map(p => [p.articleId, p]))
    return doc.articles
      .filter(active)
      .map(a => {
        const p = progressById.get(a.id)
        if (!p) return a
        return { ...a, readProgress: p.progress, progressUpdatedAt: p.updatedAt }
      })
      .sort((a, b) => Number(a.read) - Number(b.read) || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
  }

  async listCommands(): Promise<BotCommand[]> {
    return (await this.load()).commands
      .filter(activeCmd)
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
  }

  async submitCommand(value: unknown): Promise<BotCommand> {
    const input = value as { instruction?: unknown; url?: unknown }
    if (!input || typeof input !== 'object') throw Error('请填写指令内容')
    const url = typeof input.url === 'string' ? input.url.trim() : ''
    let instruction = typeof input.instruction === 'string' ? input.instruction.replace(/\r\n?/g, '\n').trim() : ''
    if (!instruction && url) instruction = '收录这个链接的内容到文章，英文请附带中文译文'
    if (!instruction) throw Error('请填写要交给 Dot 的文章整理要求或粘贴链接')
    let saved!: BotCommand
    await this.commit(async current => {
      const now = Date.now()
      saved = {
        id: 'cmd_' + randomUUID().replaceAll('-', '').slice(0, 16),
        instruction,
        url,
        status: 'pending',
        result: '',
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        deletedAt: null,
      }
      return data(current.articles, [saved, ...current.commands], current.progresses, current.links)
    })
    return saved
  }

  async deleteCommand(value: unknown): Promise<void> {
    const id = typeof value === 'string' ? value : (value as { id?: unknown } | null)?.id
    if (typeof id !== 'string' || !id) throw Error('无效的指令标识')
    await this.commit(async current => {
      const existing = current.commands.find(c => activeCmd(c) && c.id === id)
      if (!existing) return current
      const updatedAt = Math.max(Date.now(), existing.updatedAt + 1)
      return data(
        current.articles,
        current.commands.map(c => (c.id === id ? { ...c, updatedAt, deletedAt: updatedAt } : c)),
        current.progresses,
        current.links,
      )
    })
  }

  async listLinks(): Promise<EntityLink[]> {
    return (await this.load()).links
      .filter(l => l.deletedAt === null)
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
  }

  async saveLink(value: unknown): Promise<EntityLink> {
    const input = value as {
      id?: string
      fromKind?: unknown
      fromId?: unknown
      toKind?: unknown
      toId?: unknown
      rel?: unknown
      note?: unknown
      ext?: unknown
    }
    if (!input || typeof input !== 'object') throw Error('无效的关系参数')
    const fromKind = typeof input.fromKind === 'string' ? input.fromKind.trim() : ''
    const fromId = typeof input.fromId === 'string' ? input.fromId.trim() : ''
    const toKind = typeof input.toKind === 'string' ? input.toKind.trim() : ''
    const toId = typeof input.toId === 'string' ? input.toId.trim() : ''
    const rel = typeof input.rel === 'string' ? input.rel.trim() : ''
    if (!fromKind || !fromId || !toKind || !toId || !rel) throw Error('请完整填写实体关系')
    const note = typeof input.note === 'string' ? input.note.replace(/\r\n?/g, '\n').trim() : ''
    let saved!: EntityLink
    await this.commit(async current => {
      const now = Date.now()
      const existing = input.id ? current.links.find(l => l.id === input.id) : undefined
      if (existing) {
        const updatedAt = Math.max(now, existing.updatedAt + 1)
        saved = { ...existing, fromKind, fromId, toKind, toId, rel, note, updatedAt, deletedAt: null, ext: normalizeExt(input.ext ?? existing.ext) }
        return data(current.articles, current.commands, current.progresses, current.links.map(l => l.id === existing.id ? saved : l))
      }
      saved = {
        id: 'lnk_' + randomUUID().replaceAll('-', '').slice(0, 16),
        fromKind, fromId, toKind, toId, rel, note,
        createdAt: now, updatedAt: now, deletedAt: null,
        ext: normalizeExt(input.ext),
      }
      return data(current.articles, current.commands, current.progresses, [...current.links, saved])
    })
    return saved
  }

  async deleteLink(value: unknown): Promise<void> {
    const id = typeof value === 'string' ? value : (value as { id?: unknown } | null)?.id
    if (typeof id !== 'string' || !id) throw Error('无效的关系标识')
    await this.commit(async current => {
      const existing = current.links.find(l => l.deletedAt === null && l.id === id)
      if (!existing) return current
      const stamp = Math.max(Date.now(), existing.updatedAt + 1)
      return data(
        current.articles,
        current.commands,
        current.progresses,
        current.links.map(l => (l.id === id ? { ...l, updatedAt: stamp, deletedAt: stamp } : l)),
      )
    })
  }

  async save(value: unknown): Promise<Article> {
    const input = value as SaveArticleInput
    if (!input || typeof input !== 'object') throw Error('请检查文章内容')
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    const titleZh = typeof input.titleZh === 'string' ? input.titleZh.trim() : ''
    const contentMarkdown = typeof input.contentMarkdown === 'string' ? input.contentMarkdown.trim() : ''
    const contentMarkdownZh = typeof input.contentMarkdownZh === 'string' ? input.contentMarkdownZh.trim() : ''
    if (!title) throw Error('请填写文章标题')
    if (!contentMarkdown) throw Error('请填写文章正文')
    const source = typeof input.source === 'string' ? input.source.trim() : ''
    const sourceUrl = typeof input.sourceUrl === 'string' ? input.sourceUrl.trim() : ''
    const assets = Array.isArray(input.assets) ? input.assets.filter(isAssetName) : []
    const readingMinutes = typeof input.readingMinutes === 'number' && Number.isSafeInteger(input.readingMinutes) && input.readingMinutes >= 1
      ? input.readingMinutes
      : estimateReadingMinutes(contentMarkdown)
    let saved!: Article
    await this.commit(async current => {
      const now = Date.now()
      const existing = input.id ? current.articles.find(a => a.id === input.id) : undefined
      if (existing) {
        const updatedAt = Math.max(now, existing.updatedAt + 1)
        saved = {
          ...existing,
          title,
          titleZh,
          source,
          sourceUrl,
          contentMarkdown,
          contentMarkdownZh,
          assets,
          readingMinutes,
          read: typeof input.read === 'boolean' ? input.read : existing.read,
          updatedAt,
          deletedAt: null,
        }
        return data(current.articles.map(a => a.id === existing.id ? saved : a), current.commands, current.progresses, current.links)
      }
      const id = 'art_' + randomUUID().replaceAll('-', '').slice(0, 16)
      saved = {
        id,
        title,
        titleZh,
        source,
        sourceUrl,
        contentMarkdown,
        contentMarkdownZh,
        assets,
        readingMinutes,
        read: Boolean(input.read),
        readProgress: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        ext: {},
      }
      return data([...current.articles, saved], current.commands, current.progresses, current.links)
    })
    return saved
  }

  async setRead(value: unknown): Promise<void> {
    const input = value as { id?: unknown; read?: unknown }
    if (!input || typeof input.id !== 'string' || typeof input.read !== 'boolean') throw Error('参数无效')
    const targetId = input.id
    const nextRead = input.read
    await this.commit(async current => {
      const existing = current.articles.find(a => active(a) && a.id === targetId)
      if (!existing || existing.read === nextRead) return current
      const updatedAt = Math.max(Date.now(), existing.updatedAt + 1)
      return data(current.articles.map(a => a.id === targetId ? { ...a, read: nextRead, updatedAt } : a), current.commands, current.progresses, current.links)
    })
  }

  async setReadProgress(value: unknown): Promise<void> {
    const input = value as { id?: unknown; progress?: unknown; anchor?: unknown }
    if (!input || typeof input.id !== 'string' || typeof input.progress !== 'number' || !Number.isFinite(input.progress)) {
      throw Error('参数无效')
    }
    const targetId = input.id
    const clamped = Math.round(Math.min(1, Math.max(0, input.progress)) * 10000) / 10000
    const anchor = typeof input.anchor === 'string' ? input.anchor.trim() : ''
    await this.commit(async current => {
      const existingArticle = current.articles.find(a => active(a) && a.id === targetId)
      if (!existingArticle) return current
      const prev = current.progresses.find(p => p.articleId === targetId)
      const prevVal = prev?.progress ?? existingArticle.readProgress
      if (Math.abs(prevVal - clamped) < 0.01 && clamped > 0 && clamped < 1 && (prev?.anchor ?? '') === anchor) return current
      if (prev && prev.progress === clamped && prev.anchor === anchor) return current
      const updatedAt = Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1)
      const nextEntry: ArticleProgress = { articleId: targetId, progress: clamped, anchor, updatedAt }
      const nextProgresses = prev
        ? current.progresses.map(p => (p.articleId === targetId ? nextEntry : p))
        : [...current.progresses, nextEntry]
      // Decoupled state write: NEVER mutates Article.updatedAt so content/translation edits never collide with scroll progress!
      return data(current.articles, current.commands, nextProgresses, current.links)
    })
  }

  async delete(value: unknown): Promise<void> {
    const id = typeof value === 'string' ? value : (value as { id?: unknown } | null)?.id
    if (typeof id !== 'string' || !id) throw Error('无效的文章标识')
    await this.commit(async current => {
      const existing = current.articles.find(a => active(a) && a.id === id)
      if (!existing) return current
      const updatedAt = Math.max(Date.now(), existing.updatedAt + 1)
      return data(current.articles.map(a => a.id === id ? { ...a, assets: [], updatedAt, deletedAt: updatedAt } : a), current.commands, current.progresses, current.links)
    })
  }

  private async transfer(local: ArticleData, next: ArticleData, protect: boolean, files: CloudFiles) {
    const remote = new Set(files.names())
    const needed = new Set(next.articles.filter(active).flatMap(a => a.assets))
    const originals = protect ? local.articles.filter(active).flatMap(a => a.assets) : []
    for (const assetName of new Set([...originals, ...needed])) {
      files.check()
      const expectedHash = assetHash(assetName)
      const cloudName = 'b-' + expectedHash
      const cached = await this.cachedAsset(assetName)
      const localBytes = cached ?? await files.recover?.(cloudName)
      const bytes = localBytes ?? await files.read(cloudName)
      if (!cached) {
        if (bytes.length === 0 || bytes.length > maxBytes || sha(bytes) !== expectedHash) {
          throw Error('文章配图校验失败，请核对后重试')
        }
        await replace(this.assetPath(assetName), bytes, files.check)
      }
      if (protect && localBytes && remote.has(cloudName) && sha(await files.read(cloudName)) !== expectedHash) {
        throw Error('云端文章配图校验失败，请核对后重试')
      }
      files.check()
      if (protect) await files.preserve?.(cloudName, bytes)
      if (needed.has(assetName) && !remote.has(cloudName)) await files.put(cloudName, bytes)
    }
  }

  adapter(): CloudAdapter {
    return {
      id: 'articles',
      title: '文章收藏',
      details,
      snapshot: () => this.load(),
      describe: value => decode(value).articles.filter(active).length + ' 篇文章',
      reconcile: async (local, heads, first, files, restore) => {
        const current = decode(local)
        const next = merge(restore !== undefined ? [decode(restore)] : [current, ...heads.map(decode)])
        await this.transfer(current, next, first || restore !== undefined, files)
        return next
      },
      apply: async (before, result, check) => {
        const saved = await this.commit(async current => {
          check()
          if (JSON.stringify(current) !== JSON.stringify(decode(before))) {
            throw Error('同步期间文章数据已更改，请重试')
          }
          return decode(result)
        }, check)
        return saved
      },
    }
  }
}
