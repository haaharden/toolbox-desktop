import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { isRadarTodo } from '../dates'
import { live } from '../model'
import type { Snapshot } from '../model'
import { Icon } from './icons'
import type { IconName } from './icons'
import { effectivePlanStage, planStageLabels, priorityShort, quietControl, taskTargetDate } from './shared'

export type PaletteItem = {
  id: string
  group: string
  title: string
  subtitle?: string
  icon: IconName
  badge?: string
  run: () => void
}

const pages = [
  ['today', '今日'], ['plans', '规划'], ['radar', '雷达'], ['thinking', '思考'], ['points', '积分'],
] as const
const commands = '快捷操作'

type PaletteProps = {
  open: boolean
  state: Snapshot
  onClose: () => void
  actions: {
    newTodo: () => void
    newPlan: () => void
    newThought: () => void
    newJournal: () => void
    openSettings: () => void
    navigate: (page: typeof pages[number][0]) => void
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
}

function collectItems(state: Snapshot, actions: PaletteProps['actions']): PaletteItem[] {
  const { githubSyncEnabled, githubSyncRepo } = state.settings
  const items: PaletteItem[] = [
    { id: 'act:new-todo', group: commands, title: '新建待办', subtitle: '聚焦今日快速捕获', icon: 'plus', run: actions.newTodo },
    { id: 'act:focus', group: commands, title: '进入专注', subtitle: '开始 25 分钟单焦计时', icon: 'play', run: actions.startFocus },
    ...pages.map(([page, title]): PaletteItem => ({ id: `nav:${page}`, group: commands, title: `切换到：${title}`, icon: page, run: () => actions.navigate(page) })),
    { id: 'act:new-plan', group: commands, title: '新建规划', icon: 'plans', run: actions.newPlan },
    { id: 'act:new-thought', group: commands, title: '新建思考', icon: 'thinking', run: actions.newThought },
    { id: 'act:new-journal', group: commands, title: '新建日记', subtitle: '记录日记或复盘', icon: 'journal', run: actions.newJournal },
    { id: 'act:settings', group: commands, title: '打开待办设置', icon: 'settings', run: actions.openSettings },
    { id: 'act:vault', group: commands, title: '打开明文目录', subtitle: state.vault.path, icon: 'folder', run: actions.openVault },
    { id: 'act:agent', group: commands, title: '复制 Agent 整理指令', subtitle: '复制收件箱与北极星整理提示词', icon: 'spark', run: actions.copyAgentPrompt },
    { id: 'act:sync', group: commands, title: '同步云端', subtitle: githubSyncEnabled ? githubSyncRepo : '打开设置，启用 GitHub 同步', icon: 'sync', run: githubSyncEnabled ? actions.syncCloud : actions.openSettings },
  ]
  const rows = state.docs.todos.todos.filter(row => live(row) && !row.done)
  for (const radar of [false, true]) {
    for (const row of rows) {
      if (isRadarTodo(row, state.today) !== radar) continue
      items.push({ id: `todo:${row.id}`, group: radar ? '远期雷达' : '今日与活跃待办', title: row.text.split('\n')[0] ?? row.text,
        subtitle: [row.nextStep, taskTargetDate(row)].filter(Boolean).join(' · ') || undefined,
        icon: radar ? 'radar' : 'today', badge: priorityShort[row.priority], run: () => actions.openTodo(row.id, radar) })
    }
  }
  for (const row of state.docs.todos.plans.filter(live)) {
    items.push({ id: `plan:${row.id}`, group: '规划地图', title: row.title, subtitle: row.note.split('\n')[0] || undefined,
      icon: 'plans', badge: planStageLabels[effectivePlanStage(row)], run: () => actions.openPlan(row.id) })
  }
  for (const row of state.docs.thoughts.thoughts.filter(live)) {
    items.push({ id: `thought:${row.id}`, group: '思考与复盘', title: row.title, subtitle: row.content.slice(0, 60).replace(/\s+/g, ' ') || undefined,
      icon: 'thinking', run: () => actions.openThought(row.id) })
  }
  for (const row of state.docs.journals.entries.filter(live)) {
    items.push({ id: `journal:${row.id}`, group: '思考与复盘', title: row.title || row.dateKey,
      subtitle: [row.dateKey, row.tomorrowOneThing].filter(Boolean).join(' · '), icon: 'journal', run: () => actions.openJournal(row.id) })
  }
  for (const row of state.docs.todos.memos.filter(row => live(row) && !row.archived)) {
    items.push({ id: `memo:${row.id}`, group: '收件箱', title: row.content.split('\n')[0] ?? row.content, icon: 'inbox', run: () => actions.jumpInbox(row.id) })
  }
  return items
}

const normalize = (value: string) => value.trim().normalize('NFKC').toLowerCase()

function matchRank(item: PaletteItem, query: string, tokens: string[]) {
  const title = normalize(item.title)
  if (title === query) return 0
  if (title.startsWith(query)) return 1
  if (tokens.every(token => title.includes(token))) return 2
  const haystack = normalize(`${item.title} ${item.subtitle ?? ''} ${item.group} ${item.badge ?? ''}`)
  return tokens.every(token => haystack.includes(token)) ? 3 : -1
}

export function CommandPalette({ open, ...props }: PaletteProps) {
  return open ? <PaletteDialog {...props} /> : null
}

function PaletteDialog({ state, onClose, actions }: Omit<PaletteProps, 'open'>) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef(document.activeElement)
  const listId = useId()
  const optionId = (index: number) => `${listId}-option-${index}`

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  function dismiss() {
    onClose()
    if (previousFocus.current instanceof HTMLElement && previousFocus.current.isConnected) {
      previousFocus.current.focus({ preventScroll: true })
    }
  }

  const allItems = useMemo(() => collectItems(state, actions), [state, actions])
  const filtered = useMemo(() => {
    const q = normalize(query)
    if (!q) return [...allItems.filter(item => item.group === commands), ...allItems.filter(item => item.group !== commands).slice(0, 6)]
    const tokens = q.split(/\s+/)
    return allItems.map(item => ({ item, rank: matchRank(item, q, tokens) }))
      .filter(({ rank }) => rank >= 0).sort((a, b) => a.rank - b.rank).slice(0, 20).map(({ item }) => item)
  }, [allItems, query])
  const currentIndex = Math.min(activeIndex, filtered.length - 1)
  const groups: { name: string; start: number; items: PaletteItem[] }[] = []
  filtered.forEach((item, index) => {
    const last = groups.at(-1)
    if (last?.name === item.group) last.items.push(item)
    else groups.push({ name: item.group, start: index, items: [item] })
  })

  function selectByKey(index: number) {
    if (!filtered.length) return
    const next = (index + filtered.length) % filtered.length
    setActiveIndex(next)
    inputRef.current?.focus({ preventScroll: true })
    resultsRef.current?.querySelectorAll('[data-palette-item]')[next]?.scrollIntoView({ block: 'nearest' })
  }

  function choose(item: PaletteItem | undefined) {
    if (!item) return
    dismiss()
    item.run()
  }

  return <div data-command-palette role="dialog" aria-modal="true" aria-label="全局命令与搜索"
    onClick={e => { if (e.target === e.currentTarget) dismiss() }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        e.stopPropagation()
        dismiss()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const closeNext = e.target === inputRef.current || (e.target !== closeRef.current && e.shiftKey)
        if (closeNext) closeRef.current?.focus()
        else inputRef.current?.focus()
      } else if (!e.altKey && !e.ctrlKey && !e.metaKey && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        selectByKey(e.key === 'Home' ? 0 : e.key === 'End' ? filtered.length - 1 : currentIndex + (e.key === 'ArrowDown' ? 1 : -1))
      } else if (e.key === 'Enter' && e.target === inputRef.current) {
        e.preventDefault()
        choose(filtered[currentIndex])
      }
    }}
    className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--tb-overlay)] px-4 pt-[min(14vh,96px)]">
    <div className="flex max-h-[min(70vh,520px)] w-[min(36rem,100%)] flex-col overflow-hidden rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-lg)]">
      <div className="flex min-w-0 items-center gap-2.5 border-0 border-b border-solid border-[var(--tb-border)] px-3.5 py-2">
        <Icon name="search" className="size-4 text-[var(--tb-muted)]" />
        <input ref={inputRef} type="text" role="combobox" aria-label="搜索待办、规划、思考或命令" aria-autocomplete="list" aria-expanded="true"
          aria-controls={listId} aria-activedescendant={currentIndex >= 0 ? optionId(currentIndex) : undefined} value={query}
          onChange={e => { setQuery(e.target.value); setActiveIndex(0); if (resultsRef.current) resultsRef.current.scrollTop = 0 }}
          placeholder="搜索内容或执行快捷操作…"
          className="min-w-0 flex-1 rounded-[5px] border-0 bg-transparent p-1 font-[inherit] text-[14px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)]" />
        <button type="button" ref={closeRef} onClick={dismiss} aria-label="关闭命令搜索" title="关闭命令搜索 (Esc)" className={quietControl}>
          <kbd className="font-[inherit]">Esc</kbd>
        </button>
      </div>
      {filtered.length === 0 && <p role="status" className="m-0 px-3 py-6 text-center text-[13px] text-[var(--tb-muted)]">没有匹配的结果</p>}
      <div id={listId} ref={resultsRef} aria-label="搜索结果" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5" role="listbox">
        {groups.map(({ name, start, items }) => <div key={start} role="group" aria-labelledby={`${listId}-group-${start}`}>
          <div id={`${listId}-group-${start}`} className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-[var(--tb-muted)]">{name}</div>
          {items.map((item, offset) => {
            const index = start + offset
            const active = index === currentIndex
            return <button key={item.id} id={optionId(index)} type="button" tabIndex={-1} role="option" aria-selected={active} data-palette-item={item.id}
              onMouseMove={() => setActiveIndex(index)} onFocus={() => setActiveIndex(index)} onClick={() => choose(item)}
              className={'flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-[7px] border-0 px-2.5 py-1.5 text-left font-[inherit] text-[var(--tb-text)] transition-colors ' + (active ? 'bg-[var(--tb-nav-active)]' : 'bg-transparent')}>
              <Icon name={item.icon} className={'size-4 ' + (active ? 'text-[var(--tb-text)]' : 'text-[var(--tb-muted)]')} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{item.title}</div>
                {item.subtitle && <div className="truncate text-[11px] text-[var(--tb-muted)]">{item.subtitle}</div>}
              </div>
              {item.badge && <span className="shrink-0 rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] text-[var(--tb-muted)]">{item.badge}</span>}
            </button>
          })}
        </div>)}
      </div>
    </div>
  </div>
}
