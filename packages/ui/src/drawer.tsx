import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

const classes = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(' ')
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-warm)]'

function CloseIcon() {
  return <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="m4 4 8 8m0-8-8 8" />
  </svg>
}

export type DrawerSize = 'md' | 'lg'

const drawerWidths: Record<DrawerSize, string> = {
  md: 'w-[min(28rem,calc(100vw-0.75rem))]',
  lg: 'w-[min(34rem,calc(100vw-0.75rem))]',
}

export type DrawerProps = {
  open: boolean
  title: string
  leading?: ReactNode
  status?: ReactNode
  footer?: ReactNode
  children: ReactNode
  onClose: () => void
  size?: DrawerSize
}

export function Drawer({ open, title, leading, status, footer, children, onClose, size = 'md' }: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const backdropDown = useRef(false)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    const target = panel.querySelector<HTMLElement>('[data-autofocus]')
    if (target) target.focus()
    else panel.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return
      if (document.querySelector('[data-ui-popover], dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      onCloseRef.current()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open])

  if (!open) return null

  return <div data-ui-drawer-backdrop=""
    onPointerDown={event => {
      if (document.querySelector('[data-ui-popover], dialog[open]')) {
        backdropDown.current = false
        return
      }
      backdropDown.current = event.target === event.currentTarget
    }}
    onClick={event => {
      const started = backdropDown.current
      backdropDown.current = false
      if (!started || event.target !== event.currentTarget) return
      if (document.querySelector('[data-ui-popover], dialog[open]')) return
      onClose()
    }}
    className="fixed inset-0 z-40 flex justify-end bg-[var(--tb-overlay)]/55 transition-opacity duration-150 motion-reduce:transition-none">
    <aside ref={panelRef} data-ui-drawer="" role="dialog" aria-labelledby={titleId} tabIndex={-1}
      className={classes(
        'flex h-full max-w-full flex-col border-0 border-l border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] text-[var(--tb-text)] shadow-[var(--tb-drawer-shadow)] focus:outline-none',
        drawerWidths[size],
      )}>
      <header className="flex shrink-0 items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          {leading}
          <h2 id={titleId} className="m-0 min-w-0 truncate font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">{title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {status}
          <button type="button" aria-label="关闭抽屉" title="关闭 (Esc)" onClick={onClose}
            className={classes('tb-button grid size-7 cursor-pointer place-items-center border border-solid border-transparent bg-transparent p-0 text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
            <CloseIcon />
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        {children}
      </div>
      {footer && <footer className="shrink-0 border-0 border-t border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/75 px-4 py-2.5">
        {footer}
      </footer>}
    </aside>
  </div>
}
