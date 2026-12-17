import { useRef, useState } from 'react'
import { SegmentTrack } from '@toolbox/ui'
import { Icon } from './icons'

const modes = [['work', '只看工作'], ['both', '全部'], ['life', '只看生活']] as const
export type Mode = typeof modes[number][0]

export function ModeSwitch({ mode, pending, collapsed, change }: { mode: Mode; pending: boolean; collapsed: boolean; change: (value: Mode) => void }) {
  const drag = useRef<number | null>(null)
  const [preview, setPreview] = useState<Mode>()
  return <SegmentTrack value={mode} variant="warm" role="radiogroup" aria-busy={pending} aria-label="切换工作与生活"
    className={'flex shrink-0 touch-none select-none rounded-[11px] bg-[var(--tb-nav-hover)] p-0.5 ' + (collapsed ? 'min-[840px]:flex-col' : '')}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return
      drag.current = event.pointerId
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      if (drag.current !== event.pointerId) return
      const box = event.currentTarget.getBoundingClientRect()
      const ratio = box.width > box.height ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height
      setPreview(modes[Math.max(0, Math.min(2, Math.floor(ratio * 3)))]![0])
    }}
    onPointerUp={event => {
      if (drag.current !== event.pointerId) return
      const box = event.currentTarget.getBoundingClientRect()
      const ratio = box.width > box.height ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height
      const index = Math.max(0, Math.min(2, Math.floor(ratio * 3)))
      drag.current = null
      setPreview(undefined)
      change(modes[index]![0])
      event.currentTarget.querySelectorAll('button')[index]?.focus()
    }}
    onLostPointerCapture={() => { drag.current = null; setPreview(undefined) }}>
    {modes.map(([id, label], index) => <button key={id} data-mode={id} role="radio" type="button"
      aria-label={label} aria-checked={!pending && id === mode} data-segment-target={id === mode} tabIndex={id === mode ? 0 : -1}
      onClick={e => { if (!e.detail) change(id) }}
      onKeyDown={e => {
        const next = ['ArrowRight', 'ArrowDown'].includes(e.key) ? (index + 1) % 3 :
          ['ArrowLeft', 'ArrowUp'].includes(e.key) ? (index + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1
        if (next < 0) return
        e.preventDefault()
        change(modes[next]![0])
        e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
      }}
      className={'grid min-h-8 min-w-8 flex-1 cursor-pointer place-items-center rounded-[9px] border-0 transition-colors duration-[60ms] motion-reduce:transition-none ' +
        (preview === id && id !== mode ? 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]' : mode === id ? 'bg-[var(--tb-warm)] text-[var(--tb-bg)] shadow-sm' :
          'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
      <Icon name={id} className="size-[18px]" />
    </button>)}
  </SegmentTrack>
}
