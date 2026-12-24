import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { motionEnabled } from '@toolbox/ui'

// Scoped to one workspace. A ledger arriving on mount or during a sync
// has no local gesture to acknowledge.
export const LocalScore = createContext(false)

export function Balance({ value }: { value: number }) {
  const local = useContext(LocalScore)
  const last = useRef(value)
  const previous = useRef<HTMLSpanElement>(null)
  const current = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const from = last.current
    last.current = value
    if (from === value) return
    const old = previous.current!
    const next = current.current!
    const direction = Math.sign(value - from)
    const position = (element: HTMLElement) => {
      const matrix = getComputedStyle(element).transform
      return matrix === 'none' ? 0 : new DOMMatrixReadOnly(matrix).m42 / Math.max(1, element.offsetHeight)
    }
    const y = position(next)
    const oldY = position(old)
    // Reuse the more visible of the two numbers on interruption.
    const keepOld = old.dataset.number !== undefined && Math.abs(oldY) < Math.abs(y)
    const outgoing = keepOld ? old.dataset.number : String(from)
    const offset = keepOld ? oldY : y
    for (const node of [old, next]) for (const motion of node.getAnimations()) motion.cancel()
    delete old.dataset.number
    if (!local || !motionEnabled() || !next.offsetHeight) return
    const reverse = outgoing === String(value)
    old.dataset.number = reverse ? String(from) : outgoing
    const frame = (ratio: number) => ({ transform: 'translateY(' + ratio * 100 + '%)' })
    const options = { duration: 206, easing: 'cubic-bezier(.2,.72,.24,1)' }
    next.animate([frame(reverse ? oldY : offset + direction), frame(0)], options)
    // Keep the outgoing digits outside the clip until the finish callback
    // runs, even if a busy renderer misses the last animation frame.
    const exit = old.animate([frame(reverse ? y : offset), frame(-direction)], { ...options, fill: 'forwards' })
    exit.onfinish = () => {
      delete old.dataset.number
      exit.cancel()
    }
  }, [value, local])
  return <span data-motion="number" aria-live="polite" aria-atomic="true">
    <span ref={previous} aria-hidden="true" />
    <span ref={current}>{value}</span>
  </span>
}
