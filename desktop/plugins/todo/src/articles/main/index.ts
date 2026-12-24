import { createHash, randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { CloudAdapter, CloudFiles, PluginHostContext } from '@toolbox/sdk'
import { normalizeExt, type EntityLink } from '../../core/envelope'
import type { WebhookNotifier } from '../../core/ports'
import { estimateReadingMinutes, type Article, type ArticleData, type ArticleProgress, type BotCommand } from '../shared'
import { assetHash, assetMime, data, decode, details, isAssetName, merge } from './model'

const maxBytes = 24 * 1024 * 1024
const webhookKey = 'mealWebhookUrl'
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const active = (a: Article) => a.deletedAt === null
const activeCmd = (c: BotCommand) => c.deletedAt === null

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
  private watcher?: FSWatcher
  private watchTimer?: ReturnType<typeof setTimeout>
  private lastWrittenBody = ''
  private cache?: { ino: number; mtimeMs: number; size: number; doc: ArticleData; body: string }
  private readonly notifiedCommands = new Set<string>()

  constructor(
    private readonly ctx: PluginHostContext,
    private readonly dataDir: string,
    private readonly post: typeof fetch = fetch,
    private readonly webhook?: WebhookNotifier,
  ) {
    this.file = join(dataDir, 'articles.json')
  }

  async start() {
    await mkdir(this.dataDir, { recursive: true })
    try {
      this.watcher = watch(this.dataDir, { persistent: false }, (_event, filename) => {
        if (this.stopped) return
        if (filename && filename !== 'articles.json') return
        if (this.watchTimer) clearTimeout(this.watchTimer)
        this.watchTimer = setTimeout(() => {
          void this.handleExternalChange()
        }, 250)
      })
      this.watcher.on('error', () => { /* ignore watcher errors on Windows */ })
    } catch {
      /* ignore watch setup failure */
    }
    void this.notifyPendingCommands()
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
      this.ctx.emit('articlesChanged', null)
      if (this.ctx.cloud?.active('articles')) this.ctx.cloud.edited()
    } catch {
      /* wait until writer finishes atomic rename */
    }
  }

  private async load(): Promise<ArticleData> {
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

  private commit(change: (current: ArticleData) => Promise<ArticleData>, check?: () => void) {
    if (this.stopped) return Promise.reject(Error('文章模块已关闭'))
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
        if (!check && this.ctx.cloud?.active('articles')) this.ctx.cloud.edited()
        this.ctx.emit('articlesChanged', null)
      }
      return next
    })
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

  private async notifyPendingCommands(commands?: BotCommand[]) {
    if (this.stopped) return
    const list = commands ?? (await this.load().catch(() => undefined))?.commands ?? []
    const pending = list.filter(c => activeCmd(c) && c.status === 'pending')
    if (!pending.length) return
    const keys = pending.map(c => `${c.id}:${c.updatedAt}`)
    if (this.webhook) {
      await this.webhook.dispatch('bot_commands_pending', keys, {
        count: pending.length,
        commandIds: pending.map(c => c.id),
      })
      return
    }
    if (!this.ctx.secrets) return
    const url = (await this.ctx.secrets.get(webhookKey).catch(() => undefined))?.trim()
    if (!url) return
    const candidates = pending
      .map((cmd, i) => ({ cmd, key: keys[i]! }))
      .filter(c => !this.notifiedCommands.has(c.key))
    if (!candidates.length) return
    candidates.forEach(c => this.notifiedCommands.add(c.key))
    try {
      const response = await this.post(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'bot_commands_pending',
          count: candidates.length,
          commandIds: candidates.map(c => c.cmd.id),
        }),
        signal: AbortSignal.timeout(10_000),
      })
      if (!response.ok) candidates.forEach(c => this.notifiedCommands.delete(c.key))
    } catch {
      candidates.forEach(c => this.notifiedCommands.delete(c.key))
    }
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
    if (!instruction) throw Error('请填写要交给 AI 管家的指令或粘贴链接')
    let saved!: BotCommand
    const nextDoc = await this.commit(async current => {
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
    void this.notifyPendingCommands(nextDoc.commands)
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
        void this.notifyPendingCommands(saved.commands)
        return saved
      },
    }
  }
}
