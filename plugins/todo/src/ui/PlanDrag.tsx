import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { planMoveCount, type PlanMove } from '../contracts/planMoves'
import type { PlanGroup } from '../contracts/visibility'
import type { Plan } from '../model'
import { columnFor, periodLabel, type Columns } from './planColumns'
import type { StageId } from './planTree'

type Source = { id: string; group: PlanGroup; from: StageId | 'draft' }
type Preview = { x: number; y: number; label: string; line?: { left: number; top: number; width: number } }
type Actions = {
  columns: Columns
  plans: Plan[]
  expand: (stage: StageId, group: PlanGroup, id: string) => void
  move: (move: PlanMove) => void
  draft: (id: string, to: StageId | null, parentId?: string | null) => void
}

function sourceOf(target: EventTarget | null): Source | undefined {
  if (!(target instanceof Element) || target.closest('textarea, [contenteditable=true], input:not([type=checkbox])')) return
  const row = target.closest<HTMLElement>('[data-plan-id]')
  if (!row) return
  const { planId: id, planStage: from, planGroup: group } = row.dataset
  if (id && (from === 'now' || from === 'later' || from === 'draft') && (group === 'company' || group === 'personal')) {
    return { id, from, group }
  }
}

// A heading's middle receives children. Its top and bottom belong to its
// sibling list, so the line after an open heading clears its entire subtree.
function destination({ id, from, group }: Source, hit: Element, y: number, actions: Actions, validate: (move: PlanMove) => number) {
  const targetGroup = hit.closest<HTMLElement>('[data-plan-group]')?.dataset.planGroup
  if (hit.closest('[data-plan-draft-pool]')) {
    if (targetGroup && targetGroup !== group) return
    if (from === 'draft' || !columnFor(actions.columns, from, group)?.byId.get(id)?.stage) return
    return { label: '移回草稿池', commit: () => actions.draft(id, null) }
  }
  const section = hit.closest<HTMLElement>('[data-plan-period]')
  const to = section?.dataset.planPeriod
  if (!section || (to !== 'now' && to !== 'later')) return
  const column = columnFor(actions.columns, to, group)
  if (!column) return
  const row = hit.closest<HTMLElement>('[data-plan-id]')
  const target = row && column.byId.get(row.dataset.planId!)
  const root = hit.closest<HTMLElement>('[data-plan-root]')
  let parentId: string | null | undefined
  let beforeId: string | null = null
  let marker: HTMLElement | null = null
  let line: Preview['line']
  if (row && target) {
    if (target.id === id) return
    const box = row.getBoundingClientRect()
    const edge = Math.min(8, box.height * .27)
    if (!target.stage && y >= box.top + edge && y <= box.bottom - edge) {
      parentId = target.id
      marker = row
    } else {
      // Draft promotion has no sibling anchor in the move contract.
      if (from === 'draft') return
      const after = y > box.top + box.height / 2
      const siblings = column.children.get(target.parentId)!
      parentId = target.parentId
      beforeId = after ? siblings[siblings.indexOf(target) + 1]?.id ?? null : target.id
      const bottom = row.parentElement!.getBoundingClientRect().bottom
      line = { left: box.left, top: after ? bottom : box.top, width: Math.min(box.width - 4, 110) }
    }
  } else if (root) {
    parentId = null
    const first = root.dataset.planRoot === 'start'
    if (first) beforeId = column.children.get(null)?.[0]?.id ?? null
    const box = root.getBoundingClientRect()
    line = { left: box.left, top: first ? box.bottom : box.top, width: Math.min(box.width, 110) }
  } else {
    if (from === to || hit.closest('[data-plan-children], [data-period-focus], form')) return
    marker = section.querySelector('[data-plan-header]')
  }
  if (targetGroup && targetGroup !== group) {
    if (to !== 'later') return
    if (parentId !== null) return { label: '无法移到此处 · 会改变可见范围' }
  }
  const suffix = parentId === undefined ? '保留归属' : parentId === null ? '顶层' : column.byId.get(parentId)?.title
  const place = '移至' + periodLabel[to]
  if (from === 'draft') {
    return { marker, label: place + ' · ' + suffix, commit: () => actions.draft(id, to, parentId) }
  }
  const move: PlanMove = { id, from, to, group, ...(parentId === undefined ? { keepPath: true } : { parentId, beforeId }) }
  const count = validate(move)
  if (!count) return
  return { marker, line, label: place + ' · ' + count + ' 项 · ' + suffix, commit: () => actions.move(move) }
}

export function PlanDrag({ board, ...actions }: Actions & { board: RefObject<HTMLDivElement | null> }) {
  const latest = useRef(actions)
  const [preview, setPreview] = useState<Preview>()
  useLayoutEffect(() => { latest.current = actions })
  useEffect(() => {
    const view = board.current!
    const scroller = view.closest<HTMLElement>('[data-todo-workspace]')
    let press: { pointerId: number; x: number; y: number; source: Source } | undefined
    let source: Source | undefined
    let marker: HTMLElement | undefined
    let expandTimer = 0, scrollFrame = 0
    let pointer = { x: 0, y: 0 }
    let blockClick = false
    let validated: { plans: Plan[]; key: string; count: number } | undefined

    // Validation walks collapsed descendants too. Reuse its result until
    // either the data or the drop destination changes.
    function validate(move: PlanMove) {
      const { plans } = latest.current
      const key = JSON.stringify(move)
      if (validated?.plans !== plans || validated.key !== key) {
        validated = { plans, key, count: planMoveCount(plans, move) }
      }
      return validated.count
    }

    function clear() {
      if (marker) delete marker.dataset.planDrop
      marker = undefined
      validated = undefined
      press = undefined
      source = undefined
      delete view.dataset.planDragging
      clearTimeout(expandTimer)
      cancelAnimationFrame(scrollFrame)
      setPreview(undefined)
    }
    function show(hit: Element | null, x: number, y: number) {
      if (!source) return
      const result = hit && view.contains(hit) ? destination(source, hit, y, latest.current, validate) : undefined
      const next = result?.marker ?? undefined
      if (marker !== next) {
        if (marker) delete marker.dataset.planDrop
        clearTimeout(expandTimer)
        marker = next
        if (marker) {
          marker.dataset.planDrop = 'inside'
          if (marker.dataset.planId && marker.querySelector('button[aria-expanded=false]')) {
            const { planStage, planId } = marker.dataset
            const { group } = source
            expandTimer = window.setTimeout(() => latest.current.expand(planStage as StageId, group, planId!), 400)
          }
        }
      }
      const rect = view.getBoundingClientRect()
      const line = result?.line
      setPreview({
        x: Math.max(0, Math.min(x + 14, window.innerWidth - 242)) - rect.left,
        y: (y + 50 < window.innerHeight ? y + 16 : y - 40) - rect.top,
        label: result?.label ?? '无法移到此处',
        line: line && { ...line, left: line.left - rect.left, top: line.top - rect.top },
      })
      return result
    }
    function scroll() {
      if (!scroller || !source) return
      const { x, y } = pointer
      const box = scroller.getBoundingClientRect()
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) return
      const delta = Math.max(0, y - box.bottom + 42) - Math.max(0, box.top + 42 - y)
      if (!delta) return
      const before = scroller.scrollTop
      scroller.scrollBy({ top: Math.sign(delta) * Math.ceil(Math.abs(delta) / 3), behavior: 'instant' })
      if (before === scroller.scrollTop) return
      show(document.elementFromPoint(x, y), x, y)
      scrollFrame = requestAnimationFrame(scroll)
    }
    function over(x: number, y: number, hit = document.elementFromPoint(x, y)) {
      pointer = { x, y }
      cancelAnimationFrame(scrollFrame)
      scrollFrame = requestAnimationFrame(scroll)
      return show(hit, x, y)
    }
    function down(event: PointerEvent) {
      blockClick = false
      if (event.button !== 0 || !event.isPrimary) return
      const item = sourceOf(event.target)
      if (item) press = { source: item, pointerId: event.pointerId, x: event.clientX, y: event.clientY }
    }
    function move(event: PointerEvent) {
      if (!press || press.pointerId !== event.pointerId) return
      if (!source) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6) return
        source = press.source
        blockClick = true
        view.dataset.planDragging = source.group
        if (event.isTrusted) view.setPointerCapture(event.pointerId)
      }
      event.preventDefault()
      over(event.clientX, event.clientY)
    }
    function up(event: PointerEvent) {
      if (!press || press.pointerId !== event.pointerId) return
      const result = source && over(event.clientX, event.clientY)
      clear()
      result?.commit?.()
    }
    function suppress(event: MouseEvent) {
      if (!blockClick || !event.detail) return
      event.preventDefault()
      event.stopPropagation()
      blockClick = false
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !press && !source) return
      event.preventDefault()
      clear()
    }
    // Accept native drag events from desktop integrations through the same hit
    // testing and validation path. No plan names are exported via DataTransfer.
    function start(event: DragEvent) {
      source = sourceOf(event.target)
      if (source) view.dataset.planDragging = source.group
    }
    function drag(event: DragEvent) {
      if (!source) return
      event.preventDefault()
      const result = over(event.clientX, event.clientY, event.target as Element)
      if (event.type === 'drop') {
        clear()
        result?.commit?.()
      }
    }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    view.addEventListener('pointerdown', down, options)
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', up, options)
    window.addEventListener('pointercancel', clear, options)
    window.addEventListener('blur', clear, options)
    window.addEventListener('keydown', escape, options)
    view.addEventListener('click', suppress, { ...options, capture: true })
    view.addEventListener('dragstart', start, options)
    view.addEventListener('dragover', drag, options)
    view.addEventListener('drop', drag, options)
    view.addEventListener('dragend', clear, options)
    return () => { controller.abort(); clear() }
  }, [board])

  if (!preview) return null
  return <>
    {preview.line && <div aria-hidden data-plan-insertion style={preview.line}
      className="pointer-events-none absolute z-30 -mt-px h-[2px] rounded-full bg-[var(--tb-warm)] before:absolute before:-top-[2px] before:left-0 before:size-1.5 before:rounded-full before:bg-[var(--tb-warm)]" />}
    <div role="status" data-plan-preview style={{ left: preview.x, top: preview.y }}
      className="pointer-events-none absolute z-40 max-w-[228px] truncate rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)]">
      {preview.label}
    </div>
  </>
}
