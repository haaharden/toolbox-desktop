import type { EntityLink, ExtMap } from '../core/envelope'

export type Article = {
  id: string
  title: string
  titleZh: string
  source: string
  sourceUrl: string
  contentMarkdown: string
  contentMarkdownZh: string
  assets: string[]
  readingMinutes: number
  read: boolean
  readProgress: number
  progressUpdatedAt?: number
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  ext?: ExtMap
}

export type ArticleProgress = {
  articleId: string
  progress: number
  anchor: string
  updatedAt: number
}

export type BotCommandStatus = 'pending' | 'done' | 'failed'

export type BotCommand = {
  id: string
  instruction: string
  url: string
  status: BotCommandStatus
  result: string
  createdAt: number
  updatedAt: number
  completedAt: number | null
  deletedAt: number | null
}

export type ArticleData = {
  version: 1
  articles: Article[]
  commands: BotCommand[]
  progresses: ArticleProgress[]
  links: EntityLink[]
}

export const ARTICLE_ASSET_PREFIX = 'article-asset://'
export const ARTICLE_ASSET_NAME_RE = /^[a-f0-9]{64}\.(jpg|jpeg|png|webp|gif)$/

export function estimateReadingMinutes(markdown: string): number {
  const plain = markdown
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`#>*_\-~]/g, ' ')
  const cjk = (plain.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g) ?? []).length
  const words = (plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9]+/g) ?? []).length
  const totalUnits = cjk + words * 1.4
  return Math.max(1, Math.round(totalUnits / 360))
}
