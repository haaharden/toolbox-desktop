import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Plan } from '../model'
import { planColumn } from '../contracts/planMoves'
import type { PlanGroup } from '../contracts/visibility'
import { Icon } from './icons'
import { otherStage } from './planColumns'
import type { StageId } from './planTree'

type Choice = { id: string; title: string; ancestors: string[]; path: string; children: boolean }

function parentChoices(plans: Plan[], group: PlanGroup | 'all', stage: StageId, excludeId?: string, theme?: boolean) {
  // A task can also establish a path through themes that only exist in the
  // opposite column. Always prefer this column's position for a shared theme.
  const rows = new Map<string, Plan>()
  const periods: StageId[] = theme ? [stage] : [stage, otherStage(stage)]
  for (const period of periods) {
    for (const row of planColumn(plans, period, group)) {
      if (!row.stage && !rows.has(row.id)) rows.set(row.id, row)
    }
  }
  const children = new Map<string | null, Plan[]>()
  for (const row of rows.values()) {
    const branch = children.get(row.parentId) ?? []
    branch.push(row)
    children.set(row.parentId, branch)
  }
  const choices: Choice[] = []
  const walk = (parent: string | null, ancestors: string[], path: string) => {
    for (const { id, title } of children.get(parent) ?? []) {
      if (id === excludeId) continue
      const label = path ? path + ' / ' + title : title
      choices.push({ id, title, ancestors, path: label, children: Boolean(children.get(id)?.some(p => p.id !== excludeId)) })
      walk(id, [...ancestors, id], label)
    }
  }
  walk(null, [], '')
  return choices
}

const normalize = (value: string) => value.trim().normalize('NFKC').toLocaleLowerCase()

export function PlanParentPicker({ plans, group, stage, excludeId, theme, value, onChange }: {
  plans: Plan[]
  group: PlanGroup | 'all'
  stage: StageId
  excludeId?: string
  theme?: boolean
  value: string
  onChange: (id: string) => void
}) {
  const choices = useMemo(() => parentChoices(plans, group, stage, excludeId, theme), [plans, group, stage, excludeId, theme])
  const selected = choices.find(row => row.id === value)
  const free = theme ? '顶层主题' : '不限主题（自由规划）'
  const label = theme ? '归属主题 / 上级子主题' : '归属主题 / 子主题'
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(new Set<string>())
  const [active, setActive] = useState('')
  const anchor = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const listId = useId()
  const search = normalize(query)
  const visible = choices.filter(row => search ? normalize(row.path).includes(search) : row.ancestors.every(id => expanded.has(id)))
  const entries: Choice[] = search ? visible : [{ id: '', title: free, path: free, ancestors: [], children: false }, ...visible]
  const index = Math.max(0, entries.findIndex(row => row.id === active))
  const current = entries[index]
  const activeId = listId + '-' + index
  useLayoutEffect(() => {
    if (open) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [open, activeId, search])

  function close() {
    setOpen(false)
    anchor.current?.focus({ preventScroll: true })
  }
  function select(id: string) {
    onChange(id)
    close()
  }
  function toggle(id: string) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setActive(id)
    input.current?.focus({ preventScroll: true })
  }
  return <div data-plan-parent-picker className="grid min-w-0 gap-1.5"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <span className="text-[12px] font-medium text-[var(--tb-muted)]">{label}</span>
    <input type="hidden" name="parentId" value={selected?.id ?? ''} />
    <div className="flex min-w-0 items-center gap-1">
      <button ref={anchor} type="button" aria-label={label} title={selected?.path ?? free}
        aria-expanded={open} aria-haspopup="tree" aria-controls={open ? listId : undefined}
        onClick={() => {
          if (open) { close(); return }
          setQuery('')
          setActive(selected?.id ?? '')
          setExpanded(new Set(selected?.ancestors))
          setOpen(true)
        }}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1.5 text-left font-[inherit] text-[13px] text-[var(--tb-text)] hover:border-[var(--tb-control-border)]">
        <span className="min-w-0 flex-1 truncate">{selected?.path ?? free}</span>
        <Icon name="chevron" className={'size-3.5 motion-safe:transition-transform ' + (open ? '-rotate-90' : 'rotate-90')} />
      </button>
      {selected && <button type="button" aria-label="清空归属" title="清空归属" onClick={() => select('')}
        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)]"><Icon name="close" /></button>}
    </div>
    {open && <div className="grid min-w-0 gap-1 rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] p-1.5">
      <div className="flex items-center gap-1 border-0 border-b border-solid border-[var(--tb-border)] px-1 pb-1">
        <Icon name="search" className="size-3.5 text-[var(--tb-muted)]" />
        <input ref={input} role="combobox" autoFocus aria-label="搜索主题" placeholder="搜索主题或子主题…"
          aria-autocomplete="list" aria-expanded aria-haspopup="tree" aria-controls={listId}
          aria-activedescendant={current ? activeId : undefined} value={query}
          onChange={event => { setQuery(event.currentTarget.value); setActive('') }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            const key = event.key
            if (key === 'Escape') close()
            else if (key === 'Enter') { if (current) select(current.id) }
            else if (key === 'ArrowDown' || key === 'ArrowUp') {
              const next = Math.max(0, Math.min(entries.length - 1, index + (key === 'ArrowDown' ? 1 : -1)))
              setActive(entries[next]?.id ?? '')
            } else if (!search && current) {
              if (key === 'ArrowRight') {
                if (current.children && !expanded.has(current.id)) toggle(current.id)
                else if (current.children) setActive(entries[index + 1]!.id)
              } else if (key === 'ArrowLeft') {
                if (expanded.has(current.id)) toggle(current.id)
                else setActive(current.ancestors.at(-1) ?? '')
              } else if (key === 'Home' || key === 'End') setActive(entries.at(key === 'Home' ? 0 : -1)!.id)
              else return
            } else return
            event.preventDefault()
            event.stopPropagation()
          }}
          className="min-w-0 flex-1 border-0 bg-transparent p-1 font-[inherit] text-[12.5px] text-[var(--tb-text)] outline-none" />
      </div>
      <div id={listId} role="tree" aria-label={label} className="max-h-[min(230px,34vh)] min-w-0 overflow-y-auto overscroll-contain"
        onMouseDown={event => event.preventDefault()}>
        {entries.map((row, i) => {
          const branch = !search && row.children
          const isExpanded = expanded.has(row.id)
          return <div key={row.id} id={listId + '-' + i} role="treeitem" aria-level={search ? 1 : row.ancestors.length + 1}
            data-plan-choice={row.id} aria-selected={row.id === (selected?.id ?? '')} aria-expanded={branch ? isExpanded : undefined}
            style={{ paddingInlineStart: search ? 0 : 'min(' + row.ancestors.length * 16 + 'px, 45%)' }}
            className={'flex min-w-0 items-center rounded-md text-[12.5px] motion-safe:transition-colors ' + (i === index ? 'bg-[var(--tb-nav-hover)]' : '')}>
            {branch ? <button type="button" tabIndex={-1} aria-label={(isExpanded ? '收起 ' : '展开 ') + row.title}
              onClick={() => toggle(row.id)}
              className="grid size-6 shrink-0 cursor-pointer place-items-center border-0 bg-transparent p-0 text-[var(--tb-muted)] hover:text-[var(--tb-warm)]">
              <Icon name="chevron" className={'size-3.5 motion-safe:transition-transform ' + (isExpanded ? 'rotate-90' : '')} />
            </button> : !search && <span className="w-6 shrink-0" />}
            <button type="button" tabIndex={-1} onClick={() => select(row.id)} title={row.path}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 border-0 bg-transparent px-1 py-1.5 text-left font-[inherit] text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{search ? row.path : row.title}</span>
              {row.id === (selected?.id ?? '') && <Icon name="check" className="size-3.5 text-[var(--tb-warm)]" />}
            </button>
          </div>
        })}
      </div>
      {!entries.length && <span className="px-2 py-1 text-[12px] text-[var(--tb-muted)]">
        {stage === 'later' && group !== 'all' ? '未找到主题。只能移到可见范围相同的主题下。' : '未找到主题'}
      </span>}
    </div>}
  </div>
}
