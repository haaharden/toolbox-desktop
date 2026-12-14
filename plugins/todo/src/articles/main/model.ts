import type { Article, ArticleData, BotCommand, BotCommandStatus } from '../shared'

const validId = /^[a-zA-Z0-9_-]{1,48}$/
const validAsset = /^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif)$/
const validCmdStatuses = new Set<BotCommandStatus>(['pending', 'done', 'failed'])

export function isAssetName(value: unknown): value is string {
  return typeof value === 'string' && validAsset.test(value)
}

export function assetHash(name: string): string {
  return name.slice(0, 64)
}

export function assetMime(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  return 'image/jpeg'
}

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error('文章数据格式无效，已保留本机记录')
}

function parseArticle(raw: Article): Article {
  const titleZh = raw.titleZh === undefined ? '' : raw.titleZh
  const contentMarkdownZh = raw.contentMarkdownZh === undefined ? '' : raw.contentMarkdownZh
  const rawProgress = (raw as { readProgress?: unknown }).readProgress
  const readProgress = rawProgress === undefined ? 0 : rawProgress
  requireValue(
    raw &&
    typeof raw === 'object' &&
    typeof raw.id === 'string' && validId.test(raw.id) &&
    typeof raw.title === 'string' &&
    typeof titleZh === 'string' &&
    typeof raw.source === 'string' &&
    typeof raw.sourceUrl === 'string' &&
    typeof raw.contentMarkdown === 'string' &&
    typeof contentMarkdownZh === 'string' &&
    Array.isArray(raw.assets) && raw.assets.every(isAssetName) &&
    Number.isSafeInteger(raw.readingMinutes) && raw.readingMinutes >= 1 &&
    typeof raw.read === 'boolean' &&
    typeof readProgress === 'number' && Number.isFinite(readProgress) && readProgress >= 0 && readProgress <= 1 &&
    Number.isSafeInteger(raw.createdAt) &&
    Number.isSafeInteger(raw.updatedAt) &&
    (raw.deletedAt === null || Number.isSafeInteger(raw.deletedAt)),
  )
  return {
    id: raw.id,
    title: raw.title,
    titleZh,
    source: raw.source,
    sourceUrl: raw.sourceUrl,
    contentMarkdown: raw.contentMarkdown,
    contentMarkdownZh,
    assets: raw.deletedAt === null ? [...new Set(raw.assets)] : [],
    readingMinutes: raw.readingMinutes,
    read: raw.read,
    readProgress: Math.round((readProgress as number) * 10000) / 10000,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    deletedAt: raw.deletedAt,
  }
}

function parseCommand(raw: unknown): BotCommand {
  requireValue(raw && typeof raw === 'object' && !Array.isArray(raw))
  const c = raw as Record<string, unknown>
  requireValue(
    typeof c.id === 'string' && validId.test(c.id) &&
    typeof c.instruction === 'string' &&
    Number.isSafeInteger(c.createdAt) &&
    Number.isSafeInteger(c.updatedAt) &&
    (c.completedAt === null || c.completedAt === undefined || Number.isSafeInteger(c.completedAt)) &&
    (c.deletedAt === null || c.deletedAt === undefined || Number.isSafeInteger(c.deletedAt)),
  )
  const status: BotCommandStatus =
    typeof c.status === 'string' && validCmdStatuses.has(c.status as BotCommandStatus)
      ? (c.status as BotCommandStatus)
      : 'pending'
  return {
    id: c.id as string,
    instruction: (c.instruction as string).replace(/\r\n?/g, '\n').trim(),
    url: typeof c.url === 'string' ? c.url.trim() : '',
    status,
    result: typeof c.result === 'string' ? c.result.replace(/\r\n?/g, '\n').trim() : '',
    createdAt: c.createdAt as number,
    updatedAt: c.updatedAt as number,
    completedAt: (c.completedAt ?? null) as number | null,
    deletedAt: (c.deletedAt ?? null) as number | null,
  }
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export function data(articles: Article[], commands: BotCommand[] = []): ArticleData {
  return {
    version: 1,
    articles: [...articles].sort((a, b) => compare(a.id, b.id)),
    commands: [...commands].sort((a, b) => compare(a.id, b.id)),
  }
}

export function decode(value: unknown): ArticleData {
  const d = value as ArticleData
  requireValue(d && d.version === 1 && Array.isArray(d.articles))
  const commands = Array.isArray(d.commands) ? d.commands.map(parseCommand) : []
  return data(d.articles.map(parseArticle), commands)
}

function byArticle(a: Article, b: Article): number {
  return (a.updatedAt - b.updatedAt)
    || (Number(a.deletedAt !== null) - Number(b.deletedAt !== null))
    || (Number(a.read) - Number(b.read))
    || (a.readProgress - b.readProgress)
    || (a.createdAt - b.createdAt)
    || compare(a.title, b.title)
    || compare(a.contentMarkdown, b.contentMarkdown)
}

function byCommand(a: BotCommand, b: BotCommand): number {
  return (a.updatedAt - b.updatedAt)
    || (Number(a.deletedAt !== null) - Number(b.deletedAt !== null))
    || (Number(a.status !== 'pending') - Number(b.status !== 'pending'))
    || compare(JSON.stringify(a), JSON.stringify(b))
}

export function merge(documents: ArticleData[]): ArticleData {
  const versions = new Map<string, Article[]>()
  const cmdVersions = new Map<string, BotCommand[]>()
  for (const doc of documents) {
    for (const item of doc.articles) {
      let list = versions.get(item.id)
      if (!list) {
        list = []
        versions.set(item.id, list)
      }
      list.push(item)
    }
    for (const cmd of doc.commands ?? []) {
      let list = cmdVersions.get(cmd.id)
      if (!list) {
        list = []
        cmdVersions.set(cmd.id, list)
      }
      list.push(cmd)
    }
  }
  return data(
    Array.from(versions.values(), rows => {
      const latest = rows.sort(byArticle).at(-1)!
      return latest.deletedAt === null ? latest : { ...latest, assets: [] }
    }),
    Array.from(cmdVersions.values(), rows => rows.sort(byCommand).at(-1)!),
  )
}

export function details(value: unknown) {
  const active = decode(value).articles.filter(a => a.deletedAt === null)
  return [{
    path: ['文章'],
    key: 'articles.index',
    title: 'articles.txt',
    content: active.map(a => `${a.read ? '[已读]' : '[未读]'} ${a.title} (${a.source || '未标注来源'}, 约 ${a.readingMinutes} 分钟)`).join('\n'),
  }]
}
