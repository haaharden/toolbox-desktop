import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

const classes = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(' ')
const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tb-warm)]'
const focusable = 'button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]'
const pendingFocus = new WeakMap<Document, { panel: HTMLElement; opener: HTMLElement | null }>()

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
  const panelRef = useRef<HTMLElement>(null)
  const backdropDown = useRef(false)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    const doc = panel.ownerDocument
    const previousFocus = doc.activeElement
    const pending = pendingFocus.get(doc)
    pendingFocus.delete(doc)
    const opener = pending && (previousFocus === doc.body || pending.panel.contains(previousFocus)) ? pending.opener
      : previousFocus instanceof HTMLElement ? previousFocus : null
    const target = panel.querySelector<HTMLElement>('[data-autofocus]') ?? panel
    target.focus()
    return () => {
      if (doc.activeElement !== doc.body && !panel.contains(doc.activeElement)) return
      // A keyed drawer replacement can mount in the same commit. Hand off the
      // original opener without moving focus out and back into the new drawer.
      const ticket = { panel, opener }
      pendingFocus.set(doc, ticket)
      queueMicrotask(() => {
        if (pendingFocus.get(doc) !== ticket) return
        pendingFocus.delete(doc)
        if (opener?.isConnected && (doc.activeElement === doc.body || panel.contains(doc.activeElement))) {
          opener.focus({ preventScroll: true })
        }
      })
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open], [aria-modal="true"]:not([data-ui-drawer])')) return
      const panel = panelRef.current
      if (!panel || panel.closest('[hidden]') || panel.offsetParent === null) return
      if (event.key === 'Tab') {
        // A live toast is not a picker and must not disable the modal focus trap.
        if (document.querySelector('[popover]:popover-open:not([role="status"])') || panel.querySelector('[data-ui-popover]')) return
        const tabbable = [...panel.querySelectorAll<HTMLElement>(focusable)].filter(node =>
          node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[inert]') && node.checkVisibility({ visibilityProperty: true }))
        const first = tabbable[0], last = tabbable.at(-1)
        const active = document.activeElement
        if (!active || !tabbable.includes(active as HTMLElement) || active === (event.shiftKey ? first : last)) {
          event.preventDefault()
          const next = (event.shiftKey ? last : first) ?? panel
          next.focus()
        }
        return
      }
      if (event.key !== 'Escape' || event.repeat) return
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
    className="fixed inset-x-0 bottom-0 top-[34px] z-40 flex justify-end bg-[var(--tb-overlay)]/60 backdrop-blur-[2px] transition-opacity duration-150 motion-reduce:transition-none">
    <aside ref={panelRef} data-ui-drawer="" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      className={classes(
        'flex h-full max-w-full flex-col border-0 border-l border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] text-[var(--tb-text)] shadow-[var(--tb-drawer-shadow)] focus:outline-none',
        drawerWidths[size],
      )}>
      <header className="flex shrink-0 items-center justify-between gap-2.5 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {leading}
          <h2 id={titleId} className="m-0 min-w-0 truncate font-[family-name:var(--tb-display)] text-[16px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">{title}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {status}
          <button type="button" aria-label="关闭抽屉" title="关闭 (Esc)" onClick={onClose}
            className={classes('tb-button grid size-7 cursor-pointer place-items-center border border-solid border-transparent bg-transparent p-0 text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]', focus)}>
            <CloseIcon />
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
        {children}
      </div>
      {footer && <footer className="shrink-0 border-0 border-t border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-5 py-3.5">
        {footer}
      </footer>}
    </aside>
  </div>
}
