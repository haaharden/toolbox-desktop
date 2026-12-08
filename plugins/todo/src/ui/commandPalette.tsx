import { useEffect, useMemo, useRef, useState } from 'react'
import { isRadarTodo } from '../dates'
import { live } from '../model'
import type { Snapshot } from '../model'
import { Icon } from './icons'
import type { IconName } from './icons'
import { effectivePlanStage, planStageLabels, priorityShort, taskTargetDate } from './shared'

export type PaletteItem = {
  id: string
  group: string
  title: string
  subtitle?: string
  icon: IconName
  badge?: string
  run: () => void
}

export function CommandPalette({ open, state, onClose, actions }: {
  open: boolean
  state: Snapshot
  onClose: () => void
  actions: {
    newTodo: () => void
    startFocus: () => void
    openVault: () => void
    copyAgentPrompt: () => void
    syncCloud: () => void
    openTodo: (id: string, radar: boolean) => void
    openPlan: (id: string) => void
    openThought: (id: string) => void
    openJournal: (id: string) => void
    jumpInbox: (id: string) => void
  }
}) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const previousFocus = document.activeElement
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onCloseRef.current()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      { id: 'act:new-todo', group: '快捷动作', title: '新建待办', subtitle: '打开待办编辑表单', icon: 'plus', run: actions.newTodo },
      { id: 'act:focus', group: '快捷动作', title: '进入专注', subtitle: '立即开始 25 分钟单焦计时', icon: 'play', run: actions.startFocus },
      { id: 'act:vault', group: '快捷动作', title: '打开明文目录', subtitle: state.vault.path, icon: 'folder', run: actions.openVault },
      { id: 'act:agent', group: '快捷动作', title: '复制 Agent 整理指令', subtitle: '复制收件箱与北极星整理提示词', icon: 'spark', run: actions.copyAgentPrompt },
      { id: 'act:sync', group: '快捷动作', title: '同步云端', subtitle: state.settings.githubSyncEnabled ? state.settings.githubSyncRepo : '未配置云端同步', icon: 'sync', run: actions.syncCloud },
    ]

    for (const t of state.docs.todos.todos.filter(row => live(row) && !row.done)) {
      const radar = isRadarTodo(t, state.today)
      const target = taskTargetDate(t)
      items.push({
        id: 'todo:' + t.id,
        group: radar ? '远期雷达' : '待办',
        title: t.text.split('\n')[0] ?? t.text,
        subtitle: [t.nextStep ? '第一步：' + t.nextStep : '', target ?? ''].filter(Boolean).join(' · ') || undefined,
        icon: radar ? 'radar' : 'today',
        badge: priorityShort[t.priority],
        run: () => actions.openTodo(t.id, radar),
      })
    }

    for (const p of state.docs.todos.plans.filter(live)) {
      items.push({
        id: 'plan:' + p.id,
        group: '规划地图',
        title: p.title,
        subtitle: p.note.split('\n')[0] || undefined,
        icon: 'plans',
        badge: planStageLabels[effectivePlanStage(p)],
        run: () => actions.openPlan(p.id),
      })
    }

    for (const th of state.docs.thoughts.thoughts.filter(live)) {
      items.push({
        id: 'thought:' + th.id,
        group: '主题思考',
        title: th.title,
        subtitle: th.content.slice(0, 60).replace(/\s+/g, ' ') || undefined,
        icon: 'thinking',
        run: () => actions.openThought(th.id),
      })
    }

    for (const j of state.docs.journals.entries.filter(live)) {
      items.push({
        id: 'journal:' + j.id,
        group: '每日复盘',
        title: j.title || j.dateKey,
        subtitle: [j.dateKey, j.tomorrowOneThing].filter(Boolean).join(' · '),
        icon: 'journal',
        run: () => actions.openJournal(j.id),
      })
    }

    for (const m of state.docs.todos.memos.filter(row => live(row) && !row.archived)) {
      items.push({
        id: 'memo:' + m.id,
        group: '收件箱',
        title: m.content.split('\n')[0] ?? m.content,
        icon: 'inbox',
        run: () => actions.jumpInbox(m.id),
      })
    }

    return items
  }, [state, actions])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allItems.slice(0, 14)
    const tokens = q.split(/\s+/).filter(Boolean)
    return allItems.filter(item => {
      const hay = `${item.title} ${item.subtitle ?? ''} ${item.group} ${item.badge ?? ''}`.toLowerCase()
      return tokens.every(tok => hay.includes(tok))
    }).slice(0, 20)
  }, [allItems, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  function moveSelection(direction: number) {
    if (!filtered.length) return
    const next = (activeIndex + direction + filtered.length) % filtered.length
    setActiveIndex(next)
    resultsRef.current?.children.item(next)?.scrollIntoView({ block: 'nearest' })
  }

  function choose(item: PaletteItem | undefined) {
    if (!item) return
    onClose()
    item.run()
  }

  return <div data-command-palette role="dialog" aria-modal="true" aria-label="全局命令与搜索"
    onClick={e => { if (e.target === e.currentTarget) onClose() }}
    className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--tb-overlay)] px-4 pt-[min(14vh,96px)]">
    <div className="flex max-h-[min(70vh,520px)] w-[min(36rem,100%)] flex-col overflow-hidden rounded-[14px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-lg)]">
      <div className="flex items-center gap-2.5 border-0 border-b border-solid border-[var(--tb-border)] px-3.5 py-2.5">
        <Icon name="search" className="size-4 text-[var(--tb-muted)]" />
        <input ref={inputRef} type="text" aria-label="搜索待办、规划、思考或命令" value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="搜索待办、雷达、规划、复盘，或执行快捷动作…"
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              moveSelection(e.key === 'ArrowDown' ? 1 : -1)
            }
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(filtered[activeIndex]) }
          }}
          className="min-w-0 flex-1 border-0 bg-transparent font-[inherit] text-[14px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] focus:outline-none" />
        <kbd className="rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[11px] text-[var(--tb-subtle)]">Esc</kbd>
      </div>
      <div ref={resultsRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5" role="listbox">
        {filtered.length === 0 ? <p className="m-0 px-3 py-6 text-center text-[13px] text-[var(--tb-muted)]">没有匹配的结果</p>
          : filtered.map((item, idx) => {
            const active = idx === activeIndex
            return <button key={item.id} type="button" role="option" aria-selected={active} data-palette-item={item.id}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => choose(item)}
              className={'flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] border-0 px-2.5 py-2 text-left font-[inherit] transition-colors ' +
                (active ? 'bg-[var(--tb-nav-active)] text-[var(--tb-text)]' : 'bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]')}>
              <Icon name={item.icon} className={'size-4 ' + (active ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]')} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{item.title}</div>
                {item.subtitle && <div className="truncate text-[11px] text-[var(--tb-muted)]">{item.subtitle}</div>}
              </div>
              {item.badge && <span className="shrink-0 rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] text-[var(--tb-muted)]">{item.badge}</span>}
              <span className="shrink-0 text-[11px] text-[var(--tb-subtle)]">{item.group}</span>
            </button>
          })}
      </div>
    </div>
  </div>
}
