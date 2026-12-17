import { useLayoutEffect, useRef } from 'react'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

export function motionEnabled() {
  return !matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Interrupt only the previous press on this element. A rapid second press
// starts at the live scale without affecting the parent's hit rectangle.
const presses = new WeakMap<Element, Animation>()
export function pressFeedback(node: Element | null) {
  if (!node || !motionEnabled()) return
  const previous = presses.get(node)
  const scale = previous ? getComputedStyle(node).scale : '1'
  previous?.cancel()
  const animation = node.animate([
    { scale: scale === 'none' ? '1' : scale }, { scale: '.88', offset: .3 },
    { scale: '1.04', offset: .72 }, { scale: '1' },
  ], { duration: 252, easing: 'ease-out' })
  presses.set(node, animation)
  animation.onfinish = () => presses.delete(node)
}

// Only this empty, inert surface moves. Neither the selected element nor
// its children are cloned, even during a privacy or orientation change.
export function SegmentTrack({ children, value, variant = 'default', ...props }:
  ComponentPropsWithoutRef<'div'> & { value: string; variant?: 'default' | 'warm' | 'flat' | 'surface' }) {
  const indicator = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const tile = indicator.current!
    const track = tile.parentElement!
    const buttons = track.querySelectorAll<HTMLElement>(':scope > button')
    const target = track.querySelector<HTMLElement>(':scope > button:is([data-segment-target=true],[aria-pressed=true],[aria-selected=true],[aria-checked=true])')
    if (!target) { tile.hidden = true; return }
    const place = () => {
      if (!target.offsetWidth) { tile.hidden = true; return }
      tile.style.transform = 'translate(' + target.offsetLeft + 'px,' + target.offsetTop + 'px)'
      tile.style.width = target.offsetWidth + 'px'
      tile.style.height = target.offsetHeight + 'px'
      tile.hidden = false
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(track)
    for (const button of buttons) observer.observe(button)
    return () => observer.disconnect()
  }, [value])
  return <div {...props} data-segments={variant}>
    <span hidden ref={indicator} data-motion="indicator" aria-hidden="true" />
    {children}
  </div>
}

export function FocusGlyph({ running, className }: { running: boolean; className?: string }) {
  // The desktop action ends a session. Show a square, never a pause symbol.
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" data-motion="focus"
    className={className} fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d={running ? 'M6 6 L18 6 L18 18 L6 18 Z' : 'M6 4 L20 12 L20 12 L6 20 Z'} />
  </svg>
}

export function CheckGlyph({ checked, className }: { checked?: boolean; className?: string }) {
  return <svg aria-hidden="true" data-motion="check" data-checked={checked} viewBox="0 0 24 24" width="15" height="15"
    fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path pathLength="1" d="M5 12 10 17 19 7" />
  </svg>
}

export function Strike({ done, children }: { done: boolean; children: ReactNode }) {
  return <span data-motion="strike" data-done={done}>{children}</span>
}
