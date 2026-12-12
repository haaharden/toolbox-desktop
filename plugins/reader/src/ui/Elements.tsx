import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { Book, Details } from '../shared/types'
import { safeImage } from '../shared/document'
import s from './reader.module.css'

const paths = {
  add: 'M12 4v16M4 12h16',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M14 5l-7 7 7 7',
  next: 'M10 5l7 7-7 7',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  cloud: 'M7 18H6a4 4 0 0 1-.3-8 6.4 6.4 0 0 1 12.5-1 4.6 4.6 0 0 1-.4 9H7Z',
  check: 'm4 12 5 5L20 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  toc: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  more: 'M4 12a.75.75 0 1 1 1.5 0 .75.75 0 0 1-1.5 0m7.25 0a.75.75 0 1 1 1.5 0 .75.75 0 0 1-1.5 0m7.25 0a.75.75 0 1 1 1.5 0 .75.75 0 0 1-1.5 0',
  book: 'M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14',
  link: 'm9 15 6-6m-5-2 3-3a5 5 0 0 1 7 7l-3 3m-3 3-3 3a5 5 0 0 1-7-7l3-3',
  sort: 'M5 3v17l-3-3m9-11h10m-10 6h7m-7 6h4',
  apps: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  shelf: 'M3 4h4v16H3zm7 0h3v16h-3zm6 1 3-1 3 15-3 1z',
  edit: 'm4 16 12-12a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4',
  sync: 'M20 10A8 8 0 0 0 6 6L4 8m0 0V3m0 5h5m-5 6a8 8 0 0 0 14 4l2-2m0 0v5m0-5h-5',
  text: 'M3 18 8 5l5 13M5 14h6m5-3c4-2 5 0 5 2v5m0-5c-8 0-6 7 0 4',
  minus: 'M5 12h14',
  sliders: 'M3 8h12m4 0h2M3 16h2m4 0h12M15 8a2 2 0 1 1 4 0 2 2 0 0 1-4 0ZM5 16a2 2 0 1 1 4 0 2 2 0 0 1-4 0Z',
}
export function Icon({ name, size = 21 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function Cover({
  book,
  details,
}: {
  book: Pick<Book, 'kind' | 'title' | 'id'>
  details?: Partial<Details>
}) {
  const article = book.kind === 'article'
  const name = book.title.replace(/[（(][^()（）]{1,12}[)）]$/, '').trim() || book.title
  return (
    <span
      aria-hidden="true"
      className={article ? s.photo : s.cover}
      data-ink={parseInt(book.id.slice(-4), 16) % 6}
    >
      {safeImage(details?.image) ? (
        <img src={details.image} alt="" />
      ) : article ? (
        <Icon name="link" size={28} />
      ) : (
        <>
          <span className={s.leaf} data-short={name.length <= 5}>
            {name}
          </span>
          <svg viewBox="0 0 100 64" preserveAspectRatio="none" aria-hidden="true">
            {Array.from({ length: 17 }, (_, i) => (
              <path key={i} d={`M-5 ${38 + i * 1.7}Q20 ${-2 + i * 3} 53 ${28 + i * 1.5}T108 ${4 + i * 3}`} />
            ))}
          </svg>
        </>
      )}
    </span>
  )
}
export function Sheet({
  title,
  children,
  close,
  busy = false,
}: {
  title: string
  children: ReactNode
  close(): void
  busy?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={s.sheet}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onClick={(e) => {
        if (!busy && e.target === e.currentTarget) close()
      }}
    >
      <div className={s.sheetBody}>
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" disabled={busy} onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function reason(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error)
  if (/timeout|abort|timed out/i.test(raw)) return '连接超时，请检查网络后重试'
  if (/network|ENOTFOUND|ECONN|socket|connect|resolve host|unreachable|EAI_AGAIN|SSL/i.test(raw))
    return '暂时连不上服务器，请检查网络和地址后重试'
  if (!/[\u4e00-\u9fff]/.test(raw)) return '操作未完成，请重试'
  return raw.replace(/^.*?Error: /, '')
}
