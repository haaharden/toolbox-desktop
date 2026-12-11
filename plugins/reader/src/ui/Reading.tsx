import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { safeImage } from '../shared/document'
import type { Document, Position } from '../shared/types'
import styles from './reader.module.css'

type Props = {
  doc: Document
  source: string
  initial: Position | null
  font: number
  width: number
  move(p: Position): void
  prefs(font: number, width: number): void
  close(): void
}
export default function Reading({ doc, source, initial, font, width, move, prefs, close }: Props) {
  const view = useRef<HTMLDivElement>(null),
    page = useRef<HTMLElement>(null)
  const [tools, setTools] = useState(true),
    [toc, setToc] = useState(false)
  const last = useRef(initial),
    intent = useRef(false),
    userScroll = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const capture = useCallback((): Position | null => {
    if (!view.current || !page.current) return null
    const top = view.current.getBoundingClientRect().top + 2
    const items = page.current.children
    let lo = 0,
      hi = items.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (items[mid]!.getBoundingClientRect().bottom <= top) lo = mid + 1
      else hi = mid
    }
    const item = items[lo]!,
      b = doc.blocks[lo]!,
      r = item.getBoundingClientRect()
    const caret = document.caretRangeFromPoint(r.left + 2, Math.max(r.top + 1, top))
    return {
      paragraph: lo,
      offset: caret && item.contains(caret.startContainer) ? caret.startOffset : 0,
      spine: b.spine,
      anchor: b.anchor,
    }
  }, [doc])
  const restore = useCallback(
    (pos: Position | null) => {
      if (!pos || !view.current || !page.current) return
      let i = doc.blocks.findIndex((b) => b.anchor === pos.anchor && b.spine === pos.spine)
      if (i < 0) {
        i = Math.max(0, Math.min(doc.blocks.length - 1, pos.paragraph))
        if (doc.blocks[i]?.spine !== pos.spine) {
          const first = doc.blocks.findIndex((b) => b.spine === pos.spine)
          if (first >= 0) i = first
        }
      }
      const el = page.current.children[i]!,
        node = el.firstChild
      let top = el.getBoundingClientRect().top
      if (pos.offset > 0 && node?.nodeType === 3) {
        const range = document.createRange()
        range.setStart(node, Math.min(node.textContent?.length || 0, pos.offset))
        range.collapse(true)
        top = range.getBoundingClientRect().top || top
      }
      view.current.scrollTop += top - view.current.getBoundingClientRect().top
    },
    [doc],
  )
  function save() {
    if (userScroll.current) {
      const p = capture()
      if (p) {
        last.current = p
        move(p)
      }
      userScroll.current = false
    }
  }
  function layoutChange(action: () => void) {
    save()
    intent.current = false
    last.current = capture()
    action()
  }
  useLayoutEffect(() => {
    restore(last.current)
  }, [font, width, tools, toc, restore])
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (!userScroll.current) restore(last.current)
    })
    if (page.current) observer.observe(page.current)
    const flush = () => {
      if (document.visibilityState === 'hidden') save()
    }
    document.addEventListener('visibilitychange', flush)
    return () => {
      observer.disconnect()
      clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', flush)
      save()
    }
  }, [restore])
  function jump(i: number) {
    const b = doc.blocks[i]!
    const p = { paragraph: i, offset: 0, anchor: b.anchor, spine: b.spine }
    userScroll.current = false
    clearTimeout(timer.current)
    last.current = p
    setToc(false)
    restore(p)
    move(p)
  }
  return (
    <>
      <div className={styles.tools}>
        {tools && (
          <>
            <button
              onClick={() => {
                save()
                close()
              }}
            >
              书架
            </button>
            <button onClick={() => layoutChange(() => setToc(!toc))}>目录</button>
            <button
              aria-label="减小字号"
              onClick={() => layoutChange(() => prefs(Math.max(14, font - 2), width))}
            >
              A−
            </button>
            <button
              aria-label="放大字号"
              onClick={() => layoutChange(() => prefs(Math.min(36, font + 2), width))}
            >
              A＋
            </button>
            <button
              onClick={() => layoutChange(() => prefs(font, width === 36 ? 26 : width === 26 ? 48 : 36))}
            >
              行宽 {width}
            </button>
          </>
        )}
        <button
          onClick={() =>
            layoutChange(() => {
              setTools(!tools)
              setToc(false)
            })
          }
        >
          {tools ? '隐藏控件' : '显示控件'}
        </button>
      </div>
      {toc && (
        <nav className={styles.toc}>
          {source && <p className={styles.meta}>来源　{source}</p>}
          {(doc.toc.length ? doc.toc : [{ label: doc.title, paragraph: 0 }]).map((t, i) => (
            <button key={i} onClick={() => jump(t.paragraph)}>
              {t.label}
            </button>
          ))}
        </nav>
      )}
      <div
        className={styles.viewport}
        ref={view}
        tabIndex={0}
        onWheel={() => {
          intent.current = true
        }}
        onTouchMove={() => {
          intent.current = true
        }}
        onPointerDown={() => {
          intent.current = true
        }}
        onKeyDown={(e) => {
          if ([' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key))
            intent.current = true
        }}
        onScroll={() => {
          if (intent.current) {
            userScroll.current = true
            clearTimeout(timer.current)
            timer.current = setTimeout(() => {
              save()
              intent.current = false
            }, 240)
          }
        }}
      >
        <article className={styles.page} ref={page} style={{ fontSize: font, maxWidth: width + 'em' }}>
          {doc.blocks.map((b, i) => {
            if (b.tag === 'img')
              return safeImage(b.image) ? (
                <img
                  key={i}
                  src={b.image}
                  alt={b.text}
                  onLoad={() => {
                    if (!userScroll.current) restore(last.current)
                  }}
                />
              ) : (
                <p key={i}>{b.text}（图片未保存）</p>
              )
            const Tag = b.tag
            return <Tag key={i}>{b.text}</Tag>
          })}
        </article>
      </div>
    </>
  )
}
