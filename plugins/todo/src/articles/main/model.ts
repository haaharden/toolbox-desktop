import type { Article, ArticleData } from '../shared'

const validId = /^[a-zA-Z0-9_-]{1,48}$/
const validAsset = /^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif)$/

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
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    deletedAt: raw.deletedAt,
  }
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

export function data(articles: Article[]): ArticleData {
  return { version: 1, articles: [...articles].sort((a, b) => compare(a.id, b.id)) }
}

export function decode(value: unknown): ArticleData {
  const d = value as ArticleData
  requireValue(d && d.version === 1 && Array.isArray(d.articles))
  return data(d.articles.map(parseArticle))
}

function byArticle(a: Article, b: Article): number {
  return (a.updatedAt - b.updatedAt)
    || (Number(a.deletedAt !== null) - Number(b.deletedAt !== null))
    || (Number(a.read) - Number(b.read))
    || (a.createdAt - b.createdAt)
    || compare(a.title, b.title)
    || compare(a.contentMarkdown, b.contentMarkdown)
}

export function merge(documents: ArticleData[]): ArticleData {
  const versions = new Map<string, Article[]>()
  for (const doc of documents) {
    for (const item of doc.articles) {
      let list = versions.get(item.id)
      if (!list) {
        list = []
        versions.set(item.id, list)
      }
      list.push(item)
    }
  }
  return data(Array.from(versions.values(), rows => {
    const latest = rows.sort(byArticle).at(-1)!
    return latest.deletedAt === null ? latest : { ...latest, assets: [] }
  }))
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
