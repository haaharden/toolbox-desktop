import { motionEnabled } from '@toolbox/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import type { DragEvent } from 'react'

// Highlight the item at its real destination without moving any hit targets.
export function settle(row: HTMLElement | null | undefined) {
  if (!row || !motionEnabled()) return
  for (const animation of row.getAnimations()) if (animation.id === 'drop') animation.cancel()
  row.animate([
    { boxShadow: 'inset 0 0 0 1px var(--tb-warm-border)', backgroundColor: 'var(--tb-warm-surface)' },
    { boxShadow: 'inset 0 0 0 0px transparent', backgroundColor: getComputedStyle(row).backgroundColor },
  ], { id: 'drop', duration: 254, easing: 'ease-out' })
}

export type DropPosition = 'before' | 'after'

let activeDrag: { group: string; id: string } | null = null

export function reorderIds(ids: readonly string[], draggedId: string, targetId: string, position: DropPosition): string[] | null {
  const from = ids.indexOf(draggedId)
  if (from < 0 || draggedId === targetId) return null
  const without = ids.filter(item => item !== draggedId)
  const targetIndex = without.indexOf(targetId)
  if (targetIndex < 0) return null
  const insertAt = position === 'before' ? targetIndex : targetIndex + 1
  without.splice(insertAt, 0, draggedId)
  if (without.every((id, index) => id === ids[index])) return null
  return without
}

export function sortByOrder<T extends { sortOrder?: number; createdAt: number; id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const ao = a.sortOrder
    const bo = b.sortOrder
    if (ao !== undefined && bo !== undefined && ao !== bo) return ao - bo
    if (ao !== undefined && bo === undefined) return -1
    if (ao === undefined && bo !== undefined) return 1
    return b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  })
}

function isDragBlockedTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [data-no-drag]'))
}

export function useSortableList(
  group: string,
  ids: readonly string[],
  onReorder: (nextIds: string[]) => void,
  disabled = false,
) {
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; position: DropPosition } | null>(null)
  const overRef = useRef<{ id: string; position: DropPosition } | null>(null)

  const landing = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!landing.current || landing.current !== ids.join('\n')) return
    landing.current = null
    settle(dropped.current)
  }, [ids])
  const dropped = useRef<HTMLElement | null>(null)
  const clear = () => {
    if (activeDrag?.group === group) activeDrag = null
    overRef.current = null
    setDragId(null)
    setOver(null)
  }

  const updateOver = (next: { id: string; position: DropPosition } | null) => {
    const prev = overRef.current
    if (prev?.id === next?.id && prev?.position === next?.position) return
    overRef.current = next
    setOver(next)
  }

  const itemProps = (id: string, options?: { disabled?: boolean }) => {
    const canDrag = !disabled && !options?.disabled && ids.length > 1
    return {
      draggable: canDrag,
      'data-drag-group': group,
      'data-drag-id': id,
      onDragStart: (event: DragEvent<HTMLElement>) => {
        if (!canDrag || isDragBlockedTarget(event.target)) {
          event.preventDefault()
          return
        }
        event.stopPropagation()
        activeDrag = { group, id }
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', id)
        requestAnimationFrame(() => {
          if (activeDrag?.group === group && activeDrag.id === id) setDragId(id)
        })
      },
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (!activeDrag || activeDrag.group !== group) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        if (activeDrag.id === id) {
          updateOver(null)
          return
        }
        const rect = event.currentTarget.getBoundingClientRect()
        const position: DropPosition = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
        updateOver({ id, position })
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!activeDrag || activeDrag.group !== group) return
        const related = event.relatedTarget as Node | null
        if (related && event.currentTarget.contains(related)) return
        if (overRef.current?.id === id) updateOver(null)
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (!activeDrag || activeDrag.group !== group) return
        event.preventDefault()
        event.stopPropagation()
        const dragged = activeDrag.id
        const rect = event.currentTarget.getBoundingClientRect()
        const position: DropPosition = overRef.current?.id === id
          ? overRef.current.position
          : event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
        clear()
        const next = reorderIds(ids, dragged, id, position)
        if (next) {
          dropped.current = event.currentTarget.parentElement?.querySelector<HTMLElement>(
            '[data-drag-group="' + CSS.escape(group) + '"][data-drag-id="' + CSS.escape(dragged) + '"]') ?? null
          landing.current = next.join('\n')
          onReorder(next)
        }
      },
      onDragEnd: (event: DragEvent<HTMLElement>) => {
        event.stopPropagation()
        clear()
      },
    }
  }

  return {
    itemProps,
    isDragging: (id: string) => dragId === id,
    dropPosition: (id: string): DropPosition | null => over?.id === id ? over.position : null,
  }
}

export function DropLine({ position }: { position: DropPosition | null }) {
  if (!position) return null
  return <span aria-hidden="true" data-drop-indicator={position}
    className={'pointer-events-none absolute inset-x-2 z-20 flex items-center ' + (position === 'before' ? '-top-[1px]' : '-bottom-[1px]')}>
    <span className="size-[6px] shrink-0 rounded-full bg-[var(--tb-warm)] shadow-[0_0_0_2px_var(--tb-surface)]" />
    <span className="h-[2px] flex-1 rounded-full bg-[var(--tb-warm)]" />
  </span>
}

export function DragGrip({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" title="拖动调整顺序"
    className={'pointer-events-none absolute top-1/2 left-[6px] inline-flex size-3.5 -translate-y-1/2 items-center justify-center text-[var(--tb-subtle)] opacity-0 transition-opacity duration-150 group-hover/row:opacity-55 group-focus-within/row:opacity-55 ' + className}>
    <svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor">
      <circle cx="2" cy="2.5" r="0.9" />
      <circle cx="6" cy="2.5" r="0.9" />
      <circle cx="2" cy="6" r="0.9" />
      <circle cx="6" cy="6" r="0.9" />
      <circle cx="2" cy="9.5" r="0.9" />
      <circle cx="6" cy="9.5" r="0.9" />
    </svg>
  </span>
}
