import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import type { CSSProperties, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'

type PopoverOptions = {
  matchWidth?: boolean
  minWidth?: number
}

export function FloatingPopover({ open, anchorRef, panelRef, onClose, matchWidth = false, minWidth, className, role, 'aria-label': ariaLabel, id, children, ...rest }: {
  open: boolean
  anchorRef: RefObject<HTMLElement | null>
  panelRef: RefObject<HTMLDivElement | null>
  onClose: () => void
  matchWidth?: boolean
  minWidth?: number
  className?: string
  role?: string
  'aria-label'?: string
  id?: string
  children: ReactNode
} & Record<string, unknown>) {
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' })
  const [portalTarget, setPortalTarget] = useState<Element | null>(null)

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current
    const panel = panelRef.current
    if (!anchor || !panel) return
    const margin = 8
    const gap = 6
    const rect = anchor.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const maxW = Math.max(120, viewportW - margin * 2)
    const maxViewportH = Math.max(140, viewportH - margin * 2)
    const desiredW = matchWidth ? Math.max(rect.width, minWidth ?? 0) : Math.max(panel.offsetWidth || 0, minWidth ?? 0)
    const width = Math.min(desiredW || rect.width, maxW)

    const naturalH = Math.min(maxViewportH, Math.max(panel.scrollHeight, panel.offsetHeight) || 280)
    const spaceBelow = viewportH - rect.bottom - margin - gap
    const spaceAbove = rect.top - margin - gap
    const placeAbove = spaceBelow < naturalH && spaceAbove > spaceBelow

    const rawTop = placeAbove
      ? rect.top - gap - naturalH
      : rect.bottom + gap
    const top = Math.max(margin, Math.min(rawTop, viewportH - margin - naturalH))
    const maxHeight = Math.max(140, viewportH - top - margin)
    const rawLeft = rect.left
    const left = Math.max(margin, Math.min(rawLeft, viewportW - margin - width))

    setStyle({
      position: 'fixed',
      top: Math.round(top),
      left: Math.round(left),
      ...(matchWidth ? { width: Math.round(width) } : minWidth ? { minWidth: Math.min(minWidth, maxW) } : {}),
      maxWidth: Math.round(maxW),
      maxHeight: Math.round(maxHeight),
      zIndex: 60,
      visibility: 'visible',
    })
  }, [anchorRef, panelRef, matchWidth, minWidth])

  useLayoutEffect(() => {
    if (!open) return
    const anchor = anchorRef.current
    setPortalTarget(anchor?.closest('dialog, [data-ui-drawer]') ?? document.body)
  }, [open, anchorRef])

  useLayoutEffect(() => {
    if (!open || !portalTarget) return
    updatePosition()
    const frame = requestAnimationFrame(updatePosition)
    return () => cancelAnimationFrame(frame)
  }, [open, portalTarget, updatePosition])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      requestAnimationFrame(() => {
        const anchor = anchorRef.current
        if (!anchor) return
        if (anchor.matches('button, [tabindex]')) anchor.focus()
        else anchor.querySelector<HTMLElement>('button:not(:disabled), [tabindex]:not([tabindex="-1"])')?.focus()
      })
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return
      if (target instanceof HTMLDialogElement) {
        event.preventDefault()
        event.stopPropagation()
      }
      onClose()
    }
    const handleScroll = (event: Event) => {
      const target = event.target
      if (target instanceof Node && panelRef.current?.contains(target)) return
      const anchor = anchorRef.current
      if (!anchor) { onClose(); return }
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
        onClose()
        return
      }
      updatePosition()
    }
    const handleResize = () => updatePosition()
    window.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('pointerdown', handlePointerDown, true)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      document.removeEventListener('pointerdown', handlePointerDown, true)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
    }
  }, [open, onClose, anchorRef, panelRef, updatePosition])

  if (!open || !portalTarget) return null
  return createPortal(
    <div {...rest} data-ui-popover="" ref={panelRef} id={id} role={role} aria-label={ariaLabel} style={style}
      className={className}>
      {children}
    </div>,
    portalTarget,
  )
}

export type { PopoverOptions }
