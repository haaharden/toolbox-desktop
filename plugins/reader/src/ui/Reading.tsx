import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Appearance, Book, Chapter, Document, Platform, Position } from '../shared/types'
import { safeImage } from '../shared/document'
import { chapterAt, locate, sourceName } from '../shared/details'
import { Icon, Sheet } from './Elements'
import s from './reader.module.css'
import r from './reading.module.css'

type Props = {
  doc: Document
  book: Book
  platform: Platform
  appearance: Appearance
  move(p: Position): void
  prefs(patch: Partial<Appearance>): void
  close(): void
  error: string
}
const Body = memo(function Body({
  doc,
  article,
  zoom,
}: {
  doc: Document
  article: boolean
  zoom(src: string, alt: string): void
}) {
  return (
    <>
      {doc.blocks.map((b, i) => {
        if (b.tag === 'img') {
          const src = b.image
          return safeImage(src) ? (
            <button
              key={i}
              className={r.image}
              aria-label={'查看大图 ' + b.text}
              onClick={() => zoom(src, b.text)}
            >
              <img src={src} alt={b.text} />
            </button>
          ) : (
            <p key={i} className={r.absent}>
              {b.text}（图片未保存）
            </p>
          )
        }
        const Tag = b.tag
        const repeated =
          article &&
          i === 0 &&
          (Tag === 'h2' || Tag === 'h3') &&
          b.text.trim().replace(/\s*#$/, '') === doc.title.trim()
        return (
          <Tag key={i} hidden={repeated}>
            {b.text}
          </Tag>
        )
      })}
    </>
  )
})
function Contents({
  chapters,
  current,
  jump,
}: {
  chapters: Chapter[]
  current: number
  jump(n: number): void
}) {
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    requestAnimationFrame(() => active.current?.scrollIntoView({ block: 'center' }))
  }, [])
  return (
    <nav className={r.toc}>
      {chapters.map((chapter, i) => (
        <button
          key={i}
          ref={current === i ? active : null}
          aria-current={i === current ? 'location' : undefined}
          onClick={() => jump(chapter.paragraph)}
        >
          {chapter.label}
          {current === i && <Icon name="book" size={18} />}
        </button>
      ))}
    </nav>
  )
}
function AppearanceSheet({ value, change }: { value: Appearance; change(patch: Partial<Appearance>): void }) {
  const option = (label: string, items: [string, Partial<Appearance>, boolean][]) => (
    <div className={r.setting}>
      <span>{label}</span>
      <div className={s.choice}>
        {items.map(([name, patch, selected]) => (
          <button key={name} aria-pressed={selected} onClick={() => change(patch)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  )
  const { font, width, spacing = 1.85, margin = 22, paper = 'auto', face = 'serif' } = value
  return (
    <>
      <div className={r.setting}>
        <span>字号</span>
        <div className={s.line}>
          <button aria-label="减小字号" disabled={font <= 14} onClick={() => change({ font: font - 1 })}>
            <Icon name="minus" />
          </button>
          <input
            type="range"
            aria-label="字号"
            min={14}
            max={36}
            value={font}
            onChange={(e) => change({ font: Number(e.target.value) })}
          />
          <button aria-label="放大字号" disabled={font >= 36} onClick={() => change({ font: font + 1 })}>
            <Icon name="add" />
          </button>
        </div>
      </div>
      {option('字体', [
        ['宋体', { face: 'serif' }, face === 'serif'],
        ['黑体', { face: 'sans' }, face === 'sans'],
      ])}
      {option('行距', [
        ['紧凑', { spacing: 1.6 }, spacing === 1.6],
        ['适中', { spacing: 1.85 }, spacing === 1.85],
        ['宽松', { spacing: 2.15 }, spacing === 2.15],
      ])}
      {option('页边距', [
        ['小', { margin: 14, width: 44 }, margin === 14 || width === 48],
        ['中', { margin: 22, width: 36 }, margin === 22 && width === 36],
        ['大', { margin: 34, width: 27 }, margin === 34 || width === 26],
      ])}
      <div className={r.papers}>
        {(
          [
            ['auto', '跟随应用'],
            ['light', '白纸'],
            ['sepia', '暖纸'],
            ['dark', '夜间'],
          ] as const
        ).map(([key, name]) => (
          <button
            key={key}
            data-paper={key}
            aria-pressed={paper === key}
            onClick={() => change({ paper: key })}
          >
            <span>文</span>
            {name}
          </button>
        ))}
      </div>
    </>
  )
}
export default function Reading({ doc, book, platform, appearance, move, prefs, close, error }: Props) {
  const view = useRef<HTMLDivElement>(null),
    page = useRef<HTMLElement>(null)
  const [menu, setMenu] = useState(false),
    [sheet, setSheet] = useState<'toc' | 'type'>(),
    [image, setImage] = useState<{ src: string; alt: string }>()
  const [style, setStyle] = useState<Appearance>(() => ({
    font: appearance.font,
    width: appearance.width,
    paper: appearance.paper,
    margin: appearance.margin,
    spacing: appearance.spacing,
    face: appearance.face,
  }))
  const [index, setIndex] = useState(() => locate(doc, book.position)),
    [seek, setSeek] = useState<number>()
  const last = useRef(book.position),
    intent = useRef(false),
    dirty = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const start = useRef<{ x: number; y: number; t: number; selected: boolean } | undefined>(undefined),
    zoom = useCallback((src: string, alt: string) => setImage({ src, alt }), [])
  const article = book.category ? book.category === '文章' : book.kind === 'article'
  const chapters =
    doc.toc.length && doc.toc[0]!.paragraph === 0 ? doc.toc : [{ label: doc.title, paragraph: 0 }, ...doc.toc]
  const current = chapterAt(chapters, seek ?? index),
    end = doc.blocks.length - 1
  const percent = Math.round(((seek ?? index) * 100) / Math.max(1, end))
  const capture = useCallback((): Position | null => {
    if (!view.current || !page.current) return null
    const top = view.current.getBoundingClientRect().top + 2,
      items = page.current.children
    const atEnd =
      view.current.scrollTop > 0 &&
      view.current.scrollTop + view.current.clientHeight >= view.current.scrollHeight - 2
    let lo = atEnd ? items.length - 1 : 0,
      hi = items.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (items[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1
      else hi = mid
    }
    const el = items[lo]!,
      block = doc.blocks[lo]!,
      rect = el.getBoundingClientRect()
    const caret = document.caretRangeFromPoint(rect.left + 2, Math.max(top, rect.top + 2))
    const offset =
      !atEnd && caret && el.contains(caret.startContainer) && caret.startContainer.nodeType === Node.TEXT_NODE
        ? caret.startOffset
        : 0
    return { paragraph: lo, anchor: block.anchor, spine: block.spine, offset }
  }, [doc])
  const restore = useCallback(
    (p: Position | null) => {
      if (!view.current || !page.current || !p) return
      const i = locate(doc, p)
      if ((i === 0 || (article && i === 1 && doc.blocks[0]?.text === doc.title)) && !p.offset) {
        view.current.scrollTop = 0
        return
      }
      const el = page.current.children[i]!,
        node = el.firstChild
      let y = el.getBoundingClientRect().top
      if (p.offset > 0 && node?.nodeType === Node.TEXT_NODE) {
        const range = document.createRange()
        range.setStart(node, Math.min(p.offset, node.textContent?.length || 0))
        range.collapse(true)
        const line = range.getBoundingClientRect()
        if (line.height) y = line.top
      }
      view.current.scrollTop += y - view.current.getBoundingClientRect().top - 6
    },
    [doc, article],
  )
  function flush() {
    clearTimeout(timer.current)
    intent.current = false
    if (!dirty.current) return
    dirty.current = false
    const p = capture()
    if (p) {
      last.current = p
      setIndex(p.paragraph)
      move(p)
    }
  }
  function jump(n: number) {
    const block = doc.blocks[n]
    if (!block) return
    clearTimeout(timer.current)
    intent.current = false
    dirty.current = false
    const p = { paragraph: n, offset: 0, spine: block.spine, anchor: block.anchor }
    last.current = p
    setSheet(undefined)
    setIndex(n)
    setSeek(undefined)
    restore(p)
    move(p)
    view.current?.focus({ preventScroll: true })
  }
  function change(patch: Partial<Appearance>) {
    flush()
    setStyle((old) => ({ ...old, ...patch }))
    prefs(patch)
  }
  function leave() {
    flush()
    close()
  }
  function back() {
    if (image) setImage(undefined)
    else if (sheet) setSheet(undefined)
    else if (menu) setMenu(false)
    else leave()
  }
  useLayoutEffect(() => {
    restore(last.current)
  }, [restore, style])
  useEffect(() => {
    platform.paper?.(style.paper ?? 'auto')
  }, [platform, style.paper])
  useEffect(() => () => platform.paper?.('auto'), [platform])
  useEffect(() => {
    platform.backEnabled?.(true)
    view.current?.focus({ preventScroll: true })
    const resize = new ResizeObserver(() => {
      if (!dirty.current) restore(last.current)
    })
    resize.observe(page.current!)
    resize.observe(view.current!)
    const save = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', save)
    return () => {
      resize.disconnect()
      document.removeEventListener('visibilitychange', save)
      flush()
    }
  }, [restore])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (sheet || image || e.defaultPrevented || e.target instanceof HTMLInputElement) return
      if (e.key === 'Escape') {
        e.preventDefault()
        back()
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const dest = chapters[current + (e.key === 'ArrowLeft' ? -1 : 1)]
        if (dest) {
          e.preventDefault()
          jump(dest.paragraph)
        }
      }
      if (e.key === 'm' && !e.ctrlKey) setMenu((v) => !v)
      if (
        ['PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End', ' '].includes(e.key) &&
        !(e.target instanceof HTMLButtonElement)
      ) {
        intent.current = true
        view.current?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('readerback', back)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('readerback', back)
      window.removeEventListener('keydown', key)
    }
  })
  const next = (delta: number) => {
    const target = chapters[current + delta]
    if (target) jump(target.paragraph)
  }
  return (
    <div className={r.reading} data-paper={style.paper || 'auto'}>
      <div
        className={r.viewport}
        tabIndex={0}
        aria-label="正文"
        ref={view}
        onWheel={() => {
          intent.current = true
        }}
        onTouchMove={() => {
          intent.current = true
        }}
        onPointerDown={(e) => {
          intent.current = true
          start.current = {
            x: e.clientX,
            y: e.clientY,
            t: Date.now(),
            selected: !!window.getSelection()?.toString(),
          }
        }}
        onPointerCancel={() => {
          start.current = undefined
        }}
        onClick={(e) => {
          const down = start.current
          intent.current = dirty.current
          if (
            !down ||
            down.selected ||
            Date.now() - down.t > 400 ||
            Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 ||
            window.getSelection()?.toString() ||
            (e.target as Element).closest('button,pre')
          )
            return
          setMenu((v) => !v)
        }}
        onScroll={() => {
          if (!intent.current) return
          dirty.current = true
          clearTimeout(timer.current)
          timer.current = setTimeout(flush, 220)
          if (menu) setMenu(false)
        }}
      >
        <div
          className={r.measure}
          style={{
            fontSize: style.font,
            maxWidth: style.width + 'em',
            paddingInline: style.margin ?? (style.width === 26 ? 34 : style.width === 48 ? 14 : 22),
            lineHeight: style.spacing ?? 1.85,
          }}
          data-face={style.face}
        >
          {article && (
            <header className={r.mast}>
              {book.source && <details><summary>{sourceName(book.source)} · 查看来源</summary><p style={{overflowWrap:'anywhere',userSelect:'text'}}>{book.source}</p></details>}
              <h1>{doc.title}</h1>
            </header>
          )}
          <article className={r.page} lang="zh-CN" ref={page} data-book={!article}>
            <Body doc={doc} article={article} zoom={zoom} />
          </article>
        </div>
      </div>
      {error && (
        <span role="alert" className={s.error}>
          {error}
        </span>
      )}
      <footer className={r.footer}>
        <button aria-label="返回书架" title="返回书架 (Esc)" onClick={leave}>
          <Icon name="back" size={18} />
        </button>
        <button
          className={r.handle}
          aria-label="阅读菜单"
          title="阅读菜单 (M)"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <span>{chapters[current]?.label || doc.title}</span>
          {end > 0 && <span>{percent}%</span>}
          <Icon name="sliders" size={18} />
        </button>
      </footer>
      {menu && (
        <div className={r.controls}>
          <div className={s.line}>
            <button aria-label="上一章" disabled={current < 1} onClick={() => next(-1)}>
              <Icon name="back" />
            </button>
            <input
              aria-label="阅读进度"
              type="range"
              min="0"
              max={end}
              disabled={!end}
              value={seek ?? index}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (e.target.matches(':active')) setSeek(n)
                else jump(n)
              }}
              onPointerUp={(e) => jump(Number(e.currentTarget.value))}
              onPointerCancel={() => setSeek(undefined)}
            />
            <button aria-label="下一章" disabled={current >= chapters.length - 1} onClick={() => next(1)}>
              <Icon name="next" />
            </button>
          </div>
          <div className={r.bar}>
            <button onClick={leave}>
              <Icon name="shelf" />
              书架
            </button>
            <button onClick={() => setSheet('toc')}>
              <Icon name="toc" />
              目录
            </button>
            <button onClick={() => setSheet('type')}>
              <Icon name="text" />
              排版
            </button>
            <button aria-label="收起菜单" onClick={() => setMenu(false)}>
              <Icon name="close" />
            </button>
          </div>
        </div>
      )}
      {sheet === 'toc' && (
        <Sheet title="目录" close={() => setSheet(undefined)}>
          <Contents
            chapters={chapters}
            current={current}
            jump={(n) => {
              jump(n)
              setMenu(false)
            }}
          />
        </Sheet>
      )}
      {sheet === 'type' && (
        <Sheet
          title="排版"
          close={() => {
            setSheet(undefined)
            setMenu(false)
          }}
        >
          <AppearanceSheet value={style} change={change} />
        </Sheet>
      )}
      {image && (
        <dialog
          className={r.zoom}
          ref={(el) => {
            if (el && !el.open) el.showModal()
          }}
          onCancel={() => setImage(undefined)}
          onClick={() => setImage(undefined)}
        >
          <button aria-label="关闭图片">
            <Icon name="close" />
          </button>
          <img src={image.src} alt={image.alt} />
        </dialog>
      )}
    </div>
  )
}
