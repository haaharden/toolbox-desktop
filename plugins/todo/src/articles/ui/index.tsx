import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, Dialog, SegmentTrack } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import { errorText } from '../../ui/shared'
import { ARTICLE_ASSET_NAME_RE, ARTICLE_ASSET_PREFIX, type Article, type BotCommand } from '../shared'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>
type OnEvent = (name: string, listener: (payload: unknown) => void) => () => void
type PaperTheme = 'dark' | 'warm' | 'light'
type FontMode = 'sans' | 'serif'
type ReadFilter = 'all' | 'unread' | 'read'
type LangMode = 'zh' | 'en' | 'bi'

const PAPER_STORAGE_KEY = 'toolbox.articles.paper'
let articleCache: { articles: Article[]; commands: BotCommand[] } | null = null
const FONT_STORAGE_KEY = 'toolbox.articles.font'
const LANG_STORAGE_KEY = 'toolbox.articles.lang'
const PROGRESS_STORAGE_PREFIX = 'toolbox.articles.progress.'

function readLocalProgress(articleId: string): { p: number; t: number } | null {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_PREFIX + articleId)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { p?: unknown; t?: unknown }
    if (typeof parsed.p === 'number' && Number.isFinite(parsed.p) && typeof parsed.t === 'number') {
      return { p: Math.min(1, Math.max(0, parsed.p)), t: parsed.t }
    }
    return null
  } catch {
    return null
  }
}

function writeLocalProgress(articleId: string, progress: number) {
  try {
    const p = Math.round(Math.min(1, Math.max(0, progress)) * 10000) / 10000
    localStorage.setItem(PROGRESS_STORAGE_PREFIX + articleId, JSON.stringify({ p, t: Date.now() }))
  } catch { /* ignore */ }
}

function resolveSavedProgress(article: Article): number {
  const local = readLocalProgress(article.id)
  const remoteTs = article.progressUpdatedAt ?? article.updatedAt
  if (local && local.t >= remoteTs) return local.p
  return article.readProgress || local?.p || 0
}

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const val = localStorage.getItem(key) as T | null
    return val && allowed.includes(val) ? val : fallback
  } catch {
    return fallback
  }
}

const paperStyles: Record<PaperTheme, {
  label: string
  bg: string
  surface: string
  text: string
  muted: string
  border: string
  quoteBg: string
  codeBg: string
  accent: string
}> = {
  dark: {
    label: '暗纸',
    bg: '#161614',
    surface: '#1d1c19',
    text: '#eae6de',
    muted: '#9b958b',
    border: 'rgba(255,255,255,0.09)',
    quoteBg: 'rgba(217,119,87,0.08)',
    codeBg: 'rgba(255,255,255,0.06)',
    accent: '#d97757',
  },
  warm: {
    label: '暖纸',
    bg: '#f7f3eb',
    surface: '#efe9dd',
    text: '#2c2925',
    muted: '#736c61',
    border: 'rgba(44,41,37,0.12)',
    quoteBg: 'rgba(186,92,61,0.07)',
    codeBg: 'rgba(44,41,37,0.06)',
    accent: '#b85c3b',
  },
  light: {
    label: '白纸',
    bg: '#ffffff',
    surface: '#f6f6f5',
    text: '#1f1f1d',
    muted: '#6c6b66',
    border: 'rgba(31,31,29,0.10)',
    quoteBg: 'rgba(186,92,61,0.06)',
    codeBg: 'rgba(31,31,29,0.05)',
    accent: '#b85c3b',
  },
}

const SANS_STACK = 'var(--tb-font), -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
const SERIF_STACK = '"Newsreader", "Source Han Serif SC", "Noto Serif SC", Georgia, "Songti SC", serif'

function ArticleImage({
  src,
  alt,
  invoke,
  border,
  muted,
  onZoom,
}: {
  src: string
  alt: string
  invoke: Invoke
  border: string
  muted: string
  onZoom: (url: string, alt: string) => void
}) {
  const [resolvedUrl, setResolvedUrl] = useState<string>('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    setFailed(false)
    if (!src.startsWith(ARTICLE_ASSET_PREFIX)) {
      setResolvedUrl(src)
      return
    }
    const filename = src.slice(ARTICLE_ASSET_PREFIX.length)
    if (typeof location !== 'undefined' && location.protocol === 'toolbox:' && ARTICLE_ASSET_NAME_RE.test(filename)) {
      setResolvedUrl(`toolbox://host/media/articles/${filename}`)
      return
    }
    void invoke('articleAsset', filename)
      .then(result => {
        if (!active) return
        const { mime, base64 } = result as { mime: string; base64: string }
        setResolvedUrl(`data:${mime};base64,${base64}`)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => { active = false }
  }, [src, invoke])

  if (failed) {
    return <div className="my-5 rounded-xl border border-solid px-4 py-6 text-center text-[13px]" style={{ borderColor: border, color: muted }}>
      图片加载失败（{alt || '未命名配图'}）
    </div>
  }
  if (!resolvedUrl) {
    return <div className="my-5 h-44 animate-pulse rounded-xl" style={{ background: border }} />
  }
  return <figure className="my-6 m-0">
    <img
      src={resolvedUrl}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      onClick={() => onZoom(resolvedUrl, alt)}
      className="block max-h-[540px] w-full cursor-zoom-in rounded-xl border border-solid object-contain transition-opacity hover:opacity-95"
      style={{ borderColor: border }}
    />
    {alt && <figcaption className="mt-2 text-center text-[12.5px]" style={{ color: muted }}>{alt}</figcaption>}
  </figure>
}

function renderInline(text: string, accent: string, codeBg: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key++} className="font-semibold">{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key++} className="italic">{token.slice(1, -1)}</em>)
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={key++} className="rounded px-1.5 py-0.5 text-[0.9em]" style={{ background: codeBg }}>{token.slice(1, -1)}</code>)
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token)
      if (m) {
        nodes.push(
          <a key={key++} href={m[2]} target="_blank" rel="noreferrer" className="underline underline-offset-4" style={{ color: accent }}>
            {m[1]}
          </a>,
        )
      } else {
        nodes.push(token)
      }
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes
}

function ArticleMarkdown({
  markdown,
  invoke,
  theme,
  onZoom,
}: {
  markdown: string
  invoke: Invoke
  theme: typeof paperStyles.dark
  onZoom: (url: string, alt: string) => void
}) {
  const blocks = useMemo(() => {
    const lines = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
    const out: ReactNode[] = []
    let i = 0
    let k = 0

    while (i < lines.length) {
      const line = lines[i]!
      const trimmed = line.trim()
      if (!trimmed) { i++; continue }

      // Fenced code block
      if (trimmed.startsWith('```')) {
        const codeLines: string[] = []
        i++
        while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
          codeLines.push(lines[i]!)
          i++
        }
        i++
        out.push(
          <pre key={k++} className="my-5 overflow-x-auto rounded-xl p-4 text-[13.5px] leading-[1.65]" style={{ background: theme.codeBg, color: theme.text }}>
            <code>{codeLines.join('\n')}</code>
          </pre>,
        )
        continue
      }

      // Standalone image line
      const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed)
      if (imgMatch) {
        out.push(
          <ArticleImage
            key={k++}
            alt={imgMatch[1] ?? ''}
            src={imgMatch[2] ?? ''}
            invoke={invoke}
            border={theme.border}
            muted={theme.muted}
            onZoom={onZoom}
          />,
        )
        i++
        continue
      }

      // Horizontal rule
      if (/^([-*_]){3,}$/.test(trimmed)) {
        out.push(<hr key={k++} className="my-7 border-0 border-t border-solid" style={{ borderColor: theme.border }} />)
        i++
        continue
      }

      // Headings
      const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed)
      if (heading) {
        const level = Math.min(3, heading[1]!.length)
        const content = renderInline(heading[2]!, theme.accent, theme.codeBg)
        if (level === 1) {
          out.push(<h2 key={k++} className="mt-9 mb-4 text-[22px] leading-[1.35] font-semibold tracking-[-0.015em]" style={{ color: theme.text }}>{content}</h2>)
        } else if (level === 2) {
          out.push(<h3 key={k++} className="mt-8 mb-3 text-[19px] leading-[1.4] font-semibold tracking-[-0.01em]" style={{ color: theme.text }}>{content}</h3>)
        } else {
          out.push(<h4 key={k++} className="mt-6 mb-2.5 text-[16.5px] leading-[1.45] font-semibold" style={{ color: theme.text }}>{content}</h4>)
        }
        i++
        continue
      }

      // Blockquote
      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = []
        while (i < lines.length && lines[i]!.trim().startsWith('>')) {
          quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ''))
          i++
        }
        out.push(
          <blockquote key={k++} className="my-5 rounded-r-xl border-0 border-l-[3px] border-solid px-4 py-3 text-[15.5px] leading-[1.85]" style={{ borderLeftColor: theme.accent, background: theme.quoteBg, color: theme.text }}>
            {quoteLines.map((q, idx) => <p key={idx} className={idx === 0 ? 'm-0' : 'mt-2 mb-0'}>{renderInline(q, theme.accent, theme.codeBg)}</p>)}
          </blockquote>,
        )
        continue
      }

      // Unordered list
      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = []
        while (i < lines.length && /^[-*•]\s+/.test(lines[i]!.trim())) {
          items.push(lines[i]!.trim().replace(/^[-*•]\s+/, ''))
          i++
        }
        out.push(
          <ul key={k++} className="my-4 list-disc space-y-2 pl-6">
            {items.map((item, idx) => <li key={idx} className="leading-[1.85]">{renderInline(item, theme.accent, theme.codeBg)}</li>)}
          </ul>,
        )
        continue
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = []
        while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
          items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ''))
          i++
        }
        out.push(
          <ol key={k++} className="my-4 list-decimal space-y-2 pl-6">
            {items.map((item, idx) => <li key={idx} className="leading-[1.85]">{renderInline(item, theme.accent, theme.codeBg)}</li>)}
          </ol>,
        )
        continue
      }

      // Paragraph (accumulate until blank line or block starter)
      const paraLines: string[] = []
      while (
        i < lines.length &&
        lines[i]!.trim() !== '' &&
        !/^#{1,6}\s+/.test(lines[i]!.trim()) &&
        !lines[i]!.trim().startsWith('>') &&
        !lines[i]!.trim().startsWith('```') &&
        !/^!\[[^\]]*\]\([^)]+\)$/.test(lines[i]!.trim()) &&
        !/^[-*•]\s+/.test(lines[i]!.trim()) &&
        !/^\d+\.\s+/.test(lines[i]!.trim()) &&
        !/^([-*_]){3,}$/.test(lines[i]!.trim())
      ) {
        paraLines.push(lines[i]!.trim())
        i++
      }
      if (paraLines.length === 0 && i < lines.length) {
        paraLines.push(lines[i]!.trim())
        i++
      }
      out.push(
        <p key={k++} className="my-4 leading-[1.9]">
          {renderInline(paraLines.join('\n'), theme.accent, theme.codeBg)}
        </p>,
      )
    }

    return out
  }, [markdown, invoke, theme, onZoom])

  return <div className="text-[16px] break-words [overflow-wrap:anywhere]">{blocks}</div>
}

function BilingualArticleMarkdown({
  enMarkdown,
  zhMarkdown,
  invoke,
  theme,
  onZoom,
}: {
  enMarkdown: string
  zhMarkdown: string
  invoke: Invoke
  theme: typeof paperStyles.dark
  onZoom: (url: string, alt: string) => void
}) {
  const pairs = useMemo(() => {
    const enBlocks = enMarkdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n\n+/).map(s => s.trim()).filter(Boolean)
    const zhBlocks = zhMarkdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n\n+/).map(s => s.trim()).filter(Boolean)
    const len = Math.max(enBlocks.length, zhBlocks.length)
    return Array.from({ length: len }, (_, i) => ({
      en: enBlocks[i] ?? '',
      zh: zhBlocks[i] ?? '',
    }))
  }, [enMarkdown, zhMarkdown])

  return <div className="grid gap-1 text-[16px] break-words [overflow-wrap:anywhere]">
    {pairs.map((pair, idx) => {
      const enTrim = pair.en.trim()
      const zhTrim = pair.zh.trim()
      const isMediaOrRule = /^!\[[^\]]*\]\([^)]+\)$/.test(enTrim) || /^([-*_]){3,}$/.test(enTrim) || (enTrim !== '' && enTrim === zhTrim)
      if (isMediaOrRule) {
        return <div key={idx}>
          <ArticleMarkdown markdown={enTrim || zhTrim} invoke={invoke} theme={theme} onZoom={onZoom} />
        </div>
      }
      return <div
        key={idx}
        className="border-0 border-b border-dashed py-3 first:pt-0 last:border-b-0"
        style={{ borderColor: theme.border }}
      >
        {enTrim && (
          <div className="text-[14.5px] opacity-72" style={{ color: theme.muted }}>
            <ArticleMarkdown markdown={enTrim} invoke={invoke} theme={{ ...theme, text: theme.muted }} onZoom={onZoom} />
          </div>
        )}
        {zhTrim && (
          <div className={enTrim ? '-mt-2' : ''}>
            <ArticleMarkdown markdown={zhTrim} invoke={invoke} theme={theme} onZoom={onZoom} />
          </div>
        )}
      </div>
    })}
  </div>
}

export function Articles({
  dotEnabled = true,
  invoke,
  onEvent,
  toast,
}: {
  dotEnabled?: boolean
  invoke: Invoke
  onEvent: OnEvent
  toast: (message: string) => void
}) {
  const [articles, setArticles] = useState<Article[]>(() => articleCache?.articles ?? [])
  const [commands, setCommands] = useState<BotCommand[]>(() => articleCache?.commands ?? [])
  const [loading, setLoading] = useState(() => articleCache === null)
  const [selectedId, setSelectedId] = useState('')
  const [filter, setFilter] = useState<ReadFilter>('all')
  const [paper, setPaper] = useState<PaperTheme>(() => readStored(PAPER_STORAGE_KEY, ['dark', 'warm', 'light'] as const, 'dark'))
  const [font, setFont] = useState<FontMode>(() => readStored(FONT_STORAGE_KEY, ['sans', 'serif'] as const, 'serif'))
  const [lang, setLang] = useState<LangMode>(() => readStored(LANG_STORAGE_KEY, ['zh', 'en', 'bi'] as const, 'zh'))
  const [progress, setProgress] = useState(0)
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null)
  const [composerOpen, setComposerOpen] = useState(false)
  const [botOpen, setBotOpen] = useState(false)
  const [botInstruction, setBotInstruction] = useState('')
  const [botUrl, setBotUrl] = useState('')
  const [botSending, setBotSending] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [draftSource, setDraftSource] = useState('')
  const [draftSourceUrl, setDraftSourceUrl] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [saving, setSaving] = useState(false)
  const readerRef = useRef<HTMLDivElement>(null)
  const articleBodyRef = useRef<HTMLElement>(null)
  const restoringRef = useRef(false)
  const userScrolledRef = useRef(false)
  const pendingProgressRef = useRef<{ id: string; value: number } | null>(null)
  const lastSyncedRef = useRef<Record<string, number>>({})
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const localWriteAtRef = useRef(0)

  const flushReadingProgress = useCallback((force = false) => {
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current)
      syncTimerRef.current = null
    }
    const pending = pendingProgressRef.current
    if (!pending) return
    const prev = lastSyncedRef.current[pending.id] ?? -1
    if (!force && Math.abs(pending.value - prev) < 0.03) return
    if (Math.abs(pending.value - prev) < 0.01) return
    lastSyncedRef.current[pending.id] = pending.value
    pendingProgressRef.current = null
    void invoke('setArticleProgress', { id: pending.id, progress: pending.value }).catch(() => {})
  }, [invoke])

  const refresh = useCallback(async () => {
    try {
      const [list, cmdList] = await Promise.all([
        invoke('listArticles') as Promise<Article[]>,
        invoke('listBotCommands') as Promise<BotCommand[]>,
      ])
      articleCache = { articles: list, commands: cmdList }
      setArticles(list)
      setCommands(cmdList)
      setSelectedId(prev => prev && list.some(a => a.id === prev) ? prev : (list[0]?.id ?? ''))
    } catch (err) {
      toast(errorText(err))
    } finally {
      setLoading(false)
    }
  }, [invoke, toast])

  useEffect(() => {
    void refresh()
    return onEvent('articlesChanged', () => { void refresh() })
  }, [refresh, onEvent])

  const filtered = useMemo(() => {
    if (filter === 'unread') return articles.filter(a => !a.read)
    if (filter === 'read') return articles.filter(a => a.read)
    return articles
  }, [articles, filter])

  const current = useMemo(
    () => filtered.find(a => a.id === selectedId) ?? articles.find(a => a.id === selectedId) ?? filtered[0] ?? null,
    [filtered, articles, selectedId],
  )

  useEffect(() => {
    const target = current
    if (!target) {
      setProgress(0)
      return
    }
    const saved = resolveSavedProgress(target)
    const resumeTarget = target.read && saved >= 0.98 ? 0 : saved
    lastSyncedRef.current[target.id] = target.readProgress
    restoringRef.current = true
    userScrolledRef.current = false
    setProgress(resumeTarget)

    const applyScroll = () => {
      const el = readerRef.current
      if (!el) return
      const max = el.scrollHeight - el.clientHeight
      if (max > 0) {
        el.scrollTop = Math.round(resumeTarget * max)
      } else {
        el.scrollTop = 0
      }
    }

    const raf = requestAnimationFrame(() => {
      applyScroll()
      requestAnimationFrame(() => {
        restoringRef.current = false
      })
    })

    let observer: ResizeObserver | undefined
    if (resumeTarget > 0.01 && typeof ResizeObserver !== 'undefined' && articleBodyRef.current) {
      observer = new ResizeObserver(() => {
        if (!userScrolledRef.current) {
          restoringRef.current = true
          applyScroll()
          requestAnimationFrame(() => { restoringRef.current = false })
        }
      })
      observer.observe(articleBodyRef.current)
    }

    return () => {
      cancelAnimationFrame(raf)
      observer?.disconnect()
      flushReadingProgress(true)
    }
  }, [current?.id, flushReadingProgress])

  function choosePaper(next: PaperTheme) {
    setPaper(next)
    try { localStorage.setItem(PAPER_STORAGE_KEY, next) } catch { /* ignore */ }
  }

  function chooseFont(next: FontMode) {
    setFont(next)
    try { localStorage.setItem(FONT_STORAGE_KEY, next) } catch { /* ignore */ }
  }

  function chooseLang(next: LangMode) {
    setLang(next)
    try { localStorage.setItem(LANG_STORAGE_KEY, next) } catch { /* ignore */ }
  }

  async function toggleRead(article: Article) {
    try {
      await invoke('setArticleRead', { id: article.id, read: !article.read })
      await refresh()
    } catch (err) {
      toast(errorText(err))
    }
  }

  async function removeArticle(article: Article) {
    if (typeof window !== 'undefined' && !window.confirm(`确定删除「${article.title}」吗？`)) return
    try {
      await invoke('deleteArticle', article.id)
      toast('已删除文章')
      await refresh()
    } catch (err) {
      toast(errorText(err))
    }
  }

  async function submitNewArticle() {
    if (!draftTitle.trim() || !draftContent.trim() || saving) return
    setSaving(true)
    try {
      const saved = await invoke('saveArticle', {
        title: draftTitle.trim(),
        source: draftSource.trim(),
        sourceUrl: draftSourceUrl.trim(),
        contentMarkdown: draftContent.trim(),
      }) as Article
      setDraftTitle('')
      setDraftSource('')
      setDraftSourceUrl('')
      setDraftContent('')
      setComposerOpen(false)
      await refresh()
      setSelectedId(saved.id)
      toast('已收入文章')
    } catch (err) {
      toast(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  async function submitBotCommand() {
    if ((!botInstruction.trim() && !botUrl.trim()) || botSending) return
    setBotSending(true)
    try {
      await invoke('submitBotCommand', {
        instruction: botInstruction.trim(),
        url: botUrl.trim(),
      })
      setBotInstruction('')
      setBotUrl('')
      toast('已加入 Dot 的文章队列')
      await refresh()
    } catch (err) {
      toast(errorText(err))
    } finally {
      setBotSending(false)
    }
  }

  async function removeBotCommand(id: string) {
    try {
      await invoke('deleteBotCommand', id)
      await refresh()
    } catch (err) {
      toast(errorText(err))
    }
  }

  const theme = paperStyles[paper]
  const unreadCount = articles.filter(a => !a.read).length
  const pending = commands.filter(c => c.status === 'pending')
  const pendingCmdCount = pending.length
  const queue = [...pending, ...commands.filter(c => c.status !== 'pending').slice(0, 8)]

  return <div data-articles-view className="grid min-h-[calc(100vh-56px)] min-w-0 grid-cols-1 gap-4 min-[860px]:grid-cols-[260px_minmax(0,1fr)]">
    {/* Left minimal article index */}
    <aside className="flex min-w-0 flex-col gap-3 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3 min-[860px]:h-[calc(100vh-56px)] min-[860px]:sticky min-[860px]:top-0">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-baseline gap-2">
          <h2 className="m-0 text-[15px] font-semibold text-[var(--tb-text)]">文章</h2>
          {unreadCount > 0 && <span className="text-[12px] text-[var(--tb-warm)] tabular-nums">{unreadCount} 未读</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="交给 Dot 整理文章"
            title="交给 Dot"
            onClick={() => setBotOpen(true)}
            className="relative inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] border border-solid border-transparent bg-transparent text-[var(--tb-muted)] transition-colors hover:border-[var(--tb-border)] hover:bg-[var(--tb-bg)] hover:text-[var(--tb-text)]"
          >
            <Icon name="spark" className="size-3.5" />
            {pendingCmdCount > 0 && (
              <span className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--tb-warm)]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] px-2 text-[12px] text-[var(--tb-text)] transition-colors hover:border-[var(--tb-border-strong)]"
          >
            <Icon name="plus" className="size-3.5" />
            <span>收录</span>
          </button>
        </div>
      </div>

      <SegmentTrack value={filter} variant="flat" className="grid grid-cols-3 gap-1 rounded-[9px] bg-[var(--tb-bg)] p-1">
        {([['all', '全部'], ['unread', '未读'], ['read', '已读']] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={'h-7 cursor-pointer rounded-[7px] border-0 font-[inherit] text-[12px] transition-colors ' +
              (filter === key
                ? 'bg-[var(--tb-surface)] font-semibold text-[var(--tb-text)]'
                : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
          >
            {label}
          </button>
        ))}
      </SegmentTrack>

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
        {loading && <p className="px-2 py-4 text-[13px] text-[var(--tb-muted)]">正在读取文章…</p>}
        {!loading && filtered.length === 0 && (
          <div className="rounded-[10px] border border-dashed border-[var(--tb-border)] px-3 py-6 text-center text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
            {articles.length === 0
              ? '还没有文章。可以把链接交给 Dot 整理，也可以点「收录」手动添加。'
              : '当前筛选下没有文章。'}
          </div>
        )}
        {filtered.map(article => {
          const active = current?.id === article.id
          return (
            <button
              key={article.id}
              type="button"
              onClick={() => setSelectedId(article.id)}
              className={'flex w-full cursor-pointer flex-col gap-1.5 rounded-[10px] border border-solid px-3 py-2.5 text-left font-[inherit] transition-colors ' +
                (active
                  ? 'border-[var(--tb-warm)]/40 bg-[var(--tb-warm-surface)]'
                  : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}
            >
              <div className="flex items-start gap-2">
                <span
                  className={'mt-[6px] size-1.5 shrink-0 rounded-full ' + (article.read ? 'bg-[var(--tb-border-strong)]' : 'bg-[var(--tb-warm)]')}
                  aria-hidden="true"
                />
                <span className={'line-clamp-2 text-[13.5px] leading-[1.45] ' + (article.read ? 'font-normal text-[var(--tb-muted)]' : 'font-medium text-[var(--tb-text)]')}>
                  {lang === 'zh' && article.titleZh ? article.titleZh : article.title}
                </span>
              </div>
              <div className="flex items-center gap-2 pl-3.5 text-[11.5px] text-[var(--tb-muted)]">
                <span>约 {article.readingMinutes} 分钟</span>
                {article.contentMarkdownZh && (
                  <span className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10px] leading-[1.2] text-[var(--tb-muted)]">双语</span>
                )}
                {(() => {
                  const p = resolveSavedProgress(article)
                  const pct = Math.round(p * 100)
                  if (!article.read && pct >= 3 && pct <= 97) {
                    return <>
                      <span>·</span>
                      <span className="text-[var(--tb-warm)]">读到 {pct}%</span>
                    </>
                  }
                  return <>
                    <span>·</span>
                    <span>{article.read ? '已读' : '未读'}</span>
                  </>
                })()}
              </div>
            </button>
          )
        })}
      </div>
    </aside>

    {/* Right minimalist editorial reader */}
    <section
      className="relative flex min-w-0 flex-col overflow-hidden rounded-[14px] border border-solid transition-colors min-[860px]:h-[calc(100vh-56px)]"
      style={{ background: theme.bg, borderColor: theme.border, color: theme.text }}
    >
      {/* Top subtle reading progress bar */}
      <div className="h-[2px] w-full shrink-0" style={{ background: theme.border }}>
        <div
          className="h-full transition-[width] duration-150"
          style={{ width: `${Math.round(progress * 100)}%`, background: theme.accent }}
        />
      </div>

      {/* Slim reader controls */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-0 border-b border-solid px-4 py-2.5"
        style={{ borderColor: theme.border }}
      >
        <div className="flex items-center gap-1.5">
          {(['dark', 'warm', 'light'] as const).map(key => (
            <button
              key={key}
              type="button"
              onClick={() => choosePaper(key)}
              className="h-7 cursor-pointer rounded-full border border-solid px-2.5 font-[inherit] text-[12px] transition-colors"
              style={{
                borderColor: paper === key ? theme.accent : theme.border,
                background: paper === key ? theme.quoteBg : 'transparent',
                color: paper === key ? theme.accent : theme.muted,
                fontWeight: paper === key ? 600 : 400,
              }}
            >
              {paperStyles[key].label}
            </button>
          ))}
          <span className="mx-1 h-3.5 w-px" style={{ background: theme.border }} />
          {([['serif', '衬线'], ['sans', '无衬线']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => chooseFont(key)}
              className="h-7 cursor-pointer rounded-full border border-solid px-2.5 font-[inherit] text-[12px] transition-colors"
              style={{
                borderColor: font === key ? theme.accent : theme.border,
                background: font === key ? theme.quoteBg : 'transparent',
                color: font === key ? theme.accent : theme.muted,
                fontWeight: font === key ? 600 : 400,
              }}
            >
              {label}
            </button>
          ))}
          {current && current.contentMarkdownZh && (
            <>
              <span className="mx-1 h-3.5 w-px" style={{ background: theme.border }} />
              {([['zh', '中文'], ['en', '原文'], ['bi', '中英对照']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  data-article-lang={key}
                  onClick={() => chooseLang(key)}
                  className="h-7 cursor-pointer rounded-full border border-solid px-2.5 font-[inherit] text-[12px] transition-colors"
                  style={{
                    borderColor: lang === key ? theme.accent : theme.border,
                    background: lang === key ? theme.quoteBg : 'transparent',
                    color: lang === key ? theme.accent : theme.muted,
                    fontWeight: lang === key ? 600 : 400,
                  }}
                >
                  {label}
                </button>
              ))}
            </>
          )}
        </div>

        {current && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={current.read} onClick={() => { void toggleRead(current) }}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-solid px-3 font-[inherit] text-[12px] font-medium transition-colors"
              style={{
                borderColor: current.read ? theme.border : theme.accent,
                background: current.read ? theme.surface : theme.quoteBg,
                color: current.read ? theme.muted : theme.accent,
              }}
            >
              <Icon key={current.id} name="bookmark" filled={current.read} className="size-3.5" />
              <span>{current.read ? '已读' : '标为已读'}</span>
            </button>
            <button
              type="button"
              aria-label="删除文章"
              title="删除文章"
              onClick={() => { void removeArticle(current) }}
              className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full border border-solid bg-transparent transition-colors hover:opacity-80"
              style={{ borderColor: theme.border, color: theme.muted }}
            >
              <Icon name="trash" className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Scrollable centered editorial body */}
      <div
        ref={readerRef}
        onScroll={event => {
          const el = event.currentTarget
          const max = el.scrollHeight - el.clientHeight
          const next = max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0
          setProgress(next)
          if (restoringRef.current || !current) return
          userScrolledRef.current = true
          const now = Date.now()
          if (now - localWriteAtRef.current >= 220) {
            localWriteAtRef.current = now
            writeLocalProgress(current.id, next)
          }
          pendingProgressRef.current = { id: current.id, value: next }
          if (syncTimerRef.current) clearTimeout(syncTimerRef.current)
          syncTimerRef.current = setTimeout(() => {
            writeLocalProgress(current.id, next)
            flushReadingProgress(false)
          }, 1500)
        }}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-10 min-[860px]:px-12"
      >
        {!current ? (
          <div className="mx-auto flex max-w-[460px] flex-col items-center justify-center py-20 text-center">
            <Icon name="articles" className="mb-3 size-8 opacity-40" />
            <p className="m-0 text-[15px] font-medium">安静的阅读空间</p>
            <p className="mt-2 text-[13.5px] leading-relaxed" style={{ color: theme.muted }}>
              把文章链接加入 Dot 队列，整理好的文章会出现在这里。
            </p>
          </div>
        ) : (
          <article
            ref={articleBodyRef}
            className="mx-auto max-w-[660px]"
            style={{ fontFamily: font === 'serif' ? SERIF_STACK : SANS_STACK }}
          >
            {/* Top-most strictly minimal header: ONLY Source + Reading time + Read status */}
            <header className="mb-8 border-0 border-b border-solid pb-6" style={{ borderColor: theme.border }}>
              <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]" style={{ color: theme.muted, fontFamily: SANS_STACK }}>
                {(current.source || current.sourceUrl) && (
                  current.sourceUrl ? (
                    <a
                      href={current.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 no-underline hover:underline"
                      style={{ color: theme.accent }}
                    >
                      <span>{current.source || current.sourceUrl}</span>
                      <Icon name="arrowUpRight" className="size-3.5" />
                    </a>
                  ) : (
                    <span>{current.source}</span>
                  )
                )}
                {(current.source || current.sourceUrl) && <span aria-hidden="true">·</span>}
                <span>约 {current.readingMinutes} 分钟</span>
                <span aria-hidden="true">·</span>
                <span style={{ color: current.read ? theme.muted : theme.accent }}>
                  {current.read ? '已读' : '未读'}
                </span>
              </div>
              <h1 className="m-0 text-[27px] leading-[1.35] font-semibold tracking-[-0.02em]" style={{ color: theme.text }}>
                {current.contentMarkdownZh && lang === 'zh'
                  ? (current.titleZh || current.title)
                  : current.contentMarkdownZh && lang === 'bi' && current.titleZh
                    ? current.titleZh
                    : current.title}
              </h1>
              {current.contentMarkdownZh && lang === 'bi' && current.titleZh && (
                <p className="mt-1.5 mb-0 text-[15px] leading-[1.45]" style={{ color: theme.muted }}>
                  {current.title}
                </p>
              )}
            </header>

            {current.contentMarkdownZh && lang === 'bi' ? (
              <BilingualArticleMarkdown
                enMarkdown={current.contentMarkdown}
                zhMarkdown={current.contentMarkdownZh}
                invoke={invoke}
                theme={theme}
                onZoom={(url, alt) => setLightbox({ url, alt })}
              />
            ) : (
              <ArticleMarkdown
                markdown={current.contentMarkdownZh && lang === 'zh' ? current.contentMarkdownZh : current.contentMarkdown}
                invoke={invoke}
                theme={theme}
                onZoom={(url, alt) => setLightbox({ url, alt })}
              />
            )}
          </article>
        )}
      </div>
    </section>

    {/* Lightbox Zoom */}
    {lightbox && (
      <div
        role="dialog"
        aria-label="查看大图"
        onClick={() => setLightbox(null)}
        className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/82 p-6"
      >
        <img src={lightbox.url} alt={lightbox.alt} className="max-h-[90vh] max-w-[92vw] rounded-xl object-contain" />
      </div>
    )}

    {/* Discreet AI Bot Command Dialog */}
    <Dialog open={botOpen} title="交给 Dot" onClose={() => setBotOpen(false)}>
      <div className="grid gap-3">
        <label className="grid gap-1 text-[12.5px] text-[var(--tb-muted)]">
          <span>想让 Dot 怎么整理</span>
          <textarea
            rows={4}
            value={botInstruction}
            onChange={e => setBotInstruction(e.target.value)}
            placeholder="帮我收录这篇英文文章，附上中文摘要。"
            className="resize-y rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] p-3 font-[inherit] text-[13.5px] leading-relaxed text-[var(--tb-text)] outline-none focus:border-[var(--tb-warm)]"
          />
        </label>
        <label className="grid gap-1 text-[12.5px] text-[var(--tb-muted)]">
          <span>附带链接（可选）</span>
          <input
            type="url"
            value={botUrl}
            onChange={e => setBotUrl(e.target.value)}
            placeholder="https://x.com/... 或任意文章链接"
            className="h-9 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] px-3 text-[13.5px] text-[var(--tb-text)] outline-none focus:border-[var(--tb-warm)]"
          />
        </label>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11.5px] text-[var(--tb-muted)]">
            {dotEnabled ? 'Dot 连接这台电脑后可读取队列，处理结果会显示在下方。' : '本机 Dot 已关闭。队列会保留，开启后才可处理。'}
          </span>
          <div className="flex gap-2">
            <Button tone="neutral" onClick={() => setBotOpen(false)}>关闭</Button>
            <Button disabled={(!botInstruction.trim() && !botUrl.trim()) || botSending} onClick={() => { void submitBotCommand() }}>
              {botSending ? '保存中…' : '加入队列'}
            </Button>
          </div>
        </div>
        {commands.length > 0 && (
          <div className="mt-1 grid gap-1.5 border-0 border-t border-solid border-[var(--tb-border)] pt-3">
            <span className="text-[11.5px] font-medium text-[var(--tb-muted)]">文章队列</span>
            <div className="grid max-h-[210px] gap-1.5 overflow-y-auto pr-0.5">
              {queue.map(cmd => (
                <div key={cmd.id} className="flex items-start justify-between gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] px-2.5 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span
                        className={'font-medium ' + (
                          cmd.status === 'pending'
                            ? 'text-[var(--tb-warm)]'
                            : cmd.status === 'done'
                              ? 'text-[#66b884]'
                              : 'text-[#e06c6c]'
                        )}
                      >
                        {cmd.status === 'pending' ? '待 Dot 处理' : cmd.status === 'done' ? '已执行' : '执行失败'}
                      </span>
                    </div>
                    <p className="m-0 mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-[var(--tb-text)]">{cmd.instruction}</p>
                    {cmd.url && <p className="m-0 mt-0.5 truncate text-[11px] text-[var(--tb-muted)]">{cmd.url}</p>}
                    {cmd.result && <p className="m-0 mt-1 text-[11.5px] text-[var(--tb-muted)]">回复：{cmd.result}</p>}
                  </div>
                  <button
                    type="button"
                    aria-label="删除指令记录"
                    onClick={() => { void removeBotCommand(cmd.id) }}
                    className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-surface)] hover:text-[var(--tb-text)]"
                  >
                    <Icon name="trash" className="size-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Dialog>

    {/* Manual Add Article Dialog */}
    <Dialog open={composerOpen} title="收录文章" onClose={() => setComposerOpen(false)}>
      <div className="grid gap-3">
        <label className="grid gap-1 text-[12.5px] text-[var(--tb-muted)]">
          <span>标题</span>
          <input
            type="text"
            value={draftTitle}
            onChange={e => setDraftTitle(e.target.value)}
            placeholder="文章标题"
            className="h-9 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] px-3 text-[13.5px] text-[var(--tb-text)] outline-none focus:border-[var(--tb-warm)]"
          />
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="grid gap-1 text-[12.5px] text-[var(--tb-muted)]">
            <span>信息来源（可选）</span>
            <input
              type="text"
              value={draftSource}
              onChange={e => setDraftSource(e.target.value)}
              placeholder="例如：X · @thedankoe"
              className="h-9 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] px-3 text-[13.5px] text-[var(--tb-text)] outline-none focus:border-[var(--tb-warm)]"
            />
          </label>
          <label className="grid gap-1 text-[12.5px] text-[var(--tb-muted)]">
            <span>原文链接（可选）</span>
            <input
              type="url"
              value={draftSourceUrl}
              onChange={e => setDraftSourceUrl(e.target.value)}
              placeholder="https://..."
              className="h-9 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] px-3 text-[13.5px] text-[var(--tb-text)] outline-none focus:border-[var(--tb-warm)]"
            />
          </label>
        </div>
        <label className="grid gap-1 text-[12.5px] text-[var(--tb-muted)]">
          <span>正文（Markdown）</span>
          <textarea
            rows={10}
            value={draftContent}
            onChange={e => setDraftContent(e.target.value)}
            placeholder="粘贴完整原文…"
            className="resize-y rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-bg)] p-3 font-[inherit] text-[13.5px] leading-relaxed text-[var(--tb-text)] outline-none focus:border-[var(--tb-warm)]"
          />
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <Button tone="neutral" onClick={() => setComposerOpen(false)}>取消</Button>
          <Button disabled={!draftTitle.trim() || !draftContent.trim() || saving} onClick={() => { void submitNewArticle() }}>
            {saving ? '保存中…' : '保存文章'}
          </Button>
        </div>
      </div>
    </Dialog>
  </div>
}
